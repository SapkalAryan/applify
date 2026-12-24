from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, EmailStr
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.models.user import AuthToken, User
from app.utils.security import (
    generate_token,
    hash_password,
    hash_token,
    token_expiry,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["auth"])


class SignupRequest(BaseModel):
    name: str
    email: EmailStr
    password: str


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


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
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters")

    user = User(
        name=body.name.strip(),
        email=email,
        password_hash=hash_password(body.password),
    )
    session.add(user)
    await session.commit()
    await session.refresh(user)

    token = await _issue_session(session, user.id)
    return {"token": token, "user": {"id": user.id, "name": user.name, "email": user.email}}


@router.post("/login")
async def login(body: LoginRequest, session: AsyncSession = Depends(get_session)):
    email = body.email.lower().strip()
    result = await session.execute(select(User).where(User.email == email))
    user = result.scalar_one_or_none()
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    token = await _issue_session(session, user.id)
    return {"token": token, "user": {"id": user.id, "name": user.name, "email": user.email}}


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