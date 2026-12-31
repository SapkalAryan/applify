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

ACTIVE_STATUSES = ("todo", "applied", "in_progress")


def _parse_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except Exception:
        return None


def _latest_event_date(event: Event) -> datetime | None:
    dates = event.dates or []
    latest: datetime | None = None
    for d in dates:
        if not isinstance(d, dict):
            continue
        dt = _parse_dt(d.get("datetime"))
        if not dt:
            continue
        if latest is None or dt > latest:
            latest = dt
    return latest


def _event_start_dates(event: Event) -> list[tuple[datetime, str]]:
    dates = event.dates or []
    out: list[tuple[datetime, str]] = []
    for d in dates:
        if not isinstance(d, dict):
            continue
        kind = (d.get("kind") or "").lower()
        if kind not in ("start", "round"):
            continue
        dt = _parse_dt(d.get("datetime"))
        if not dt:
            continue
        label = d.get("label") or kind
        out.append((dt, str(label)))
    return out


def _deadline_dates(event: Event) -> list[tuple[datetime, str]]:
    dates = event.dates or []
    out: list[tuple[datetime, str]] = []
    for d in dates:
        if not isinstance(d, dict):
            continue
        kind = (d.get("kind") or "").lower()
        if kind != "deadline":
            continue
        dt = _parse_dt(d.get("datetime"))
        if not dt:
            continue
        label = d.get("label") or kind
        out.append((dt, str(label)))
    return out


async def _existing_reminder_keys(
    session: AsyncSession, event_id: str
) -> set[tuple[str, datetime]]:
    rows = (
        await session.execute(
            select(Reminder).where(Reminder.event_id == event_id)
        )
    ).scalars().all()
    return {(r.type, r.trigger_at) for r in rows}


async def _ensure_reminders_for_event(
    session: AsyncSession, event: Event
) -> None:
    now = datetime.now(timezone.utc)
    existing = await _existing_reminder_keys(session, event.id)

    def add_if_new(rtype: str, trigger_at: datetime) -> None:
        if trigger_at <= now:
            return
        key = (rtype, trigger_at)
        if key in existing:
            return
        session.add(
            Reminder(
                event_id=event.id,
                user_id=event.user_id,
                trigger_at=trigger_at,
                type=rtype,
            )
        )
        existing.add(key)

    # Deadline < 3d and < 1d
    for dt, _label in _deadline_dates(event):
        add_if_new("deadline_3d", dt - timedelta(days=3))
        add_if_new("deadline_1d", dt - timedelta(days=1))

    # Start / round < 1d
    for dt, _label in _event_start_dates(event):
        add_if_new("event_start_1d", dt - timedelta(days=1))

    # Follow-up 7d when status is applied and updated_at older than 7 days
    if (event.status or "").lower() == "applied":
        updated = event.updated_at or event.created_at
        if updated:
            if updated.tzinfo is None:
                updated = updated.replace(tzinfo=timezone.utc)
            trigger_at = updated + timedelta(days=7)
            if trigger_at <= now:
                # create an immediate follow-up reminder (not yet sent)
                add_if_new("followup_7d", now + timedelta(seconds=5))
            else:
                add_if_new("followup_7d", trigger_at)

    # Archive notice for expired events ready to archive
    latest = _latest_event_date(event)
    if latest:
        if latest.tzinfo is None:
            latest = latest.replace(tzinfo=timezone.utc)
        five_days = latest + timedelta(days=5)

        updated = event.updated_at or event.created_at
        if updated and updated.tzinfo is None:
            updated = updated.replace(tzinfo=timezone.utc)
        recently_changed = bool(updated and (now - updated) < timedelta(hours=6))

        if five_days <= now and not recently_changed and (event.status or "").lower() in ACTIVE_STATUSES:
            event.status = "archived"
            add_if_new("archive_notice", now + timedelta(seconds=5))


async def _send_due_reminders(session: AsyncSession) -> None:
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

        title_map = {
            "deadline_3d": "Deadline in 3 days",
            "deadline_1d": "Deadline tomorrow",
            "event_start_1d": "Starting tomorrow",
            "followup_7d": "Follow-up reminder",
            "archive_notice": "Event archived after expiry",
        }
        title = title_map.get(rem.type, "Applify reminder")
        body = {
            "deadline_3d": f"{event.name}: deadline in 3 days",
            "deadline_1d": f"{event.name}: deadline tomorrow",
            "event_start_1d": f"{event.name}: starts tomorrow",
            "followup_7d": f"{event.name}: 7 days since you applied — follow up",
            "archive_notice": f"{event.name} was archived 5 days after expiry",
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
                logger.info("Push sent for reminder %s (%s)", rem.id, rem.type)

        rem.sent_at = datetime.now(timezone.utc)


async def run_reminder_tick() -> None:
    async with async_session() as session:
        events = (
            await session.execute(
                select(Event).where(Event.status.in_(list(ACTIVE_STATUSES)))
            )
        ).scalars().all()
        for ev in events:
            await _ensure_reminders_for_event(session, ev)
        await session.commit()

        await _send_due_reminders(session)
        await session.commit()


async def scheduler_loop(interval_seconds: int = 60) -> None:
    while True:
        try:
            await run_reminder_tick()
        except Exception:
            logger.exception("Scheduler tick failed")
        await asyncio.sleep(interval_seconds)