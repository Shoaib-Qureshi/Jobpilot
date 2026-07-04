# Roadmap

Build order, with a clear "done" definition per phase. Phases 1–5 already deliver real value
(daily scored matches pushed to Telegram); phases 6–7 add the auto-apply half.

Legend: ✅ done · 🔲 not started

---

## Phase 0 — Design docs 🔲→✅
Write the design as `.md` files so the whole system is reviewable before coding.
**Done when:** `README.md` + `docs/{ARCHITECTURE,DATA_MODEL,PIPELINE,INTEGRATIONS,SETUP,PROMPTS,ROADMAP}.md`
exist and are reviewed. *(This is the current step.)*

## Phase 1 — Scaffold 🔲
Next.js (App Router) app; `.env.example`; Supabase `schema.sql`; password-gated `/setup`
shell; `vercel.json` cron stub; deploy a skeleton to Vercel.
**Done when:** app deploys, `/setup` prompts for the password, DB schema is applied, and a
health route responds.

## Phase 2 — Profile & resume 🔲
Resume upload → Storage; PDF→text; LLM extraction → `resume_json`; preferences form persisting
`preferences`, `match_threshold`, `daily_send_cap`, `sender_name`, `contact_details`.
**Done when:** uploading a resume yields a sensible `resume_json` in `profile`, and
preferences save/load.

## Phase 3 — Job fetch 🔲
Source adapters normalizing to the common `Job` shape: Adzuna, Remotive, RemoteOK, Jooble,
then **JSearch** (with `apply_kind` tagging). Upsert with `dedupe_hash`.
**Done when:** calling the fetch layer populates `jobs` from multiple sources with no
duplicates across runs.

## Phase 4 — Scoring + daily cron 🔲
Batched LLM scoring; insert `matches` ≥ threshold; `/api/cron/scan` guarded by `CRON_SECRET`;
`vercel.json` daily schedule.
**Done when:** hitting `/api/cron/scan` fetches → scores → writes `matches`, and known
good/bad-fit jobs rank correctly.

## Phase 5 — Telegram bot 🔲
Send each match with Approve/Reject inline buttons (✉️/🔗 labels); `/api/telegram/webhook`
handling callbacks + `/start` linking; `editMessageText` on action.
**Done when:** a match arrives in Telegram, buttons work, and the message updates on tap.
*(System is already useful here: a daily curated, scored feed.)*

## Phase 6 — Tailoring + PDF 🔲
LLM résumé tailoring (truthful) + cover letter; `@react-pdf/renderer` template → PDF in the
`tailored` bucket.
**Done when:** approving a match produces a tailored PDF that renders correctly and a
job-specific cover letter, with no fabricated content in spot-checks.

## Phase 7 — Delivery 🔲
Gmail OAuth + send-on-approve for `email` jobs (log to `applications`); Telegram file delivery
for `portal` jobs; `daily_send_cap` enforcement.
**Done when:** an email job sends from your Gmail with the PDF attached (verified to your own
address first), and a portal job delivers PDF + cover letter + link in Telegram.

## Phase 8 — Polish 🔲
Error handling/retries with `status=error` surfaced in Telegram; "scan now" manual trigger;
old-jobs cleanup; optional anti-fabrication diff guard; optional "no matches today" note.
**Done when:** failures are visible and safe, and the daily loop runs unattended for a week
without manual intervention.

---

## Definition of overall done (MVP)

- Once a day, unattended, JobPilot fetches jobs (incl. LinkedIn/Indeed via JSearch), scores
  them, and messages strong matches to Telegram.
- One tap approves; email jobs auto-send from your Gmail, portal jobs arrive as ready-to-upload
  files — all within Vercel/Supabase/Telegram/OpenRouter free (or near-free) tiers.
- Nothing sends without your approval; nothing is fabricated in your documents.

## Deferred / future ideas (not in MVP)

- A separate non-serverless worker for direct portal scraping/apply (explicitly out of scope
  now due to ToS + infra).
- Multiple resume variants per job family.
- Weekly summary analytics (applications sent, response rate) in Telegram.
- Encrypting sensitive token columns at the app layer.
