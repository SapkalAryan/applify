from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.models.chat_message import ChatMessage
from app.models.event import Event
from app.models.user import User
from app.routers.auth import get_current_user
from app.services.question_generator import generate_next_question

router = APIRouter(prefix="/events/{event_id}/chat", tags=["chat"])


class AnswerBody(BaseModel):
    message_id: str
    answer_type: str
    value: str
    credential_id: str | None = None


class SkipBody(BaseModel):
    message_id: str


class UserPromptBody(BaseModel):
    content: str


async def _get_owned_event(event_id: str, user: User, session: AsyncSession) -> Event:
    result = await session.execute(
        select(Event).where(Event.id == event_id, Event.user_id == user.id)
    )
    event = result.scalar_one_or_none()
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    return event


def _serialize(m: ChatMessage) -> dict:
    return {
        "id": m.id,
        "event_id": m.event_id,
        "role": m.role,
        "kind": m.kind,
        "content": m.content,
        "options": m.options or [],
        "answer": m.answer,
        "answered": m.answered,
        "attachments": m.attachments or [],
        "order_index": m.order_index,
        "edited_at": m.edited_at.isoformat() if m.edited_at else None,
        "created_at": m.created_at.isoformat() if m.created_at else None,
    }


async def _next_order(session: AsyncSession, event_id: str) -> int:
    res = await session.execute(
        select(ChatMessage.order_index)
        .where(ChatMessage.event_id == event_id)
        .order_by(ChatMessage.order_index.desc())
        .limit(1)
    )
    val = res.scalar_one_or_none()
    return (val if val is not None else -1) + 1


def _asked_questions(messages: list[ChatMessage]) -> list[str]:
    return [m.content for m in messages if m.role == "ai" and m.kind == "question"]


def _latest_guidance(messages: list[ChatMessage]) -> str:
    guides = [m.content for m in messages if m.role == "user_guide"]
    return guides[-1] if guides else ""


def _set_brief_path(brief: dict[str, Any], path: str | None, value: Any) -> None:
    """Best-effort set into nested dict by dotted path; if path empty, ignore."""
    if not path:
        return
    parts = [p for p in path.split(".") if p]
    if not parts:
        return
    cur = brief
    for p in parts[:-1]:
        if p not in cur or not isinstance(cur[p], dict):
            cur[p] = {}
        cur = cur[p]
    cur[parts[-1]] = value


async def _ask_next_if_needed(
    event: Event,
    user: User,
    session: AsyncSession,
    recent_messages: list[ChatMessage],
    guidance: str,
) -> ChatMessage | None:
    """If there is no pending (unanswered) AI question, ask Gemini for the next one."""
    pending = [m for m in recent_messages if m.kind == "question" and not m.answered]
    if pending:
        return None

    asked = _asked_questions(recent_messages)
    default_emails = (user.preferences or {}).get("default_emails") or []
    q = await generate_next_question(
        event.brief_json or {},
        event.type or "other",
        asked,
        default_emails,
        guidance,
    )

    order = await _next_order(session, event.id)

    if not q:
        msg = ChatMessage(
            event_id=event.id,
            user_id=user.id,
            role="ai",
            kind="finalized",
            content="Applify now has all the key details it needs for this event.",
            answered=False,
            order_index=order,
        )
        session.add(msg)
        await session.commit()
        await session.refresh(msg)
        return msg

    msg = ChatMessage(
        event_id=event.id,
        user_id=user.id,
        role="ai",
        kind="question",
        content=q.get("question", ""),
        options=q.get("options", []) or [],
        answered=False,
        order_index=order,
    )
    session.add(msg)
    await session.commit()
    await session.refresh(msg)
    return msg


