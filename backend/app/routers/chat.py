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
from app.models.attachment import Attachment
from app.services.extractor import extract_from_image
from app.services.storage import get_bytes

router = APIRouter(prefix="/events/{event_id}/chat", tags=["chat"])


class AnswerBody(BaseModel):
    message_id: str
    answer_type: str = "text"
    value: str = ""
    credential_id: str | None = None
    attachment_ids: list[str] | None = None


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
    "email",
    "e-mail",
    "phone",
    "mobile",
    "username",
)


def _mask_email(val: str) -> str:
    if "@" not in val:
        return _mask_generic(val)
    local, domain = val.split("@", 1)
    if len(local) <= 3:
        return f"{local[0]}***@{domain}"
    return f"{local[:3]}******@{domain}"


def _mask_generic(val: str) -> str:
    s = val.strip()
    if len(s) <= 4:
        return "******"
    return f"{s[:3]}******{s[-2:]}"


def _mask_phone(val: str) -> str:
    digits = "".join(ch for ch in val if ch.isdigit())
    if len(digits) <= 4:
        return "******"
    return f"{digits[:2]}******{digits[-2:]}"


def mask_value(val: str, kind: str) -> str:
    if kind == "email":
        return _mask_email(val)
    if kind == "phone":
        return _mask_phone(val)
    return _mask_generic(val)


def _credential_kind_for_question(question_text: str, field_path: str | None) -> str | None:
    hay = f"{question_text} {field_path or ''}".lower()
    if "email" in hay or "e-mail" in hay:
        return "email"
    if "phone" in hay or "mobile" in hay:
        return "phone"
    if "password" in hay or "passcode" in hay:
        return "password"
    if "username" in hay:
        return "username"
    if "api key" in hay or "apikey" in hay:
        return "api_key"
    return None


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
    return _credential_kind_for_question(question_text, field_path) is not None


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
    session: AsyncSession, user: User, kind: str | None = None
) -> list[dict[str, Any]]:
    result = await session.execute(
        select(CredentialProfile).where(CredentialProfile.user_id == user.id)
    )
    items = result.scalars().all()
    filtered = [c for c in items if kind is None or c.kind == kind]
    return [
        {
            "id": c.id,
            "kind": c.kind,
            "label": c.label,
            "masked_hint": c.masked_hint,
        }
        for c in filtered
    ]


def _merge_answer_into_brief(
    event: Event,
    msg: ChatMessage,
    answer_value: Any,
    answer_type: str,
    credential_id: str | None = None,
    credential_mask: str | None = None,
) -> str:
    brief = dict(event.brief_json or {})
    sources = dict(event.brief_sources or {})

    path = (
        msg.field_path
        or f"_answers.{(msg.content or 'answer').strip().replace(' ', '_').lower()[:60]}"
    )

    cred_kind = _credential_kind_for_question(msg.content, msg.field_path)

    if credential_id:
        _set_brief_path(
            brief,
            path,
            {
                "__vault_ref__": credential_id,
                "masked": credential_mask or "******",
            },
        )
        sources[path] = "vault_ref"
        event.brief_json = brief
        event.brief_sources = sources
        return credential_mask or "******"

    if cred_kind is not None:
        masked = mask_value(str(answer_value), cred_kind)
        _set_brief_path(
            brief,
            path,
            {
                "masked": masked,
                "kind": cred_kind,
            },
        )
        pending = brief.get("_pending_vault") or {}
        pending[path] = {
            "question": msg.content,
            "answer_type": answer_type,
            "kind": cred_kind,
            "value": str(answer_value),
            "confirmed": False,
        }
        brief["_pending_vault"] = pending
        sources[path] = "masked_manual"
        event.brief_json = brief
        event.brief_sources = sources
        return masked

    _set_brief_path(brief, path, answer_value)
    sources[path] = "user_answer"
    event.brief_json = brief
    event.brief_sources = sources
    return str(answer_value)


