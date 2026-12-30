from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.models.attachment import Attachment
from app.models.event import Event
from app.models.user import User
from app.routers.auth import get_current_user
from app.services.storage import get_bytes, upload_bytes

router = APIRouter(tags=["attachments"])

ALLOWED_MIME = {"image/png", "image/jpeg", "image/webp"}
MAX_BYTES = 5 * 1024 * 1024  # 5 MB


async def _owned_event(event_id: str, user: User, session: AsyncSession) -> Event:
    result = await session.execute(
        select(Event).where(Event.id == event_id, Event.user_id == user.id)
    )
    ev = result.scalar_one_or_none()
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    return ev


@router.post("/events/{event_id}/attachments")
async def upload_attachment(
    event_id: str,
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    await _owned_event(event_id, user, session)

    mime = (file.content_type or "").lower()
    if mime not in ALLOWED_MIME:
        raise HTTPException(status_code=400, detail="Unsupported image type")

    data = await file.read()
    if len(data) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="Image too large (max 5 MB)")

    key, url = upload_bytes(data, file.filename or "image.png", mime)

    att = Attachment(
        event_id=event_id,
        user_id=user.id,
        mime=mime,
        size=len(data),
        storage_key=key,
        storage_url=url,
    )
    session.add(att)
    await session.commit()
    await session.refresh(att)

    return {
        "id": att.id,
        "mime": att.mime,
        "size": att.size,
        "url": f"/attachments/{att.id}",
    }


@router.get("/attachments/{attachment_id}")
async def fetch_attachment(
    attachment_id: str,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    result = await session.execute(
        select(Attachment).where(
            Attachment.id == attachment_id, Attachment.user_id == user.id
        )
    )
    att = result.scalar_one_or_none()
    if not att:
        raise HTTPException(status_code=404, detail="Attachment not found")

    data = get_bytes(att.storage_key)
    if data is None:
        raise HTTPException(status_code=404, detail="File missing")

    return Response(content=data, media_type=att.mime)