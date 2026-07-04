# Pipeline

The system has two runtime stages plus a one-time setup flow. This document walks each one
step by step, including inputs, outputs, and edge cases.

---

## Stage 0 — Setup (one time, human-driven)

Endpoint: the `/setup` page (password-gated) + `/api/auth/google/callback`.

1. **Resume upload** → store the file in Supabase Storage (`resumes` bucket) → extract text
   (PDF → text) → one LLM call converts text to `resume_json` → save to `profile`.
2. **Preferences form** → save `preferences` (titles, locations, remote, keywords, excludes,
   `match_threshold`, `daily_send_cap`, `sources_enabled`).
3. **Connect Gmail** → redirect to Google OAuth (`gmail.send` scope) → callback stores
   `gmail_refresh_token` + `gmail_email`.
4. **Link Telegram** → user opens the bot and sends `/start`; the webhook captures the
   `chat_id` and saves `telegram_chat_id`. (A one-time linking code ties it to this profile.)

Setup is complete when `profile` has `resume_json`, `preferences`, `gmail_refresh_token`,
and `telegram_chat_id`.

---

## Stage A — Daily scan: FETCH + SCORE

Trigger: **Vercel Cron**, once a day (schedule in `vercel.json`), calling
`GET /api/cron/scan` with the `CRON_SECRET`.

```
for each source in preferences.sources_enabled:
    jobs = source.fetch(preferences)        # normalized to common Job shape
    for job in jobs:
        upsert into `jobs` ON CONFLICT(dedupe_hash) DO NOTHING
new_jobs = jobs inserted this run (cap at N, e.g. 40)

scored = LLM.scoreBatch(resume_json, preferences, new_jobs)   # one call
for (job, {score, reasoning}) in scored:
    if score >= profile.match_threshold:
        apply_kind = job.apply_email ? "email" : "portal"
        m = insert into `matches` (job, score, reasoning, apply_kind, status="pending")
        msg = Telegram.sendMatch(m)          # inline Approve/Reject buttons
        set m.telegram_message_id = msg.id
```

### Step detail

1. **Fetch** — each enabled source adapter queries its API using `preferences` (titles,
   locations, remote), newest-first, and normalizes results to a common shape:
   `{ source, source_job_id, title, company, location, remote, description, apply_email?,
   apply_url, salary?, posted_date? }`.
2. **Dedupe + store** — compute `dedupe_hash` and `INSERT ... ON CONFLICT (dedupe_hash) DO
   NOTHING`. Only genuinely new postings proceed. Cap the number of new jobs processed per
   run (e.g. 40) so scoring stays within the function time budget.
3. **Score (one batched LLM call)** — send `resume_json` + `preferences` + the list of new
   jobs; get back `[{ job_id, score, reasoning }]`. Batching keeps it to a single request.
   See [PROMPTS.md](PROMPTS.md#scoring-prompt).
4. **Create matches + notify** — for scores ≥ `match_threshold`, insert a `matches` row
   (`status=pending`, `apply_kind` from whether `apply_email` exists) and send a Telegram
   message with **Approve / Reject** inline buttons, labelled **✉️ email-apply** or
   **🔗 portal/manual**. Store the returned `message_id` for later editing.

### Edge cases

- **A source API fails** → log and continue with the other sources (don't abort the scan).
- **No new jobs / no matches** → optionally send a short "no new matches today" note, or stay
  silent (configurable).
- **Rate/quota limits (esp. JSearch ~200/mo)** → cap queries per run (e.g. a few preference
  queries); track usage; skip a source gracefully when its budget is exhausted.
- **Re-run / overlap** → safe: `dedupe_hash` prevents duplicates, so scoring only ever sees
  new jobs.

### Telegram message shape (per match)

```
✉️  Match 87/100 — Backend Engineer @ Acme
📍 Remote · via adzuna
Why: Strong TypeScript + Postgres overlap; 4 yrs vs 3+ required.
🔗 <apply link>
        [ ✅ Approve ]   [ ❌ Reject ]
```

---

## Stage B — Approval: TAILOR + DELIVER

Trigger: user taps a button → **Telegram** calls `POST /api/telegram/webhook` with a
`callback_query`. Verified with a secret token in the webhook URL/header.

```
match = lookup by callback payload (match_id)
verify chat_id == profile.telegram_chat_id

if action == "reject":
    match.status = "rejected"
    editMessage("❌ Skipped")
    return

# action == "approve"
match.status = "approved"
tailored = LLM.tailorResume(resume_json, job.description)     # truthful edits only
cover    = LLM.writeCoverLetter(profile, tailored, job)
pdf      = renderResumePDF(tailored, profile.contact_details)
store pdf → Supabase Storage `tailored/<match_id>.pdf`
match.tailored_resume_url = <path>; match.cover_letter_text = cover

if match.apply_kind == "email":
    if applicationsSentToday() >= profile.daily_send_cap:
        editMessage("⏳ Daily send cap reached — will not auto-send")
        match.status = "approved"   # left for retry next day / manual
        return
    gmailSend(to=job.apply_email, subject, body=cover, attachment=pdf)
    insert into `applications`
    match.status = "applied_email"
    editMessage("✅ Sent to <email>")
else:  # portal
    Telegram.sendDocument(pdf); Telegram.sendMessage(cover + apply_url)
    match.status = "applied_manual"
    editMessage("📎 Ready to upload — files sent below")
```

### Step detail

1. **Verify** the callback (secret token + `chat_id` match) and load the `matches` row.
2. **Reject path** → set `rejected`, edit the original message to "❌ Skipped". Done.
3. **Approve path:**
   a. **Tailor résumé** — LLM rewrites/reorders `resume_json` to emphasize relevance to
      `job.description`. **Never fabricates** (see [PROMPTS.md](PROMPTS.md#tailoring-prompt)).
   b. **Cover letter** — LLM writes a concise, job-specific cover letter using your real
      background + `contact_details`.
   c. **Render PDF** — `@react-pdf/renderer` template populated from tailored `resume_json`;
      store in the `tailored` bucket.
   d. **Deliver by `apply_kind`:**
      - **email** → check `daily_send_cap`; if under, send via Gmail API (cover letter as
        body, PDF attached), log to `applications`, set `applied_email`, edit message "Sent ✅".
      - **portal** → send the PDF + cover letter to Telegram as documents plus the apply
        link, set `applied_manual`, edit message "📎 Ready to upload".

### Edge cases

- **Any step throws** → set `status=error`, store the reason in `matches.error`, and edit
  the Telegram message to show a short failure note (so it never fails silently).
- **Double-tap / already processed** → if `status` is already terminal, ignore the callback
  (answer it with a toast like "already handled").
- **Gmail token expired/revoked** → report in Telegram with a prompt to re-connect Gmail in
  `/setup`.
- **Cap reached** → don't send; leave the match approved and inform the user.

---

## Idempotency & safety summary

| Concern | Mechanism |
|---|---|
| Duplicate jobs across daily runs | `jobs.dedupe_hash` UNIQUE + `ON CONFLICT DO NOTHING` |
| Duplicate sends on double-tap | terminal-status check in webhook |
| Overlong scan | per-run new-job cap + single batched scoring call |
| Unauthorized triggers | `CRON_SECRET` on cron, secret token on webhook, `chat_id` check |
| Email reputation | `daily_send_cap` + human Approve tap |
| Silent failures | `status=error` + reason surfaced in Telegram |
