import asyncio
import json
from typing import Any

from google import genai
from google.genai import types

from app.config import settings

_client: genai.Client | None = None


def _get_client() -> genai.Client:
    global _client
    if _client is None:
        _client = genai.Client(api_key=settings.gemini_api_key)
    return _client


NEXT_QUESTION_PROMPT = """You are Applify, an AI assistant gathering details for an application/event.

You receive:
- The event's current brief_json
- Event type
- A list of questions already asked (answered or skipped) — NEVER ask these again
- The latest user guidance prompt (if any)
- The user's saved default emails: __EMAILS__
- Saved credential profiles (masked only): __CREDS__

Generate AT MOST ONE next critical question if a key detail is still missing.
If nothing critical is missing, return {"question": null}.

Return ONLY valid JSON:
{
  "question": {
    "field_path": "path.in.brief",
    "question": "Short clear question",
    "options": [{"label": "Option", "value": "value"}],
    "allow_free_text": true
  }
}
or
{"question": null}

Rules:
- Never repeat a question already in "asked".
- Prefer questions whose answers are essential to apply/participate.
- Options should be short.
- ONLY for questions specifically asking for an email address: include each address from default_emails as an option {"label": "<email>", "value": "<email>"} (NOT masked).
- ONLY for questions specifically asking for email, phone, password, username, or api_key: you may include matching saved credential profiles as options with {"label": "<masked_hint>", "value": "<credential_id>", "masked": true}.
- DO NOT include email/credential options for unrelated questions (like team name, project title, dates, etc.).
- If allow_free_text is true, user can type a custom answer.

Event type: __EVENT_TYPE__
Already asked (do not repeat): __ASKED__
Latest user guidance: __GUIDANCE__
Current brief_json:
__BRIEF__
"""


async def generate_next_question(
    brief_json: dict[str, Any],
    event_type: str,
    asked_questions: list[str],
    default_emails: list[str] | None = None,
    latest_guidance: str = "",
    context: list[dict[str, Any]] | None = None,
    credential_hints: list[dict[str, Any]] | None = None,
) -> dict[str, Any] | None:
    context_str = json.dumps(context or [])[:6000]
    creds_str = json.dumps(credential_hints or [])[:3000]
    prompt = (
        NEXT_QUESTION_PROMPT
        .replace("__EVENT_TYPE__", str(event_type or "other"))
        .replace("__EMAILS__", json.dumps(default_emails or []))
        .replace("__CREDS__", creds_str)
        .replace("__ASKED__", json.dumps(asked_questions)[:8000])
        .replace("__GUIDANCE__", (latest_guidance or "")[:3000])
        .replace("__BRIEF__", json.dumps(brief_json, indent=2)[:15000])
    )
    prompt += f"\n\nRecent conversation context (last 10 messages):\n{context_str}"

    client = _get_client()
    response = None
    for attempt in range(3):
        try:
            response = client.models.generate_content(
                model="gemini-3.5-flash-lite",
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    temperature=0.0,
                ),
            )
            break
        except Exception:
            if attempt < 2:
                await asyncio.sleep(2 * (attempt + 1))
            else:
                return None

    if not response or not response.text:
        return None

    try:
        data = json.loads(response.text)
        q = data.get("question")
        if isinstance(q, dict) and q.get("question"):
            return q
        return None
    except Exception:
        return None