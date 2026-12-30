# Applify Roadmap

## Legend
- ✅ Done
- 🚧 In progress / next
- ⬜ Pending

## Commit Strategy
- One commit per module: `M#.# <short description>`
- One final commit per phase: `Phase # complete`

## Phase 0 — Scaffold (✅ DONE)
- ✅ M0.1 Repo structure, FastAPI + Next.js scaffold
- ✅ M0.2 Neon Postgres connected, `/health` working
- ✅ M0.3 `.env`, VAPID keys, platform fixes locked

## Phase 1 — Universal Intake & Extraction (✅ DONE)
- ✅ M1.1 `Event` table + `POST /events`, `GET /events`, `GET /events/{id}`
- ✅ M1.2 Crawler: Crawl4AI + Playwright + subpage filtering
- ✅ M1.3 Universal extractor: free-form brief + workflow + dates
- ✅ M1.4 Frontend test page for URL + raw text
- ✅ M1.5 Prompt hardening: null-when-unknown, grounding, dynamic event_type

## Phase 2 — Auth, Users, Account Creation (✅ DONE)
- ✅ M2.1 User table, Argon2/bcrypt hashing, signup/login, session tokens
- ✅ M2.2 Email 2FA infra: token table, email service, request-code + verify-code
- ✅ M2.3 Signup flow: email, password, APIN, recovery key display
- ✅ M2.4 Login/logout, route guard
- ✅ M2.5 Profile v1: change password and change APIN via email 2FA
- ✅ M2.6 Multi-user isolation across all tables and queries; extraction retry on Gemini 503; subpage filter tightened; frontend state cleared on logout/login

## Phase 3 — Question-Card Stream, Brief Sync, Credential Profiles (✅ DONE)
- ✅ M3.1 `ChatMessage` table (`role`: ai | user_guide, `kind`, `field_path`, `answered`, `answer`, `edited_at`)
- ✅ M3.2 One-question-at-a-time gap-analysis generator with skip and send button
- ✅ M3.3 Answer merge policy: `field_path` write to `brief_json`, provenance in `brief_sources`, sensitive detection
- ✅ M3.4 `CredentialProfile` table + ciphertext-only CRUD endpoints
- ✅ M3.5 Question-card generator pulls matching Credential Profiles as masked options; vault-ref merge
- ✅ M3.6 Split-second highlight + `Answered` tag on selection
- ✅ M3.7 Context builder: `brief_json` + last 10 messages
- ✅ M3.8 QuestionCard component (`Applify` label, options, free text, image button, edit control)
- ✅ M3.9 UserPromptCard component (user accent color, `{User Name}` label)
- ✅ M3.10 BriefPanel recursive renderer with masked vault refs + unmask on APIN
- ✅ M3.11 Manual Brief edit writes to `brief_json` + provenance
- ✅ M3.12 Finalization announcement, read-only lock, Reopen flow
- ✅ M3.13 Inline edit of any answered container (switch credential or free text) without touching other containers

## Phase 4 — App Shell (🚧 IN PROGRESS)
- ✅ M4.1 App shell: nav (Home / Events / Profile), auth guard, shared `AppNav`
- ✅ M4.2 Home timeline from `dates[]`, active only, toggle for completed/expired/archived, dynamic type filter chips, one-card-per-event layout, Quick Add
- ✅ M4.3 Events page: list with search, dynamic type/status filters, archived toggle
- ✅ M4.4 Event actions: inline status change, archive/unarchive, delete, open dual-panel Chat + Brief
- ✅ M4.5 Profile v2: default email list, quiet hours, data export, delete account, injected default email options into chat
- 🚧 M4.6 Auto-archive 5 days after expiry with notification
- 🚧 M4.7 Locked Section in Profile: APIN gate, Credential Profiles CRUD, auto-lock on navigation, frequent-field suggestions

## Phase 5 — Chat Images & Vision (⬜ PENDING)
- ⬜ M5.1 `Attachment` table + R2 integration
- ⬜ M5.2 Paste (`Ctrl+V`) and device picker in ChatPanel
- ⬜ M5.3 Vision extraction into `brief_json` with confidence rules
- ⬜ M5.4 Sensitive detection → confirm → Vault route
- ⬜ M5.5 Vision context policy: keep image for current turn + one follow-up

## Phase 6 — Vault Encryption (⬜ PENDING)
- ⬜ M6.1 `VaultEntry` table + ciphertext-only endpoints
- ⬜ M6.2 Client crypto layer: PBKDF2-SHA-256 (600k) → KEK → per-entry DEK → AES-256-GCM
- ⬜ M6.3 Masking helper (`acd******00`)
- ⬜ M6.4 Unmask dialog: APIN prompt, auto-lock on navigation
- ⬜ M6.5 Credential capture flow from chat/vision → confirm → encrypt → store → Brief masked hint
- ⬜ M6.6 APIN change: client re-encrypts all vault + credential profile entries

## Phase 7 — Notifications & Scheduler (⬜ PENDING)
- ⬜ M7.1 `Reminder` + `PushSubscription` tables, scheduler loop
- ⬜ M7.2 Web Push via VAPID; service worker; permission prompt on Home
- ⬜ M7.3 Triggers: deadline < 3d (`todo`), follow-up 7d (`applied`), start < 1d, archive notice
- ⬜ M7.4 Notification deep link → opens event

## Phase 8 — Deployment & Hardening (⬜ PENDING)
- ⬜ M8.1 Render backend + Vercel frontend, env vars, CORS
- ⬜ M8.2 Prompt tuning with real URLs to reduce hallucinations
- ⬜ M8.3 Error handling polish
- ⬜ M8.4 Full QA pass

## Finalized Decisions Log
- A: Email + password auth
- B: APIN set at account creation; changeable via email 2FA
- C: Context = `brief_json` + last 10 messages
- D: Auto-write high-confidence, ask low-confidence/sensitive
- E: Images stored in Cloudflare R2
- F: Chat open until status completed/expired; Reopen button
- G: Home shows active only; toggle for completed/expired
- H: Manual delete + archive; auto-archive 5 days after expiry with notification
- I: Credential Profiles in locked Profile section; masked in chat options; split-second highlight + `Answered` tag; masked in Brief with unmask on APIN
- J: Question-card stream (no speech bubbles); user guide prompts in accent-colored container labeled with user name; inline edit of any answered container (switch credential or free text); sending a user prompt reopens finalized chat
- K: Credential kinds fixed set (email, password, username, phone, api_key, custom) with custom fallback; user can skip missing details; app suggests frequent fields per user
- L: Auto-lock on navigation only