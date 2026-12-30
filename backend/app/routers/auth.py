from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, EmailStr
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.chat_message import ChatMessage
from app.models.credential_profile import CredentialProfile
from app.models.event import Event

from app.config import settings
from app.db import get_session
from app.models.user import AuthToken, User
from app.services.email_service import send_otp_email
from app.utils.security import (
    generate_otp,
    generate_token,
    hash_password,
    hash_token,
    otp_expiry,
    token_expiry,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["auth"])


class SignupRequest(BaseModel):
    name: str
    email: EmailStr
    password: str
    vault_pin_salt: str
    apin_verifier: str
    vault_recovery_key_hash: str


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class RequestCodeBody(BaseModel):
    purpose: str


class VerifyCodeBody(BaseModel):
    purpose: str
    code: str


class ChangePasswordBody(BaseModel):
    code: str
    new_password: str


class ChangeApinBody(BaseModel):
    code: str
    new_vault_pin_salt: str
    new_apin_verifier: str


async def _issue_session(session: AsyncSession, user_id: str) -> str:
    raw = generate_token()
    token = AuthToken(
        user_id=user_id,
        token_hash=hash_token(raw),
        type="session",
        expires_at=token_expiry(),
    )
    session.add(token)
    await session.commit()
    return raw


@router.post("/signup")
async def signup(body: SignupRequest, session: AsyncSession = Depends(get_session)):
    email = body.email.lower().strip()
    existing = await session.execute(select(User).where(User.email == email))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Email already registered")

    if len(body.password) < 8:
        raise HTTPException(
            status_code=400, detail="Password must be at least 8 characters"
        )

    user = User(
        name=body.name.strip(),
        email=email,
        password_hash=hash_password(body.password),
        vault_pin_salt=body.vault_pin_salt,
        apin_verifier=body.apin_verifier,
        vault_recovery_key_hash=body.vault_recovery_key_hash,
    )
    session.add(user)
    await session.commit()
    await session.refresh(user)

    token = await _issue_session(session, user.id)
    return {
        "token": token,
        "user": {"id": user.id, "name": user.name, "email": user.email},
    }


@router.post("/login")
async def login(body: LoginRequest, session: AsyncSession = Depends(get_session)):
    email = body.email.lower().strip()
    result = await session.execute(select(User).where(User.email == email))
    user = result.scalar_one_or_none()
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    token = await _issue_session(session, user.id)
    return {
        "token": token,
        "user": {"id": user.id, "name": user.name, "email": user.email},
    }


async def get_current_user(
    authorization: str | None = Header(default=None),
    session: AsyncSession = Depends(get_session),
) -> User:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing bearer token")

    raw = authorization.removeprefix("Bearer ").strip()
    token_hash = hash_token(raw)

    result = await session.execute(
        select(AuthToken).where(AuthToken.token_hash == token_hash)
    )
    token = result.scalar_one_or_none()
    if not token or token.type != "session":
        raise HTTPException(status_code=401, detail="Invalid token")

    if token.expires_at <= datetime.now(timezone.utc):
        raise HTTPException(status_code=401, detail="Token expired")

    user = await session.get(User, token.user_id)
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    return user


@router.get("/me")
async def me(user: User = Depends(get_current_user)):
    return {"id": user.id, "name": user.name, "email": user.email}


ALLOWED_PURPOSES = {"password_reset", "pin_reset"}


@router.post("/2fa/request")
async def request_2fa_code(
    body: RequestCodeBody,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    if body.purpose not in ALLOWED_PURPOSES:
        raise HTTPException(status_code=400, detail="Invalid purpose")

    code = generate_otp()
    record = AuthToken(
        user_id=user.id,
        token_hash=hash_token(code),
        type=f"email_2fa:{body.purpose}",
        expires_at=otp_expiry(),
    )
    session.add(record)
    await session.commit()

    sent = await send_otp_email(user.email, code, body.purpose)

    response = {"sent": sent, "mode": settings.email_mode}
    if settings.email_mode != "smtp":
        response["dev_code"] = code
    return response


@router.post("/2fa/verify")
async def verify_2fa_code(
    body: VerifyCodeBody,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    if body.purpose not in ALLOWED_PURPOSES:
        raise HTTPException(status_code=400, detail="Invalid purpose")

    code_hash = hash_token(body.code.strip())
    result = await session.execute(
        select(AuthToken).where(
            AuthToken.user_id == user.id,
            AuthToken.token_hash == code_hash,
            AuthToken.type == f"email_2fa:{body.purpose}",
        )
    )
    record = result.scalar_one_or_none()
    if not record:
        raise HTTPException(status_code=400, detail="Invalid code")
    if record.used_at is not None:
        raise HTTPException(status_code=400, detail="Code already used")
    if record.expires_at <= datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="Code expired")

    record.used_at = datetime.now(timezone.utc)
    await session.commit()
    return {"verified": True, "purpose": body.purpose}


async def _consume_otp(
    session: AsyncSession, user_id: str, purpose: str, code: str
) -> AuthToken:
    code_hash = hash_token(code.strip())
    result = await session.execute(
        select(AuthToken).where(
            AuthToken.user_id == user_id,
            AuthToken.token_hash == code_hash,
            AuthToken.type == f"email_2fa:{purpose}",
        )
    )
    record = result.scalar_one_or_none()
    if not record:
        raise HTTPException(status_code=400, detail="Invalid code")
    if record.used_at is not None:
        raise HTTPException(status_code=400, detail="Code already used")
    if record.expires_at <= datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="Code expired")
    record.used_at = datetime.now(timezone.utc)
    return record