def _is_finalized(messages: list[ChatMessage]) -> bool:
    if not messages:
        return False
    last = messages[-1]
    return last.role == "ai" and last.kind == "finalized"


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

    if _is_finalized(recent_messages) and not guidance.strip():
        return None

    asked = _asked_questions(recent_messages)
    prefs = user.preferences or {}
    default_emails = [
        e for e in (prefs.get("default_emails") or []) if isinstance(e, str) and e.strip()
    ]
    context = _build_context(recent_messages)
    creds = await _credential_hints(session, user, None)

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
        if _is_finalized(recent_messages):
            return None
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

    q_text = (q.get("question") or "").lower()
    q_path = (q.get("field_path") or "").lower()
    options = list(q.get("options") or [])
    cred_kind = _credential_kind_for_question(q_text, q_path)

    if cred_kind == "email" and default_emails:
        existing_vals = {o.get("value") for o in options if isinstance(o, dict)}
        for email in default_emails:
            if email not in existing_vals:
                options.append({"label": email, "value": email})

    if cred_kind is not None and creds:
        existing_vals = {o.get("value") for o in options if isinstance(o, dict)}
        for c in creds:
            if c.get("kind") == cred_kind and c.get("id") not in existing_vals:
                options.append(
                    {
                        "label": c.get("masked_hint") or "******",
                        "value": c.get("id"),
                        "masked": True,
                    }
                )

    msg = ChatMessage(
        event_id=event.id,
        user_id=user.id,
        role="ai",
        kind="question",
        content=q.get("question", ""),
        field_path=q.get("field_path"),
        options=options,
        answered=False,
        order_index=order,
    )
    session.add(msg)
    await session.commit()
    await session.refresh(msg)
    return msg

async def _process_attachment_vision(
    event: Event,
    session: AsyncSession,
    attachment_ids: list[str],
) -> list[dict]:
    results = []
    brief = dict(event.brief_json or {})
    sources = dict(event.brief_sources or {})

    for aid in attachment_ids:
        att = await session.get(Attachment, aid)
        if not att:
            continue
        data = get_bytes(att.storage_key)
        if not data:
            continue
        vision = await extract_from_image(data, att.mime, brief)
        for upd in vision.get("updates") or []:
            path = upd.get("field_path")
            val = upd.get("value")
            sensitive = bool(upd.get("sensitive"))
            kind = upd.get("kind") or "other"

            if not path:
                continue

            if sensitive:
                pending = brief.get("_pending_vault") or {}
                pending[path] = {
                    "question": "Extracted from image",
                    "answer_type": "vision",
                    "kind": kind,
                    "value": str(val),
                    "confirmed": False,
                    "source": "vision",
                }
                brief["_pending_vault"] = pending
                sources[path] = "pending_vault_confirm_vision"
            else:
                _set_brief_path(brief, path, val)
                sources[path] = "vision_extracted"

        results.append(vision)

    event.brief_json = brief
    event.brief_sources = sources
    return results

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


@router.post("/reopen")
async def reopen_chat(
    event_id: str,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    event = await _get_owned_event(event_id, user, session)

    order = await _next_order(session, event_id)
    reopen_msg = ChatMessage(
        event_id=event_id,
        user_id=user.id,
        role="ai",
        kind="question",
        content="Chat reopened. Tell me what to update or add, or type below to guide me.",
        field_path=None,
        options=[],
        answered=False,
        order_index=order,
    )
    session.add(reopen_msg)
    await session.commit()
    await session.refresh(reopen_msg)

    return {"reopened": True, "message": _serialize(reopen_msg)}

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

    credential_mask = None
    if body.credential_id:
        cred = await session.get(CredentialProfile, body.credential_id)
        if cred and cred.user_id == user.id:
            credential_mask = cred.masked_hint

    display_value = body.value
    if body.attachment_ids:
        vision_results = await _process_attachment_vision(
            event, session, body.attachment_ids
        )
        # If no text was typed, build a short display summary from vision
        if not display_value.strip() and vision_results:
            extracted_names = []
            for vr in vision_results:
                for upd in vr.get("updates") or []:
                    if upd.get("value"):
                        extracted_names.append(str(upd["value"]))
            if extracted_names:
                display_value = ", ".join(extracted_names[:3])

    if body.value.strip() or not body.attachment_ids:
        display_value = _merge_answer_into_brief(
            event,
            msg,
            body.value,
            body.answer_type,
            credential_id=body.credential_id,
            credential_mask=credential_mask,
        )

    msg.answer = {
        "type": body.answer_type if body.value.strip() else "image",
        "value": display_value,
        "credential_id": body.credential_id,
    }
    msg.answered = True
    msg.edited_at = datetime.now(timezone.utc)

    if body.attachment_ids:
        msg.attachments = [{"id": aid} for aid in body.attachment_ids]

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