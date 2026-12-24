# Applify

AI-based personal application manager for internships, hackathons, jobs, scholarships, and courses.

Applify turns a link or pasted text into a structured event record, asks gap-filling questions through a guided question-card stream, maintains a live editable Event Brief, protects credentials with an APIN vault, and sends deadline notifications. Android-only PWA.

## Core Principles

- **No fixed schema for event data.** AI generates free-form `brief_json` and `workflow_json` per event.
- **One fixed companion** `dates[]` drives the timeline.
- **Chat is a question-card stream**, not a two-person messenger. Every answered container is editable.
- **Event Brief is mutable**; manual edits write directly into `brief_json` with provenance.
- **Credential Profiles** live in a locked Profile section, masked everywhere, unmasked only with APIN.
- **Vault is client-side encrypted.** Server never sees plaintext credentials or APIN.
- **Auth** is email + password. APIN is set at account creation and changeable via email 2FA.
- **Android-only** (Chrome Web Push).

## Stack

| Layer | Tool |
|---|---|
| Backend | FastAPI (Python 3.11), SQLAlchemy async, Neon Postgres |
| AI | Gemini (`gemini-3.5-flash-lite`) |
| Crawler | Crawl4AI + Playwright Chromium |
| Frontend | Next.js (TypeScript), Tailwind, PWA |
| Images | Cloudflare R2 |
| Push | Web Push (VAPID) |
| Deploy | Render (backend), Vercel (frontend) |

## Pages

- **Home** — timeline of active events (`todo`, `applied`, `in_progress`) with toggle for completed/expired.
- **Events** — list of all events; each opens dual-panel Chat + Event Brief (tabs on mobile).
- **Profile** — auth settings, default email list, notification preferences, Locked Section (Credential Profiles), APIN/password change via 2FA, data export.

## Local Development

### Backend:
```powershell
cd D:\Projects\applify\backend
.venv\Scripts\activate
uv pip install -r requirements.txt
playwright install chromium
uvicorn app.main:app --port 8000
```

### Frontend:
```powershell
cd D:\Projects\applify\frontend
npm install
npm run dev
```

Do not use --reload locally with Playwright on Windows.

## Environment
- backend/.env — GEMINI_API_KEY, DATABASE_URL, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, R2_*, EMAIL_*

- frontend/.env.local — NEXT_PUBLIC_API_URL

## Neon URL rules:

- postgresql:// → postgresql+asyncpg://

- sslmode=require → ssl=require

- Remove channel_binding

## API (current)
- GET /health

- POST /events — body { "url": "...", "raw_text": "...optional..." }

- GET /events

- GET /events/{id}

## Status
See ROADMAP.md.
