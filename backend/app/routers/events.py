from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Any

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

    name = (
        extracted["brief_json"].get("event_name")
        or extracted["brief_json"].get("name")
        or extracted["brief_json"].get("title")
        or source_label
    )
    event_type = extracted["brief_json"].get("event_type") or "other"
    if str(event_type).lower() in ("none", "null", ""):
        event_type = "other"

    event = Event(
        user_id=user.id,
        name=str(name)[:255],
        type=str(event_type)[:50],
        status="todo",
        source_url=source_label[:2000],
        brief_json=extracted["brief_json"],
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
    }


@router.get("")
async def list_events(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    result = await session.execute(
        select(Event).where(Event.user_id == user.id).order_by(Event.created_at.desc())
    )
    events = result.scalars().all()
    return [
        {
            "id": e.id,
            "name": e.name,
            "type": e.type,
            "status": e.status,
            "source_url": e.source_url,
            "dates": e.dates,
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
    return {
        "id": event.id,
        "name": event.name,
        "type": event.type,
        "status": event.status,
        "source_url": event.source_url,
        "brief_json": event.brief_json,
        "brief_sources": event.brief_sources,
        "workflow_json": event.workflow_json,
        "dates": event.dates,
    }
    
class BriefEditBody(BaseModel):
    path: str
    value: Any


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

class StatusBody(BaseModel):
    status: str


@router.patch("/{event_id}/status")
async def update_status(
    event_id: str,
    body: StatusBody,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    allowed = {"todo", "applied", "in_progress", "completed", "expired"}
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