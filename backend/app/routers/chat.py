from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.models.chat_message import ChatMessage
from app.models.credential_profile import CredentialProfile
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


SENSITIVE_KEYWORDS = (
    "password",
    "passcode",
    "api key",
    "apikey",
    "secret",
    "pin",
    "token",
    "credential",
)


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
        "field_path": m.field_path,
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


def _set_brief_path(brief: dict[str, Any], path: str | None, value: Any) -> None:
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


def _is_sensitive(question_text: str, field_path: str | None) -> bool:
    hay = f"{question_text} {field_path or ''}".lower()
    return any(kw in hay for kw in SENSITIVE_KEYWORDS)


def _build_context(
    messages: list[ChatMessage], limit: int = 10
) -> list[dict[str, Any]]:
    recent = messages[-limit:]
    out: list[dict[str, Any]] = []
    for m in recent:
        entry: dict[str, Any] = {
            "role": m.role,
            "kind": m.kind,
            "content": m.content,
        }
        if m.answer:
            entry["answer"] = m.answer
        out.append(entry)
    return out


async def _credential_hints(
    session: AsyncSession, user: User
) -> list[dict[str, Any]]:
    result = await session.execute(
        select(CredentialProfile).where(CredentialProfile.user_id == user.id)
    )
    items = result.scalars().all()
    return [
        {
            "id": c.id,
            "kind": c.kind,
            "label": c.label,
            "masked_hint": c.masked_hint,
        }
        for c in items
    ]


def _merge_answer_into_brief(
    event: Event,
    msg: ChatMessage,
    answer_value: Any,
    answer_type: str,
    credential_id: str | None = None,
    credential_mask: str | None = None,
) -> None:
    brief = dict(event.brief_json or {})
    sources = dict(event.brief_sources or {})

    path = (
        msg.field_path
        or f"_answers.{(msg.content or 'answer').strip().replace(' ', '_').lower()[:60]}"
    )

    if _is_sensitive(msg.content, msg.field_path):
        pending = brief.get("_pending_vault") or {}
        pending[path] = {
            "question": msg.content,
            "answer_type": answer_type,
            "confirmed": False,
        }
        brief["_pending_vault"] = pending
        sources[path] = "pending_vault_confirm"
    elif credential_id:
        _set_brief_path(
            brief,
            path,
            {
                "__vault_ref__": credential_id,
                "masked": credential_mask or "******",
            },
        )
        sources[path] = "vault_ref"
    else:
        _set_brief_path(brief, path, answer_value)
        sources[path] = "user_answer"

    event.brief_json = brief
    event.brief_sources = sources


async def _ask_next_if_needed(
    event: Event,
    user: User,
    session: AsyncSession,
    recent_messages: list[ChatMessage],
    guidance: str,
) -> ChatMessage | None:
    pending = [m for m in recent_messages if m.kind == "question" and not m.answered]
    if pending:
        return None

    asked = _asked_questions(recent_messages)
    default_emails = (user.preferences or {}).get("default_emails") or []
    context = _build_context(recent_messages)
    creds = await _credential_hints(session, user)

    q = await generate_next_question(
        event.brief_json or {},
        event.type or "other",
        asked,
        default_emails,
        guidance,
        context,
        creds,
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
        field_path=q.get("field_path"),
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

    credential_mask = None
    if body.credential_id:
        cred = await session.get(CredentialProfile, body.credential_id)
        if cred and cred.user_id == user.id:
            credential_mask = cred.masked_hint

    _merge_answer_into_brief(
        event,
        msg,
        body.value,
        body.answer_type,
        credential_id=body.credential_id,
        credential_mask=credential_mask,
    )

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