# Integrations & Environment Variables

Every external service JobPilot talks to, what it's used for, its free-tier limits, and the
environment variables it needs. Step-by-step signup instructions are in [SETUP.md](SETUP.md).

---

## Services at a glance

| Service | Used for | Auth | Free tier |
|---|---|---|---|
| **Vercel** | Hosting, serverless functions, Cron | Account | Hobby: functions + daily cron |
| **Supabase** | Postgres DB + file Storage | Project keys | 500MB DB, 1GB storage |
| **OpenRouter** | LLM (scoring, tailoring, cover letters) | API key | Pay-as-you-go (cheap models) |
| **Telegram Bot API** | Notifications + Approve/Reject + file delivery | Bot token | Free, unlimited |
| **Google (Gmail API)** | Send applications from your Gmail | OAuth2 | Free |
| **Adzuna** | Job listings | app_id + key | Free tier |
| **Jooble** | Job listings | API key | Free tier |
| **Remotive** | Remote job listings | none | Free public API |
| **RemoteOK** | Remote job listings | none | Free public API |
| **JSearch (RapidAPI)** | LinkedIn/Indeed/Glassdoor/ZipRecruiter via Google-for-Jobs | RapidAPI key | ~200 req/mo free |

---

## Per-service details

### Vercel
- Hosts the Next.js app, the `/api/*` serverless functions, and runs the daily Cron.
- **Cron** is configured in `vercel.json` (see below). Hobby plan runs cron on a daily
  cadence, which is exactly what we need.
- **Function duration** is limited; Stage A is designed to finish fast (see PIPELINE.md).

### Supabase
- **Postgres** for all tables ([DATA_MODEL.md](DATA_MODEL.md)).
- **Storage** buckets `resumes` (uploaded) and `tailored` (generated PDFs), both private.
- App uses the **service role key** on the server only. Never expose it to the browser.

### OpenRouter
- Single LLM gateway for all three tasks. Model is configurable via `OPENROUTER_MODEL` so
  you can trade cost vs quality without code changes.
- Requests should set an app referer/title header per OpenRouter's guidance.

### Telegram Bot API
- Create the bot via **@BotFather** → get `TELEGRAM_BOT_TOKEN`.
- We use **webhooks** (Telegram calls our endpoint) — no polling, ideal for serverless.
- The webhook is secured with `TELEGRAM_WEBHOOK_SECRET` (sent by Telegram as a header and/or
  embedded in the URL path).
- Capabilities used: `sendMessage` (inline keyboard), `editMessageText`, `answerCallbackQuery`,
  `sendDocument` (deliver PDFs for portal jobs).

### Google / Gmail API
- OAuth2 **Web application** client with scope `https://www.googleapis.com/auth/gmail.send`.
- During setup the user consents once; we store the **refresh token** and mint access tokens
  as needed to send mail as the user.
- Redirect URI must match the deployed callback: `https://<app>/api/auth/google/callback`.

### Job sources
- **Adzuna** — register an app → `app_id` + `app_key`. Structured jobs, many countries.
- **Jooble** — request a free API key → POST queries.
- **Remotive** / **RemoteOK** — public JSON, no key. Remote-focused.
- **JSearch (RapidAPI)** — subscribe (free tier) → `X-RapidAPI-Key`. Surfaces Google-for-Jobs
  results (LinkedIn/Indeed/Glassdoor/ZipRecruiter). These generally provide an `apply_url`,
  not an email → treated as `portal` jobs. **Mind the ~200 req/mo budget.**

---

## Environment variables

Put these in Vercel Project Settings → Environment Variables (and a local `.env.local` for
development). None of these should be committed to git.

```bash
# --- App / security ---
APP_PASSWORD=                 # gate for the /setup page
CRON_SECRET=                  # required query/header to trigger /api/cron/scan
APP_BASE_URL=                 # e.g. https://jobpilot.vercel.app

# --- Supabase ---
SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=    # server-only, never exposed to browser

# --- OpenRouter (LLM) ---
OPENROUTER_API_KEY=
OPENROUTER_MODEL=             # e.g. a cost-effective strong model id

# --- Telegram ---
TELEGRAM_BOT_TOKEN=
TELEGRAM_WEBHOOK_SECRET=      # verifies incoming webhook calls

# --- Google / Gmail ---
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=          # https://<app>/api/auth/google/callback

# --- Job sources ---
ADZUNA_APP_ID=
ADZUNA_APP_KEY=
JOOBLE_API_KEY=
RAPIDAPI_KEY=                 # for JSearch
# Remotive & RemoteOK need no key
```

> **Which are secret:** everything except `APP_BASE_URL`, `OPENROUTER_MODEL`,
> `GOOGLE_REDIRECT_URI`, and `SUPABASE_URL` should be treated as secrets. In particular
> `SUPABASE_SERVICE_ROLE_KEY`, `GMAIL`/`GOOGLE` secrets, and `OPENROUTER_API_KEY` must never
> reach client-side code.

---

## `vercel.json` (cron) — shape

```json
{
  "crons": [
    { "path": "/api/cron/scan", "schedule": "0 8 * * *" }
  ]
}
```
The daily 08:00 UTC schedule is a starting point; adjust to your timezone. The cron request
must still carry `CRON_SECRET` (configured as a header/secret) so the endpoint can't be
triggered by anyone else.

---

## Data flow of secrets

```
Browser (setup page)  ──password──►  Next.js server (Vercel)
                                         │  uses SERVICE_ROLE_KEY
                                         ▼
                                     Supabase (stores gmail_refresh_token, tokens)
Server ──OPENROUTER_API_KEY──► OpenRouter
Server ──BOT_TOKEN──────────► Telegram
Server ──refresh_token──────► Google (mint access token) ──► Gmail send
```
All third-party secrets live only on the server side / in Vercel env — never shipped to the
browser bundle.
