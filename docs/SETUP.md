# Setup & Deployment Guide

How to obtain every key and get JobPilot running on Vercel. Do these once. Estimated time:
~45–60 minutes the first time (most of it is Google OAuth).

> You don't need to do any of this yet — this is the target checklist for when the app is
> built. It's documented now so the design is complete and you know what accounts to prepare.

---

## 0. Prerequisites

- Node.js 18+ and npm installed locally.
- A GitHub account (to connect to Vercel) — optional but recommended.
- Your resume as a PDF.

---

## 1. Supabase (database + storage)

1. Create a project at supabase.com (free tier).
2. From **Project Settings → API**, copy:
   - `Project URL` → `SUPABASE_URL`
   - `anon public` key → `SUPABASE_ANON_KEY`
   - `service_role` key → `SUPABASE_SERVICE_ROLE_KEY` (**keep secret**)
3. Run the schema (a `schema.sql` will ship with the app) in **SQL Editor** to create
   `profile`, `jobs`, `matches`, `applications`.
4. In **Storage**, create two **private** buckets: `resumes` and `tailored`.

## 2. OpenRouter (LLM)

1. Sign up at openrouter.ai, add a small credit balance.
2. Create an API key → `OPENROUTER_API_KEY`.
3. Pick a model id for `OPENROUTER_MODEL` (a cost-effective, capable model). You can change
   this any time without code changes.

## 3. Telegram bot (notifications + approvals)

1. In Telegram, open **@BotFather** → `/newbot` → follow prompts.
2. Copy the token → `TELEGRAM_BOT_TOKEN`.
3. Invent a random string for `TELEGRAM_WEBHOOK_SECRET`.
4. After deploying (step 8), register the webhook once:
   ```
   https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<app>/api/telegram/webhook&secret_token=<TELEGRAM_WEBHOOK_SECRET>
   ```
5. Get your chat linked during in-app setup (send `/start` to your bot).

## 4. Google / Gmail API (send as you)

1. Go to Google Cloud Console → create a project.
2. **APIs & Services → Library →** enable **Gmail API**.
3. **OAuth consent screen** → External → add yourself as a **Test user** (keeps it in
   testing mode, which is fine for personal use).
4. **Credentials → Create OAuth client ID → Web application.**
   - Authorized redirect URI: `https://<app>/api/auth/google/callback`
   - (also add `http://localhost:3000/api/auth/google/callback` for local dev)
5. Copy `Client ID` → `GOOGLE_CLIENT_ID`, `Client secret` → `GOOGLE_CLIENT_SECRET`.
6. Set `GOOGLE_REDIRECT_URI` to the deployed callback URL.
7. Scope used: `https://www.googleapis.com/auth/gmail.send`.

> Note: while the consent screen is in "testing", refresh tokens can expire periodically
> (Google policy). For a personal tool that's usually fine; re-consent from `/setup` if
> sending ever fails with an auth error.

## 5. Job source keys

- **Adzuna:** developer.adzuna.com → register app → `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`.
- **Jooble:** jooble.org/api/about → request key → `JOOBLE_API_KEY`.
- **RapidAPI / JSearch:** rapidapi.com → subscribe to **JSearch** (free tier) → copy your
  key → `RAPIDAPI_KEY`. Remember the ~200 req/mo budget.
- **Remotive / RemoteOK:** no key needed.

## 6. App secrets

- `APP_PASSWORD` — any strong string; gates the `/setup` page.
- `CRON_SECRET` — any strong random string; required to trigger the daily scan.
- `APP_BASE_URL` — your deployed URL, e.g. `https://jobpilot.vercel.app`.

---

## 7. Local development

```bash
cp .env.example .env.local        # fill in all values from steps 1–6
npm install
npm run dev                        # http://localhost:3000
```

- Open `http://localhost:3000/setup`, enter `APP_PASSWORD`, upload your resume, set
  preferences, connect Gmail, link Telegram.
- Trigger a scan manually:
  `curl "http://localhost:3000/api/cron/scan?secret=<CRON_SECRET>"`
- Confirm rows appear in Supabase `jobs` / `matches` and a message arrives in Telegram.

---

## 8. Deploy to Vercel

1. Push the project to GitHub and **Import** it in Vercel (or `vercel deploy` via CLI).
2. Add **all** environment variables from [INTEGRATIONS.md](INTEGRATIONS.md#environment-variables)
   in **Project Settings → Environment Variables**.
3. Ensure `vercel.json` has the cron entry (daily). Deploy.
4. Update these to the real deployed URL: `APP_BASE_URL`, `GOOGLE_REDIRECT_URI`,
   and the Google OAuth **Authorized redirect URI**.
5. **Register the Telegram webhook** (step 3.4) using the deployed URL.
6. Do the in-app `/setup` again on production (Gmail token + Telegram chat are
   environment-specific).

---

## 9. First-run verification checklist

- [ ] `/setup` loads behind the password; resume parses into a structured profile.
- [ ] Manual `GET /api/cron/scan?secret=…` populates `jobs` and `matches`.
- [ ] A match arrives in Telegram with working **Approve / Reject** buttons.
- [ ] Approving an **email** job sends from your Gmail (test with your own email first!).
- [ ] Approving a **portal** job delivers the PDF + cover letter as Telegram files + link.
- [ ] The daily cron fires on schedule (check Vercel → Deployments → Functions logs).

---

## 10. Safety reminders

- **Test Gmail sending against your own address first** before letting it email recruiters.
- Keep `daily_send_cap` conservative at first (e.g. 10–15).
- Spot-check tailored resumes/cover letters early to confirm the "never fabricate" rule is
  holding (see [PROMPTS.md](PROMPTS.md)).
