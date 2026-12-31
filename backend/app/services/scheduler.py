import asyncio
import logging
from datetime import datetime, timezone, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import async_session
from app.models.event import Event
from app.models.reminder import Reminder
from app.models.push_subscription import PushSubscription
from app.services.push_sender import send_web_push

logger = logging.getLogger("applify.scheduler")


def _parse_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except Exception:
        return None


async def _ensure_reminders_for_event(
    session: AsyncSession, event: Event
) -> None:
    """Create reminders for upcoming deadlines / starts if not already present."""
    dates = event.dates or []
    existing = (
        await session.execute(
            select(Reminder).where(Reminder.event_id == event.id)
        )
    ).scalars().all()
    existing_types = {(r.type, r.trigger_at) for r in existing}

    now = datetime.now(timezone.utc)

    for d in dates:
        if not isinstance(d, dict):
            continue
        dt = _parse_dt(d.get("datetime"))
        if not dt:
            continue
        kind = (d.get("kind") or "").lower()
        label = d.get("label") or kind

        candidates: list[tuple[str, datetime, str]] = []

        if kind == "deadline":
            candidates.append((
                "deadline_3d",
                dt - timedelta(days=3),
                f"Deadline in 3 days: {event.name} ({label})",
            ))
            candidates.append((
                "deadline_1d",
                dt - timedelta(days=1),
                f"Deadline tomorrow: {event.name} ({label})",
            ))
        elif kind in ("start", "round"):
            candidates.append((
                "event_start_1d",
                dt - timedelta(days=1),
                f"Starting tomorrow: {event.name} ({label})",
            ))

        for rtype, trigger_at, _ in candidates:
            if trigger_at <= now:
                continue
            key = (rtype, trigger_at)
            if key in existing_types:
                continue
            session.add(
                Reminder(
                    event_id=event.id,
                    user_id=event.user_id,
                    trigger_at=trigger_at,
                    type=rtype,
                )
            )
            existing_types.add(key)


async def run_reminder_tick() -> None:
    async with async_session() as session:
        # Ensure reminders for active events
        events = (
            await session.execute(
                select(Event).where(
                    Event.status.in_(["todo", "applied", "in_progress"])
                )
            )
        ).scalars().all()
        for ev in events:
            await _ensure_reminders_for_event(session, ev)
        await session.commit()

        # Send due reminders
        now = datetime.now(timezone.utc)
        due = (
            await session.execute(
                select(Reminder).where(
                    Reminder.sent_at.is_(None),
                    Reminder.trigger_at <= now,
                )
            )
        ).scalars().all()

        for rem in due:
            event = await session.get(Event, rem.event_id)
            if not event:
                continue

            subs = (
                await session.execute(
                    select(PushSubscription).where(
                        PushSubscription.user_id == rem.user_id
                    )
                )
            ).scalars().all()

            title = "Applify reminder"
            body = {
                "deadline_3d": f"Deadline in 3 days: {event.name}",
                "deadline_1d": f"Deadline tomorrow: {event.name}",
                "event_start_1d": f"Starting tomorrow: {event.name}",
                "followup_7d": f"Follow up on: {event.name}",
                "archive_notice": f"Archived after expiry: {event.name}",
            }.get(rem.type, f"Reminder: {event.name}")

            url = f"/events/{event.id}"

            for sub in subs:
                ok = send_web_push(
                    {
                        "endpoint": sub.endpoint,
                        "p256dh": sub.p256dh,
                        "auth": sub.auth,
                    },
                    title,
                    body,
                    url,
                )
                if ok:
                    logger.info("Push sent for reminder %s", rem.id)

            rem.sent_at = datetime.now(timezone.utc)

        await session.commit()


async def scheduler_loop(interval_seconds: int = 60) -> None:
    while True:
        try:
            await run_reminder_tick()
        except Exception:
            logger.exception("Scheduler tick failed")
        await asyncio.sleep(interval_seconds)