# JobPilot — Daily Job-Application Agent

JobPilot is a personal, single-user agent that hunts for jobs matching your resume **once
a day**, scores each against your profile, and — after you approve it from **Telegram** —
tailors your resume, writes a cover letter, and either **emails the application from your
Gmail** or hands you ready-to-upload files for portal jobs.

It runs on **Vercel** (free tier) so it works without your laptop on.

---

## What it does (in one picture)

```
  Daily cron (Vercel)                 You (Telegram)                Delivery
  ─────────────────────               ──────────────               ─────────────────
  fetch today's jobs   ──►  score  ──►  "Match: Senior Dev @ Acme    ──►  ✉️  Gmail auto-send
  (Adzuna, Jooble,          vs           score 87  [Approve][Reject]"      (PDF attached)
   Remotive, JSearch=       resume                    │                 or
   LinkedIn/Indeed…)                                  └── Approve ──►    🔗  PDF + cover letter
                                                                            sent to Telegram +
                                                                            apply link (you upload)
```

- **Runs daily, not continuously** — serverless functions are short-lived; one scheduled
  run per day collects that day's fresh postings, scores them, and messages you.
- **You stay in control** — nothing is sent until you tap **Approve** in Telegram.
- **Two apply paths** — jobs with a contact email are auto-emailed from your Gmail; portal
  jobs (most LinkedIn/Indeed) get tailored materials delivered to you for a fast manual upload.
- **Truthful tailoring** — the LLM reorders and emphasizes your real experience to match the
  job description; it never invents experience.

---

## How it works (high level)

1. **Setup once** (a tiny private web page): upload your resume, set preferences, connect
   your Gmail, and link your Telegram.
2. **Every day**, a Vercel Cron job:
   - fetches new jobs from job APIs (incl. JSearch for LinkedIn/Indeed/Glassdoor/ZipRecruiter),
   - de-duplicates and stores them,
   - scores them against your resume with one batched LLM call,
   - sends each strong match to Telegram with **Approve / Reject** buttons.
3. **When you tap Approve**, a Telegram webhook:
   - tailors your resume + writes a cover letter,
   - renders a PDF,
   - **emails it from your Gmail** (if the job lists an email), or **sends the PDF +
     cover letter to Telegram** with the apply link (portal jobs).

---

## Tech stack

| Layer | Choice |
|---|---|
| App / hosting | Next.js (App Router) on Vercel |
| Database + file storage | Supabase (Postgres + Storage) |
| LLM | OpenRouter (model set via env) |
| Approval UI | Telegram Bot API (free) |
| Email sending | Gmail API (OAuth2) |
| PDF generation | `@react-pdf/renderer` |
| Job sources | Adzuna, Jooble, Remotive, RemoteOK, JSearch (RapidAPI) |

---

## Documentation

Read these in order to understand the full design:

1. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — system architecture & why it's shaped this way
2. [docs/DATA_MODEL.md](docs/DATA_MODEL.md) — database tables & statuses
3. [docs/PIPELINE.md](docs/PIPELINE.md) — the daily scan & approval flows, step by step
4. [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) — external services & environment variables
5. [docs/SETUP.md](docs/SETUP.md) — how to get every key and deploy to Vercel
6. [docs/PROMPTS.md](docs/PROMPTS.md) — the LLM prompts (scoring, tailoring, cover letters)
7. [docs/ROADMAP.md](docs/ROADMAP.md) — build phases and "done" criteria

---

## Status

**Phase 0 — design docs.** No application code yet. These documents define the system to
be built. See [docs/ROADMAP.md](docs/ROADMAP.md) for the build plan.

---

## Important limitations (read before building)

- **No portal auto-submit.** We never fill LinkedIn/Indeed application forms automatically
  (against their ToS and not feasible on serverless). Portal jobs are handed to you for a
  quick manual upload.
- **Auto-send needs an email.** Only jobs that expose a contact email can be fully
  auto-applied. That's a minority of listings; portal jobs still get tailored materials.
- **Free-tier query budgets.** JSearch's free tier (~200 requests/month) caps how many
  searches per day — budget your preference queries accordingly.
- **Single user.** This is built for one person (you), not a multi-tenant product.
