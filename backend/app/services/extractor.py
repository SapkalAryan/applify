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


EXTRACTION_PROMPT = """You are an information extraction engine for an application manager called Applify.

You will receive content from an event page, internship listing, hackathon, job post, or raw text message (including WhatsApp/social media messages with links).
Extract everything useful into a single JSON object.

Requirements:
1. Return ONLY valid JSON. No explanations, no markdown fences.
2. The JSON is completely free-form. Decide the keys yourself based on what this event actually contains.
3. Include all important details: event/internship/job name, company/organizer, role, stipend/salary, dates, deadlines, eligibility, registration steps, required materials, platform, contact, prizes, rounds, location, responsibilities, etc.
4. For any date or time, use ISO 8601 format when possible.
5. Also include a key called "dates" which is an array of objects, each containing "label", "datetime" (YYYY-MM-DDTHH:MM:SSZ), and "kind" (deadline, start, end, or round).
6. Also include a key called "workflow" which is a free-form JSON describing the expected application and participation steps.
7. Do not invent details that are not present or clearly implied. Use null if a field is unknown.
8. Set "event_name" to the proper title (for jobs/internships use "<Role> at <Company>") and "event_type" to one of: internship, hackathon, job, course, scholarship, other.

Here is the content:
__CONTENT__
"""


async def extract_event_info(pages: list[dict[str, str]]) -> dict[str, Any]:
    content_parts = []
    for page in pages:
        content_parts.append(f"### URL: {page['url']}\n\n{page['markdown'][:15000]}")
    combined = "\n\n---\n\n".join(content_parts)[:50000]

    prompt = EXTRACTION_PROMPT.replace("__CONTENT__", combined)

    client = _get_client()
    response = client.models.generate_content(
        model="gemini-3.5-flash-lite",
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            temperature=0.1,
        ),
    )

    data = _parse_json(response.text or "")

    dates = data.pop("dates", [])
    workflow = data.pop("workflow", {})

    return {
        "brief_json": data,
        "workflow_json": workflow if isinstance(workflow, dict) else {},
        "dates": dates if isinstance(dates, list) else [],
    }