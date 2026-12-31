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
- ✅ M1.2 Crawler: Crawl4AI + subpage filtering (httpx fallback in prod)
- ✅ M1.3 Universal extractor: free-form brief + workflow + dates
- ✅ M1.4 Frontend test page for URL + raw text
- ✅ M1.5 Prompt hardening: null-when-unknown, grounding, dynamic event_type

## Phase 2 — Auth, Users, Account Creation (✅ DONE)
- ✅ M2.1 User table, Argon2/bcrypt hashing, signup/login, session tokens
- ✅ M2.2 Email 2FA infra: token table, email service, request-code + verify-code
- ✅ M2.3 Signup flow: email, password, APIN, recovery key display
- ✅ M2.4 Login/logout, route guard
- ✅ M2.5 Profile v1: change password and change APIN via email 2FA
- ✅ M2.6 Multi-user isolation; extraction retry on Gemini 503; frontend state reset

## Phase 3 — Question-Card Stream, Brief Sync, Credential Profiles (✅ DONE)
- ✅ M3.1 `ChatMessage` table (`role`, `kind`, `field_path`, `answered`, `answer`, `edited_at`)
- ✅ M3.2 One-question-at-a-time generator with skip/send
- ✅ M3.3 Answer merge policy with `field_path`, provenance, sensitive detection
- ✅ M3.4 `CredentialProfile` table + ciphertext-only CRUD
- ✅ M3.5 Masked credential options in chat + vault-ref merge
- ✅ M3.6 Split-second highlight + `Answered` tag
- ✅ M3.7 Context builder (`brief_json` + last 10 messages)
- ✅ M3.8 QuestionCard UI (`Applify` label, options, free text, edit)
- ✅ M3.9 UserPromptCard UI (accent color, `{User Name}`)
- ✅ M3.10 BriefPanel recursive renderer + provenance badges
- ✅ M3.11 Manual Brief edit write-back
- ✅ M3.12 Finalization lock + Reopen flow
- ✅ M3.13 Inline edit of answered containers without touching others

## Phase 4 — App Shell (✅ DONE)
- ✅ M4.1 Shared `AppNav` + `AuthGuard` wrapper
- ✅ M4.2 Home Timeline: one-card-per-event, dynamic type chips, active toggle, Quick Add, 2-line right side, archive/delete
- ✅ M4.3 Events page: search, dynamic type/status filters, archived toggle
- ✅ M4.4 Event actions: inline status change, archive/unarchive, delete, dual-panel open
- ✅ M4.5 Profile v2: default email list, quiet hours, export, delete account, email options injected into chat
- ✅ M4.6 Auto-archive 5 days after expiry
- ✅ M4.7 Locked Section: APIN gate, Credential Profiles CRUD, auto-lock on navigation

## Phase 5 — Chat Images & Vision (✅ DONE)
- ✅ M5.1 `Attachment` table + local/R2 storage service
- ✅ M5.2 Image paste (`Ctrl+V`) and picker in ChatPanel + thumbnails on answered cards
- ✅ M5.3 Vision extraction into `brief_json` with confidence rules
- ✅ M5.4 Sensitive detection from image → `_pending_vault` confirmation
- ✅ M5.5 Vision context handling and empty-answer image send

## Phase 6 — Vault Encryption (✅ DONE)
- ✅ M6.1 `VaultEntry` table + ciphertext-only endpoints
- ✅ M6.2 Client crypto layer: PBKDF2-SHA-256 (600k) → KEK → per-entry DEK → AES-256-GCM
- ✅ M6.3 Masking helper (`acd******00`) + Unmask dialog (APIN prompt, auto-lock on navigation)
- ✅ M6.4 Sensitive confirmation flow from chat/vision → confirm → encrypt → VaultEntry store, `_pending_vault` pruning
- ✅ M6.5 APIN change: client re-encrypts all vault + credential profile entries; LockedSection uses real AES-256-GCM

## Phase 7 — Notifications & Scheduler (✅ DONE)
- ✅ M7.1 `Reminder` + `PushSubscription` tables, scheduler loop
- ✅ M7.2 Web Push via VAPID; service worker; permission prompt
- ✅ M7.3 Triggers: deadline < 3d, deadline < 1d, follow-up 7d, start < 1d, archive notice
- ✅ M7.4 Notification deep link → opens event

## Phase 8 — Deployment & Hardening (✅ DONE)
- ✅ M8.1 Render backend + Vercel frontend, env vars, CORS
- ✅ M8.2 Prompt tuning with real URLs + httpx crawler for Render OOM fix
- ✅ M8.3 Error handling polish
- ✅ M8.4 Full QA pass (Unarchive fix with 6h auto-archive guard)
- ✅ M8.5 Autofill off on APIN/password inputs, hidden Security sections, real SMTP 2FA, default email + masked credential suggestions in chat

## Phase 9 — Follow-up Security & UX (⬜ PLANNED)
- ⬜ M9.1 Vault edit: replace value of an existing `VaultEntry` from Event Brief with APIN re-encryption
- ⬜ M9.2 Unauthenticated forgot flows: forgot password + forgot APIN via email OTP
- ⬜ M9.3 Signup email verification: real email OTP before account activation

## Finalized Decisions Log
- A: Email + password auth
- B: APIN set at account creation; changeable via email 2FA
- C: Context = `brief_json` + last 10 messages
- D: Auto-write high-confidence, ask low-confidence/sensitive
- E: Images stored in Cloudflare R2 (local fallback for dev/Render)
- F: Chat open until status completed/expired; Reopen button
- G: Home shows active only; toggle for completed/expired/archived
- H: Manual delete + archive; auto-archive 5 days after expiry
- I: Credential Profiles in locked Profile section; masked in chat options; split-second highlight + `Answered`; masked in Brief with unmask on APIN
- J: Question-card stream; user guide prompts accented + user name; inline edit of answered containers; user prompt reopens finalized chat
- K: Credential kinds fixed set with custom fallback; frequent-field suggestions
- L: Auto-lock on navigation only
- M: APIN/password inputs disable browser autofill; real SMTP 2FA; Security sections collapsed under `<details>`