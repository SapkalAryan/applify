from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, EmailStr
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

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
    purpose: str  # "password_reset" | "pin_reset"


class VerifyCodeBody(BaseModel):
    purpose: str
    code: str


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
        # dev mode: return the code so it can be tested without an SMTP server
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