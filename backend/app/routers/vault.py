from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.models.event import Event
from app.models.user import User
from app.models.vault_entry import VaultEntry
from app.routers.auth import get_current_user

router = APIRouter(tags=["vault"])


class VaultCreateBody(BaseModel):
    event_id: str | None = None
    field_key: str
    ciphertext: str
    encrypted_dek: str
    iv: str
    auth_tag: str
    dek_iv: str | None = None
    dek_auth_tag: str | None = None
    masked_hint: str


class VaultUpdateBody(BaseModel):
    ciphertext: str | None = None
    encrypted_dek: str | None = None
    iv: str | None = None
    auth_tag: str | None = None
    dek_iv: str | None = None
    dek_auth_tag: str | None = None
    masked_hint: str | None = None


def _serialize(v: VaultEntry) -> dict:
    return {
        "id": v.id,
        "event_id": v.event_id,
        "field_key": v.field_key,
        "ciphertext": v.ciphertext,
        "encrypted_dek": v.encrypted_dek,
        "iv": v.iv,
        "auth_tag": v.auth_tag,
        "dek_iv": v.dek_iv,
        "dek_auth_tag": v.dek_auth_tag,
        "masked_hint": v.masked_hint,
        "created_at": v.created_at.isoformat() if v.created_at else None,
        "updated_at": v.updated_at.isoformat() if v.updated_at else None,
    }


@router.get("/events/{event_id}/vault")
async def list_event_vault(
    event_id: str,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    ev = await session.execute(
        select(Event).where(Event.id == event_id, Event.user_id == user.id)
    )
    if not ev.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Event not found")

    result = await session.execute(
        select(VaultEntry)
        .where(VaultEntry.event_id == event_id, VaultEntry.user_id == user.id)
        .order_by(VaultEntry.created_at.desc())
    )
    items = result.scalars().all()
    return [_serialize(v) for v in items]


@router.get("/vault/{vault_id}")
async def get_vault_entry(
    vault_id: str,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    result = await session.execute(
        select(VaultEntry).where(
            VaultEntry.id == vault_id, VaultEntry.user_id == user.id
        )
    )
    entry = result.scalar_one_or_none()
    if not entry:
        raise HTTPException(status_code=404, detail="Vault entry not found")
    return _serialize(entry)


@router.post("/vault")
async def create_vault_entry(
    body: VaultCreateBody,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    if body.event_id:
        ev = await session.execute(
            select(Event).where(Event.id == body.event_id, Event.user_id == user.id)
        )
        if not ev.scalar_one_or_none():
            raise HTTPException(status_code=404, detail="Event not found")

    entry = VaultEntry(
        event_id=body.event_id,
        user_id=user.id,
        field_key=body.field_key.strip(),
        ciphertext=body.ciphertext,
        encrypted_dek=body.encrypted_dek,
        iv=body.iv,
        auth_tag=body.auth_tag,
        dek_iv=body.dek_iv,
        dek_auth_tag=body.dek_auth_tag,
        masked_hint=body.masked_hint,
    )
    session.add(entry)
    await session.commit()
    await session.refresh(entry)
    return _serialize(entry)


@router.patch("/vault/{vault_id}")
async def update_vault_entry(
    vault_id: str,
    body: VaultUpdateBody,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    result = await session.execute(
        select(VaultEntry).where(
            VaultEntry.id == vault_id, VaultEntry.user_id == user.id
        )
    )
    entry = result.scalar_one_or_none()
    if not entry:
        raise HTTPException(status_code=404, detail="Vault entry not found")

    for field in (
        "ciphertext",
        "encrypted_dek",
        "iv",
        "auth_tag",
        "dek_iv",
        "dek_auth_tag",
        "masked_hint",
    ):
        val = getattr(body, field)
        if val is not None:
            setattr(entry, field, val)

    await session.commit()
    await session.refresh(entry)
    return _serialize(entry)


@router.delete("/vault/{vault_id}")
async def delete_vault_entry(
    vault_id: str,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    result = await session.execute(
        select(VaultEntry).where(
            VaultEntry.id == vault_id, VaultEntry.user_id == user.id
        )
    )
    entry = result.scalar_one_or_none()
    if not entry:
        raise HTTPException(status_code=404, detail="Vault entry not found")

    await session.delete(entry)
    await session.commit()
    return {"deleted": True}