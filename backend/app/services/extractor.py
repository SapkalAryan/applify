import asyncio
import json
import re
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


def _strip_json_fence(text: str) -> str:
    text = text.strip()
    match = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.DOTALL)
    if match:
        return match.group(1)
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        return text[start : end + 1]
    return text


def _parse_json(text: str) -> dict[str, Any]:
    cleaned = _strip_json_fence(text)
    data = json.loads(cleaned)
    if not isinstance(data, dict) or not data:
        raise ValueError("AI returned empty or non-object JSON")
    return data


EXTRACTION_PROMPT = """You are a strict, grounded information extraction engine for Applify.

You receive content from event pages, internship/job listings, hackathons, or raw text messages (including WhatsApp/social posts).
Extract ONLY what is explicitly present or directly stated in the provided content.

STRICT GROUNDING RULES:
1. Return ONLY valid JSON. No markdown fences, no commentary.
2. Never invent, assume, or guess values. If a detail is not explicitly present in the content, set it to null or omit it.
3. Do NOT copy UI text like "Apply Now", "Get Started", "Login", "Privacy Policy", "Terms", "Share".
4. Determine "event_type" strictly from context. Use short lowercase labels (e.g. "internship", "hackathon", "quiz", "competition", "scholarship", "workshop", "job", "course"). Never return "None" or empty string; if unclear, use "other".
5. "event_name" must be the actual title. For jobs/internships use "<Role> at <Company>" if both are present. Never use the raw URL as event_name when a title exists; fall back to URL only if no title exists.
6. All dates/times must be ISO 8601 (YYYY-MM-DDTHH:MM:SSZ). If only a date is given, use T00:00:00Z. Never fabricate dates.
7. Required top-level keys:
   - "event_name" (string or null)
   - "event_type" (string, default "other")
   - "organizer" (string or null)
   - "description" (string or null, max 3 sentences, grounded in content)
   - "dates" (array of {"label", "datetime", "kind": "deadline"|"start"|"end"|"round"}; empty array if none)
   - "workflow" (free-form JSON describing expected steps based ONLY on content; empty object if none)
8. Additional keys allowed only when actually present in content (stipend, eligibility, prizes, team_size, location, required_materials, contact, platform, registration_fee, responsibilities).
9. If input is only a short message without dates, return "dates": [].
10. Every non-null value must be directly traceable to the provided content.

Here is the content:
__CONTENT__
"""


async def extract_event_info(pages: list[dict[str, str]]) -> dict[str, Any]:
    content_parts = []
    for page in pages:
        content_parts.append(f"### URL: {page['url']}\n\n{page['markdown'][:12000]}")
    combined = "\n\n---\n\n".join(content_parts)[:40000]

    prompt = EXTRACTION_PROMPT.replace("__CONTENT__", combined)
    client = _get_client()

    response = None
    last_exc: Exception | None = None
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
        except Exception as exc:
            last_exc = exc
            if attempt < 2:
                await asyncio.sleep(2 * (attempt + 1))
            else:
                raise RuntimeError(
                    "Gemini temporarily unavailable (503/high demand). Please retry."
                ) from last_exc

    data = _parse_json(response.text if response else "")

    dates = data.pop("dates", [])
    workflow = data.pop("workflow", {})

    allowed_types = {
        "internship", "hackathon", "job", "course", "scholarship",
        "quiz", "competition", "workshop", "other",
    }
    event_type = str(data.get("event_type") or "").lower().strip()
    if event_type in ("none", "null", ""):
        event_type = "other"
    if event_type not in allowed_types:
        # keep custom AI label if short and meaningful, else other
        if not event_type or len(event_type) > 40:
            event_type = "other"
    data["event_type"] = event_type

    # Sanitize dates
    clean_dates = []
    if isinstance(dates, list):
        for d in dates:
            if not isinstance(d, dict):
                continue
            dt = d.get("datetime")
            if not dt or not isinstance(dt, str):
                continue
            clean_dates.append({
                "label": str(d.get("label") or d.get("kind") or "Event"),
                "datetime": dt,
                "kind": str(d.get("kind") or "event").lower(),
            })

    return {
        "brief_json": data,
        "workflow_json": workflow if isinstance(workflow, dict) else {},
        "dates": clean_dates,
    }


VISION_PROMPT = """You are Applify's vision extraction engine.

You receive an image attached by the user during an application workflow and the event's current brief_json.

Extract ONLY what is clearly visible in the image. Do not guess or invent.
Return ONLY valid JSON:
{
  "updates": [
    {
      "field_path": "path.in.brief",
      "value": "string value",
      "confidence": 0.0-1.0,
      "sensitive": true|false,
      "kind": "email|password|api_key|phone|username|date|amount|id|other"
    }
  ],
  "notes": "short optional note"
}

Rules:
- If sensitive is true, do NOT put plaintext secret in "value"; put masked hint or "[redacted]".
- Only include updates clearly visible and useful.
- Match existing brief_json keys when possible.
"""


async def extract_from_image(
    image_bytes: bytes,
    mime: str,
    brief_json: dict[str, Any],
) -> dict[str, Any]:
    import base64

    client = _get_client()
    prompt = (
        VISION_PROMPT
        + "\n\nCurrent brief_json:\n"
        + json.dumps(brief_json or {}, indent=2)[:12000]
    )

    response = None
    for attempt in range(3):
        try:
            response = client.models.generate_content(
                model="gemini-3.5-flash-lite",
                contents=[
                    {"text": prompt},
                    {
                        "inline_data": {
                            "mime_type": mime,
                            "data": base64.b64encode(image_bytes).decode("ascii"),
                        }
                    },
                ],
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
                return {"updates": [], "notes": ""}

    if not response or not response.text:
        return {"updates": [], "notes": ""}

    try:
        data = json.loads(response.text)
        updates = data.get("updates") or []
        if not isinstance(updates, list):
            updates = []
        return {"updates": updates, "notes": str(data.get("notes") or "")}
    except Exception:
        return {"updates": [], "notes": ""}