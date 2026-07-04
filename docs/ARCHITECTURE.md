# Architecture

## Design goal

Run an autonomous daily job-hunt on **serverless infrastructure (Vercel)** that a single
user controls entirely through **Telegram**, staying within free-tier limits.

The central constraint that shapes everything: **serverless functions are short-lived**
(Vercel caps execution at ~10s–300s depending on plan). There is no always-on process. So
the work is split into two stages — a fast scheduled scan, and heavier on-demand work
triggered by the user's tap.

---

## The two stages

```
        ┌──────────── Vercel Cron: once daily (e.g. 08:00) ──────────┐
        │  STAGE A — FETCH + SCORE  (fast, batched, unattended)      │
        │                                                           │
 Job    │   1. fetch today's new jobs from each source              │
 sources│   2. dedupe → upsert into `jobs`                          │
 ───────┼─► 3. one batched LLM call scores all new jobs vs resume   │
 Adzuna │   4. matches ≥ threshold → `matches` (status=pending)     │
 Jooble │   5. push each match to Telegram w/ Approve/Reject buttons │
 Remotive│      labelled ✉️ email-apply  or  🔗 portal/manual         │
 RemoteOK│                                                          │
 JSearch └───────────────────────────────────────────────────────────┘
 (LinkedIn/Indeed/                     │
  Glassdoor/ZipRecruiter)   you tap a button in Telegram
                                       │
        ┌──── STAGE B — TAILOR + DELIVER (on-demand, one job) ───────┐
        │  Telegram webhook receives the button callback            │
        │                                                           │
        │   1. verify callback secret → find the `matches` row      │
        │   2. APPROVE:                                             │
        │      a. LLM tailors resume_json + writes cover letter     │
        │      b. render tailored resume PDF → Supabase Storage     │
        │      c. branch on apply_kind:                             │
        │         • email  → Gmail API send (PDF attached)          │
        │                    → log application → "Sent ✅"           │
        │         • portal → send PDF + cover letter as Telegram    │
        │                    files + apply link → "📎 Ready"        │
        │   3. REJECT: mark rejected → "Skipped"                    │
        └───────────────────────────────────────────────────────────┘
```

**Why the split works:**

- **Stage A** only does cheap work: HTTP fetches + a single batched LLM scoring call. It
  processes a capped number of jobs (e.g. 40) so it always finishes inside the function
  time limit. It is **idempotent** — re-running never double-processes, thanks to the
  `dedupe_hash` unique constraint.
- **Stage B** does the expensive work (per-job LLM tailoring, PDF render, send) but only
  **one job at a time**, triggered by a human tap — so there's no batch-time pressure.

All state lives in Supabase, so every function invocation is independent and resumable.

---

## Components

| Component | Runs where | Responsibility |
|---|---|---|
| **Setup page** (`/setup`) | Next.js page on Vercel | One-time: resume upload, preferences, Gmail OAuth, Telegram link. Password-gated. |
| **Cron endpoint** (`/api/cron/scan`) | Vercel Cron → serverless fn | Stage A: fetch, dedupe, score, notify. Guarded by `CRON_SECRET`. |
| **Telegram webhook** (`/api/telegram/webhook`) | Serverless fn | Stage B: handle Approve/Reject callbacks. Guarded by a secret token. |
| **Gmail OAuth callback** (`/api/auth/google/callback`) | Serverless fn | Stores the Gmail refresh token during setup. |
| **Job-source adapters** | Library code | One module per source (Adzuna, Jooble, Remotive, RemoteOK, JSearch) normalizing to a common `Job` shape. |
| **LLM client** | Library code | Wraps OpenRouter for scoring, tailoring, cover letters. |
| **PDF renderer** | Library code | `@react-pdf/renderer` template → resume/cover-letter PDF. |
| **Supabase** | Managed service | Postgres (data) + Storage (resume + generated PDFs). |

---

## Request/trigger flows

**1. Setup (one time, human-driven)**
```
Browser → /setup (password) → upload resume → LLM extracts resume_json → save profile
        → "Connect Gmail" → Google OAuth → /api/auth/google/callback → store refresh token
        → "Link Telegram" → user sends /start to bot → store telegram_chat_id
```

**2. Daily scan (unattended)**
```
Vercel Cron (schedule in vercel.json) → GET /api/cron/scan?secret=CRON_SECRET
   → adapters fetch jobs → upsert jobs → batched LLM score → insert matches
   → Telegram sendMessage(match + inline keyboard) per match
```

**3. Approval (human-driven, async)**
```
User taps Approve → Telegram → POST /api/telegram/webhook (callback_query)
   → verify → tailor (LLM) → render PDF → Gmail send OR Telegram file send
   → editMessageText to reflect result
```

---

## Why these technology choices

- **Next.js on Vercel** — first-class serverless functions + Cron + a place to host the
  setup page, all in one deploy. Native OpenRouter/HTTP support.
- **Supabase** — free managed Postgres *and* file storage (for PDFs) in one service, so we
  don't need a separate blob store.
- **Telegram Bot API** — free, instant push notifications with inline buttons and file
  delivery; webhook model means no polling (fits serverless perfectly).
- **Gmail API (OAuth)** — lets applications send from the user's real address (best
  deliverability/authenticity), versus a transactional service that sends from a foreign domain.
- **`@react-pdf/renderer`** — pure-JS PDF generation that runs in a serverless function,
  avoiding heavy headless-browser tooling (Puppeteer) that doesn't fit Vercel's limits.
- **JSearch via RapidAPI** — a legitimate HTTP API that surfaces Google-for-Jobs listings
  (LinkedIn/Indeed/etc.) without us scraping or running a browser.

---

## Failure & safety model

- **Idempotency:** `dedupe_hash` unique key means a retried or overlapping scan is safe.
- **Guarded endpoints:** cron and webhook endpoints reject requests without the right secret.
- **Human-in-the-loop:** nothing is sent without an explicit Approve tap.
- **Daily send cap:** an upper bound on auto-emails/day protects sender reputation.
- **Truthful tailoring:** enforced by prompt design (see [PROMPTS.md](PROMPTS.md)); the user
  can spot-check every application before/after sending.
- **Error status:** any per-job failure in Stage B sets `matches.status = error` and reports
  the reason back in the Telegram message rather than failing silently.

---

## Out of scope (by design)

- Automated submission of portal application forms (LinkedIn/Indeed) — ToS + not
  serverless-friendly. Portal jobs are delivered to the user for manual upload.
- Multi-user / multi-tenant support.
- A full analytics dashboard — Telegram + minimal setup page is the entire UI.
