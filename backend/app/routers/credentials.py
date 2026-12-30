from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.models.credential_profile import CredentialProfile
from app.models.user import User
from app.routers.auth import get_current_user

router = APIRouter(prefix="/credentials", tags=["credentials"])

ALLOWED_KINDS = {"email", "password", "username", "phone", "api_key", "custom"}


class CredentialCreate(BaseModel):
    label: str
    kind: str
    ciphertext: str
    encrypted_dek: str
    iv: str
    auth_tag: str
    dek_iv: str | None = None
    dek_auth_tag: str | None = None
    masked_hint: str


class CredentialUpdate(BaseModel):
    label: str | None = None
    kind: str | None = None
    ciphertext: str | None = None
    encrypted_dek: str | None = None
    iv: str | None = None
    auth_tag: str | None = None
    dek_iv: str | None = None
    dek_auth_tag: str | None = None
    masked_hint: str | None = None


def _serialize(c: CredentialProfile) -> dict:
    return {
        "id": c.id,
        "label": c.label,
        "kind": c.kind,
        "ciphertext": c.ciphertext,
        "encrypted_dek": c.encrypted_dek,
        "iv": c.iv,
        "auth_tag": c.auth_tag,
        "dek_iv": c.dek_iv,
        "dek_auth_tag": c.dek_auth_tag,
        "masked_hint": c.masked_hint,
        "created_at": c.created_at.isoformat() if c.created_at else None,
        "updated_at": c.updated_at.isoformat() if c.updated_at else None,
    }


@router.get("")
async def list_credentials(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    result = await session.execute(
        select(CredentialProfile)
        .where(CredentialProfile.user_id == user.id)
        .order_by(CredentialProfile.created_at.desc())
    )
    items = result.scalars().all()
    return [_serialize(c) for c in items]


@router.post("")
async def create_credential(
    body: CredentialCreate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    if body.kind not in ALLOWED_KINDS:
        raise HTTPException(status_code=400, detail="Invalid credential kind")

    item = CredentialProfile(
        user_id=user.id,
        label=body.label.strip(),
        kind=body.kind,
        ciphertext=body.ciphertext,
        encrypted_dek=body.encrypted_dek,
        iv=body.iv,
        auth_tag=body.auth_tag,
        dek_iv=body.dek_iv,
        dek_auth_tag=body.dek_auth_tag,
        masked_hint=body.masked_hint,
    )
    session.add(item)
    await session.commit()
    await session.refresh(item)
    return _serialize(item)


@router.patch("/{credential_id}")
async def update_credential(
    credential_id: str,
    body: CredentialUpdate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    result = await session.execute(
        select(CredentialProfile).where(
            CredentialProfile.id == credential_id,
            CredentialProfile.user_id == user.id,
        )
    )
    item = result.scalar_one_or_none()
    if not item:
        raise HTTPException(status_code=404, detail="Credential not found")

    if body.kind is not None and body.kind not in ALLOWED_KINDS:
        raise HTTPException(status_code=400, detail="Invalid credential kind")

    for field in (
        "label",
        "kind",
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
            setattr(item, field, val)

    await session.commit()
    await session.refresh(item)
    return _serialize(item)


@router.delete("/{credential_id}")
async def delete_credential(
    credential_id: str,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    result = await session.execute(
        select(CredentialProfile).where(
            CredentialProfile.id == credential_id,
            CredentialProfile.user_id == user.id,
        )
    )
    item = result.scalar_one_or_none()
    if not item:
        raise HTTPException(status_code=404, detail="Credential not found")

    await session.delete(item)
    await session.commit()
    return {"deleted": True}