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

STRICT RULES:
1. Return ONLY valid JSON. No markdown fences, no commentary.
2. Never invent, assume, or guess values. If a detail is not in the content, set it to null.
3. Do not copy placeholder text from buttons/menus/navigation/footer (e.g. "Get started", "Apply Now", "Login", "Privacy Policy").
4. Determine "event_type" strictly from context. Allowed values: "internship", "hackathon", "job", "course", "scholarship", "other". Never return the string "None"; if unknown, use "other".
5. "event_name" must be the actual title. For jobs/internships use "<Role> at <Company>" when both are present. If only one is present, use that. If neither, use the page title. Never use the URL as event_name.
6. The JSON is free-form for event details — decide appropriate keys based on what this event actually contains, but do not create empty/null-only filler keys except the required top-level keys below.
7. All dates/times must be ISO 8601 (YYYY-MM-DDTHH:MM:SSZ) when explicitly present with a date. If only a date is given, use T00:00:00Z.
8. Required top-level keys that must always exist:
   - "event_name" (string or null)
   - "event_type" (one of the allowed values, default "other")
   - "organizer" (string or null)
   - "description" (string or null, max 3 sentences, based only on content)
   - "dates" (array of objects: {"label": string, "datetime": ISO string, "kind": "deadline"|"start"|"end"|"round"} — empty array if none)
   - "workflow" (free-form JSON object describing the expected application/participation steps based only on content; empty object if none)
9. Additional domain keys are allowed when actually present in the content (e.g. stipend, eligibility, prizes, team_size, location, required_materials, contact, platform, registration_fee, responsibilities).
10. If the input is only a short message or raw text without dates, do not fabricate dates; leave "dates": [].

Here is the content:
__CONTENT__
"""


import asyncio


async def extract_event_info(pages: list[dict[str, str]]) -> dict[str, Any]:
    content_parts = []
    for page in pages:
        content_parts.append(f"### URL: {page['url']}\n\n{page['markdown'][:12000]}")
    combined = "\n\n---\n\n".join(content_parts)[:40000]

    prompt = EXTRACTION_PROMPT.replace("__CONTENT__", combined)

    client = _get_client()

    last_exc: Exception | None = None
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

    allowed_types = {"internship", "hackathon", "job", "course", "scholarship", "other"}
    event_type = str(data.get("event_type") or "").lower().strip()
    if event_type not in allowed_types:
        data["event_type"] = "other"

    return {
        "brief_json": data,
        "workflow_json": workflow if isinstance(workflow, dict) else {},
        "dates": dates if isinstance(dates, list) else [],
    }
    
VISION_PROMPT = """You are Applify's vision extraction engine.

You receive:
- An image attached by the user during an application workflow (e.g. a screenshot of a registration confirmation, form, portal, schedule, or message).
- The event's current brief_json.

Extract ONLY what is clearly visible in the image. Do not guess or invent.
Return ONLY valid JSON with this shape:
{
  "updates": [
    {
      "field_path": "path.in.brief",
      "value": "string value to store",
      "confidence": 0.0-1.0,
      "sensitive": true|false,
      "kind": "email|password|api_key|phone|username|date|amount|id|other"
    }
  ],
  "notes": "short optional note about what the image shows"
}

Rules:
- Never put a sensitive value in "value" if sensitive is true; instead put a masked hint or "[redacted]" and set sensitive true.
- Only include updates for fields that are actually visible in the image and useful.
- field_path should match keys already in brief_json when possible; otherwise use a reasonable new key.
- Confidence reflects how certain the text/values are (low if blurry or ambiguous).
"""


async def extract_from_image(
    image_bytes: bytes,
    mime: str,
    brief_json: dict[str, Any],
) -> dict[str, Any]:
    import base64

    client = _get_client()
    prompt = VISION_PROMPT + "\n\nCurrent brief_json:\n" + json.dumps(brief_json or {}, indent=2)[:12000]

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