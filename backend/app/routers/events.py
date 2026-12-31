from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.models.event import Event
from app.models.user import User
from app.routers.auth import get_current_user
from app.services.crawler import crawl_event_site
from app.services.extractor import extract_event_info
from app.utils.url_utils import is_valid_url, normalize_url

router = APIRouter(prefix="/events", tags=["events"])


class CreateEventRequest(BaseModel):
    url: str = ""
    raw_text: str | None = None


class BriefEditBody(BaseModel):
    path: str
    value: Any


class StatusBody(BaseModel):
    status: str


def _ensure_brief_url(brief: dict | None, source_url: str | None) -> dict:
    b = dict(brief or {})
    if source_url and source_url != "pasted-text":
        if not b.get("source_url"):
            b["source_url"] = source_url
        if not b.get("url"):
            b["url"] = source_url
    return b


def _maybe_auto_archive_event(ev: Event) -> bool:
    status = (ev.status or "").lower()
    if status not in ("todo", "applied", "in_progress"):
        return False

    from datetime import datetime, timezone, timedelta

    now = datetime.now(timezone.utc)

    updated = ev.updated_at
    if updated:
        if updated.tzinfo is None:
            updated = updated.replace(tzinfo=timezone.utc)
        if now - updated < timedelta(hours=6):
            return False

    dates = ev.dates or []
    latest = 0
    for d in dates:
        if not isinstance(d, dict) or not d.get("datetime"):
            continue
        try:
            dt = datetime.fromisoformat(
                str(d["datetime"]).replace("Z", "+00:00")
            )
            ts = dt.timestamp()
            if ts > latest:
                latest = ts
        except Exception:
            continue

    if latest == 0:
        return False

    five_days = 5 * 24 * 3600
    if latest + five_days < now.timestamp():
        ev.status = "archived"
        return True
    return False


@router.post("")
async def create_event(
    body: CreateEventRequest,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    pages: list[dict[str, str]] = []
    source_label = ""

    if body.raw_text and body.raw_text.strip():
        raw = body.raw_text.strip()
        source_label = body.url.strip() if body.url else "pasted-text"
        pages.append({"url": source_label, "markdown": raw})

        if body.url and is_valid_url(normalize_url(body.url)):
            try:
                crawled = await crawl_event_site(normalize_url(body.url))
                pages.extend(crawled)
            except Exception:
                pass
    else:
        url = normalize_url(body.url)
        if not is_valid_url(url):
            raise HTTPException(status_code=400, detail="Invalid URL")
        source_label = url
        try:
            pages = await crawl_event_site(url)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Crawl failed: {exc}")

    if not pages or not any(p.get("markdown", "").strip() for p in pages):
        raise HTTPException(status_code=422, detail="Could not fetch page content")

    try:
        extracted = await extract_event_info(pages)
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc))

    brief = _ensure_brief_url(extracted["brief_json"], source_label)
    extracted["brief_json"] = brief

    name = (
        brief.get("event_name")
        or brief.get("name")
        or brief.get("title")
        or source_label
    )

    raw_type = brief.get("event_type") or brief.get("type") or ""
    event_type = str(raw_type).strip().lower()
    if not event_type or event_type in ("none", "null"):
        event_type = "other"

    event = Event(
        user_id=user.id,
        name=str(name)[:255],
        type=str(event_type)[:50],
        status="todo",
        source_url=source_label[:2000],
        brief_json=brief,
        brief_sources={},
        workflow_json=extracted["workflow_json"],
        dates=extracted["dates"],
    )
    session.add(event)
    await session.commit()
    await session.refresh(event)

    return {
        "id": event.id,
        "name": event.name,
        "type": event.type,
        "status": event.status,
        "source_url": event.source_url,
        "brief_json": event.brief_json,
        "workflow_json": event.workflow_json,
        "dates": event.dates,
        "created_at": event.created_at.isoformat() if event.created_at else None,
    }


@router.get("")
async def list_events(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    result = await session.execute(
        select(Event)
        .where(Event.user_id == user.id)
        .order_by(Event.created_at.desc())
    )
    events = list(result.scalars().all())

    changed = False
    for ev in events:
        if _maybe_auto_archive_event(ev):
            changed = True
    if changed:
        await session.commit()

    return [
        {
            "id": e.id,
            "name": e.name,
            "type": e.type,
            "status": e.status,
            "source_url": e.source_url,
            "dates": e.dates,
            "created_at": e.created_at.isoformat() if e.created_at else None,
        }
        for e in events
    ]


@router.get("/{event_id}")
async def get_event(
    event_id: str,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    result = await session.execute(
        select(Event).where(Event.id == event_id, Event.user_id == user.id)
    )
    event = result.scalar_one_or_none()
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")

    brief = _ensure_brief_url(event.brief_json, event.source_url)

    return {
        "id": event.id,
        "name": event.name,
        "type": event.type,
        "status": event.status,
        "source_url": event.source_url,
        "brief_json": brief,
        "brief_sources": event.brief_sources,
        "workflow_json": event.workflow_json,
        "dates": event.dates,
        "created_at": event.created_at.isoformat() if event.created_at else None,
    }


@router.patch("/{event_id}/brief")
async def edit_brief(
    event_id: str,
    body: BriefEditBody,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    result = await session.execute(
        select(Event).where(Event.id == event_id, Event.user_id == user.id)
    )
    event = result.scalar_one_or_none()
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")

    brief = dict(event.brief_json or {})
    sources = dict(event.brief_sources or {})

    parts = [p for p in body.path.split(".") if p]
    if not parts:
        raise HTTPException(status_code=400, detail="Invalid path")

    cur = brief
    for p in parts[:-1]:
        if p not in cur or not isinstance(cur[p], dict):
            cur[p] = {}
        cur = cur[p]
    cur[parts[-1]] = body.value

    if isinstance(brief.get("_pending_vault"), dict):
        pending = dict(brief["_pending_vault"])
        pending.pop(body.path, None)
        if pending:
            brief["_pending_vault"] = pending
        else:
            brief.pop("_pending_vault", None)

    sources[body.path] = "manual_edit"
    event.brief_json = brief
    event.brief_sources = sources

    await session.commit()
    await session.refresh(event)

    return {
        "id": event.id,
        "brief_json": event.brief_json,
        "brief_sources": event.brief_sources,
    }


@router.patch("/{event_id}/status")
async def update_status(
    event_id: str,
    body: StatusBody,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    allowed = {
        "todo",
        "applied",
        "in_progress",
        "completed",
        "expired",
        "archived",
    }
    if body.status not in allowed:
        raise HTTPException(status_code=400, detail="Invalid status")

    result = await session.execute(
        select(Event).where(Event.id == event_id, Event.user_id == user.id)
    )
    event = result.scalar_one_or_none()
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")

    event.status = body.status
    await session.commit()
    await session.refresh(event)
    return {"id": event.id, "status": event.status}


@router.delete("/{event_id}")
async def delete_event(
    event_id: str,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    result = await session.execute(
        select(Event).where(Event.id == event_id, Event.user_id == user.id)
    )
    event = result.scalar_one_or_none()
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")

    await session.delete(event)
    await session.commit()
    return {"deleted": True}