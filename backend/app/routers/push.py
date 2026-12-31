from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.models.push_subscription import PushSubscription
from app.models.user import User
from app.routers.auth import get_current_user

router = APIRouter(tags=["push"])


class PushSubscribeBody(BaseModel):
    endpoint: str
    keys: dict  # {"p256dh": "...", "auth": "..."}
    device_name: str = ""


@router.post("/push/subscribe")
async def subscribe(
    body: PushSubscribeBody,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    p256dh = body.keys.get("p256dh") or ""
    auth = body.keys.get("auth") or ""
    if not body.endpoint or not p256dh or not auth:
        raise HTTPException(status_code=400, detail="Invalid subscription payload")

    existing = (
        await session.execute(
            select(PushSubscription).where(
                PushSubscription.user_id == user.id,
                PushSubscription.endpoint == body.endpoint,
            )
        )
    ).scalar_one_or_none()

    if existing:
        existing.p256dh = p256dh
        existing.auth = auth
        existing.device_name = body.device_name
    else:
        session.add(
            PushSubscription(
                user_id=user.id,
                endpoint=body.endpoint,
                p256dh=p256dh,
                auth=auth,
                device_name=body.device_name,
            )
        )
    await session.commit()
    return {"subscribed": True}


@router.delete("/push/unsubscribe")
async def unsubscribe(
    endpoint: str,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    await session.execute(
        delete(PushSubscription).where(
            PushSubscription.user_id == user.id,
            PushSubscription.endpoint == endpoint,
        )
    )
    await session.commit()
    return {"unsubscribed": True}