@router.post("/change-password")
async def change_password(
    body: ChangePasswordBody,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    if len(body.new_password) < 8:
        raise HTTPException(
            status_code=400, detail="Password must be at least 8 characters"
        )

    await _consume_otp(session, user.id, "password_reset", body.code)
    user.password_hash = hash_password(body.new_password)
    await session.commit()
    return {"changed": True}


@router.post("/change-apin")
async def change_apin(
    body: ChangeApinBody,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    if not body.new_vault_pin_salt or not body.new_apin_verifier:
        raise HTTPException(status_code=400, detail="Missing salt or verifier")

    await _consume_otp(session, user.id, "pin_reset", body.code)
    user.vault_pin_salt = body.new_vault_pin_salt
    user.apin_verifier = body.new_apin_verifier
    await session.commit()
    return {"changed": True}

class PreferencesBody(BaseModel):
    default_emails: list[str] | None = None
    quiet_hours: dict | None = None


@router.patch("/preferences")
async def update_preferences(
    body: PreferencesBody,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    prefs = dict(user.preferences or {})
    if body.default_emails is not None:
        cleaned = [e.strip().lower() for e in body.default_emails if e.strip()]
        prefs["default_emails"] = cleaned
    if body.quiet_hours is not None:
        prefs["quiet_hours"] = body.quiet_hours

    user.preferences = prefs
    await session.commit()
    await session.refresh(user)
    return {"preferences": user.preferences}


@router.get("/export")
async def export_data(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    events = (
        await session.execute(select(Event).where(Event.user_id == user.id))
    ).scalars().all()
    event_ids = [e.id for e in events]

    chats = []
    if event_ids:
        chats = (
            await session.execute(
                select(ChatMessage).where(ChatMessage.event_id.in_(event_ids))
            )
        ).scalars().all()

    creds = (
        await session.execute(
            select(CredentialProfile).where(CredentialProfile.user_id == user.id)
        )
    ).scalars().all()

    return {
        "user": {
            "id": user.id,
            "name": user.name,
            "email": user.email,
            "preferences": user.preferences,
            "created_at": user.created_at.isoformat() if user.created_at else None,
        },
        "events": [
            {
                "id": e.id,
                "name": e.name,
                "type": e.type,
                "status": e.status,
                "source_url": e.source_url,
                "brief_json": e.brief_json,
                "brief_sources": e.brief_sources,
                "workflow_json": e.workflow_json,
                "dates": e.dates,
                "created_at": e.created_at.isoformat() if e.created_at else None,
            }
            for e in events
        ],
        "chat_messages": [
            {
                "id": c.id,
                "event_id": c.event_id,
                "role": c.role,
                "kind": c.kind,
                "content": c.content,
                "field_path": c.field_path,
                "options": c.options,
                "answer": c.answer,
                "answered": c.answered,
                "created_at": c.created_at.isoformat() if c.created_at else None,
            }
            for c in chats
        ],
        "credential_profiles_meta": [
            {
                "id": c.id,
                "label": c.label,
                "kind": c.kind,
                "masked_hint": c.masked_hint,
                "created_at": c.created_at.isoformat() if c.created_at else None,
            }
            for c in creds
        ],
    }


@router.delete("/account")
async def delete_account(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    events = (
        await session.execute(select(Event).where(Event.user_id == user.id))
    ).scalars().all()
    for e in events:
        await session.delete(e)

    creds = (
        await session.execute(
            select(CredentialProfile).where(CredentialProfile.user_id == user.id)
        )
    ).scalars().all()
    for c in creds:
        await session.delete(c)

    tokens = (
        await session.execute(select(AuthToken).where(AuthToken.user_id == user.id))
    ).scalars().all()
    for t in tokens:
        await session.delete(t)

    await session.delete(user)
    await session.commit()
    return {"deleted": True}

@router.get("/vault-info")
async def vault_info(
    user: User = Depends(get_current_user),
):
    return {
        "vault_pin_salt": user.vault_pin_salt,
        "apin_verifier": user.apin_verifier,
    }