@router.get("")
async def list_messages(
    event_id: str,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    event = await _get_owned_event(event_id, user, session)

    result = await session.execute(
        select(ChatMessage)
        .where(ChatMessage.event_id == event_id)
        .order_by(ChatMessage.order_index.asc(), ChatMessage.created_at.asc())
    )
    messages = list(result.scalars().all())

    has_any_ai = any(m.role == "ai" for m in messages)
    if not has_any_ai:
        created = await _ask_next_if_needed(event, user, session, messages, "")
        if created:
            messages.append(created)

    return [_serialize(m) for m in messages]


@router.post("/answer")
async def answer_message(
    event_id: str,
    body: AnswerBody,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    event = await _get_owned_event(event_id, user, session)

    result = await session.execute(
        select(ChatMessage).where(
            ChatMessage.id == body.message_id,
            ChatMessage.event_id == event_id,
        )
    )
    msg = result.scalar_one_or_none()
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")

    msg.answer = {
        "type": body.answer_type,
        "value": body.value,
        "credential_id": body.credential_id,
    }
    msg.answered = True
    msg.edited_at = datetime.now(timezone.utc)

    # Merge value into brief_json (best effort)
    brief = dict(event.brief_json or {})
    # try to attach under a simple key derived from the question text
    qkey = (msg.content or "answer").strip().replace(" ", "_").lower()[:60]
    if qkey and len(qkey) > 0:
        brief.setdefault("_answers", {})[qkey] = body.value
    event.brief_json = brief

    await session.commit()
    await session.refresh(msg)

    # Immediately reveal the next pending question if any; else generate one
    all_msgs = (
        await session.execute(
            select(ChatMessage)
            .where(ChatMessage.event_id == event_id)
            .order_by(ChatMessage.order_index.asc())
        )
    ).scalars().all()

    pending = [m for m in all_msgs if m.kind == "question" and not m.answered]
    new_ai: ChatMessage | None = None
    if not pending:
        new_ai = await _ask_next_if_needed(event, user, session, list(all_msgs), "")

    return {
        "answered": _serialize(msg),
        "next_question": _serialize(new_ai) if new_ai else None,
    }


@router.post("/skip")
async def skip_message(
    event_id: str,
    body: SkipBody,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    event = await _get_owned_event(event_id, user, session)

    result = await session.execute(
        select(ChatMessage).where(
            ChatMessage.id == body.message_id,
            ChatMessage.event_id == event_id,
        )
    )
    msg = result.scalar_one_or_none()
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")

    msg.answer = {"type": "skipped", "value": None, "credential_id": None}
    msg.answered = True
    msg.edited_at = datetime.now(timezone.utc)
    await session.commit()
    await session.refresh(msg)

    all_msgs = (
        await session.execute(
            select(ChatMessage)
            .where(ChatMessage.event_id == event_id)
            .order_by(ChatMessage.order_index.asc())
        )
    ).scalars().all()
    pending = [m for m in all_msgs if m.kind == "question" and not m.answered]
    new_ai: ChatMessage | None = None
    if not pending:
        new_ai = await _ask_next_if_needed(event, user, session, list(all_msgs), "")

    return {
        "skipped": _serialize(msg),
        "next_question": _serialize(new_ai) if new_ai else None,
    }


@router.post("/prompt")
async def send_user_prompt(
    event_id: str,
    body: UserPromptBody,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    event = await _get_owned_event(event_id, user, session)
    if not body.content.strip():
        raise HTTPException(status_code=400, detail="Prompt cannot be empty")

    order = await _next_order(session, event_id)
    user_msg = ChatMessage(
        event_id=event_id,
        user_id=user.id,
        role="user_guide",
        kind="user_prompt",
        content=body.content.strip(),
        answered=False,
        order_index=order,
    )
    session.add(user_msg)
    await session.commit()
    await session.refresh(user_msg)

    all_msgs = (
        await session.execute(
            select(ChatMessage)
            .where(ChatMessage.event_id == event_id)
            .order_by(ChatMessage.order_index.asc())
        )
    ).scalars().all()

    new_ai = await _ask_next_if_needed(
        event, user, session, list(all_msgs), body.content.strip()
    )

    return {
        "user_message": _serialize(user_msg),
        "ai_message": _serialize(new_ai) if new_ai else None,
    }