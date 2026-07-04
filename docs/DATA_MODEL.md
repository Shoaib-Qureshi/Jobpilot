# Data Model

All persistent state lives in **Supabase (Postgres)**. Generated files (uploaded resume,
tailored resume PDFs) live in **Supabase Storage**. This document defines the tables,
columns, statuses, and the de-duplication strategy.

> This is a single-user app, so tables are not multi-tenant. `profile` holds exactly one row.

---

## Tables overview

| Table | Rows | Purpose |
|---|---|---|
| `profile` | exactly 1 | Your resume, preferences, and connected-account tokens. |
| `jobs` | many | Raw job postings fetched from sources (de-duplicated). |
| `matches` | many | Jobs that scored high enough, plus their approval/apply state. |
| `applications` | many | Log of applications actually sent by email. |

Relationships:
```
profile (1)          jobs (1) ───< matches (1) ───< applications
                       │                 │
                    a posting        a scored posting + its lifecycle
```

---

## `profile`

One row holding everything personal + connected accounts.

| Column | Type | Notes |
|---|---|---|
| `id` | int (PK) | Always `1` (single-user). |
| `resume_text` | text | Plain text extracted from the uploaded resume PDF. |
| `resume_json` | jsonb | Structured resume (see shape below) — the source of truth for scoring & tailoring. |
| `resume_file_url` | text | Supabase Storage path to the original uploaded resume. |
| `preferences` | jsonb | Search + match preferences (see shape below). |
| `sender_name` | text | Your name, used in emails/cover letters. |
| `contact_details` | jsonb | Email, phone, location, links used in generated documents. |
| `gmail_email` | text | The connected Gmail address (the "from"). |
| `gmail_refresh_token` | text | OAuth refresh token for Gmail send. **Sensitive.** |
| `telegram_chat_id` | text | Where the bot sends matches / receives approvals. |
| `match_threshold` | int | Minimum score (0–100) to notify. Default e.g. 70. |
| `daily_send_cap` | int | Max auto-emails per day (reputation guard). Default e.g. 15. |
| `created_at` / `updated_at` | timestamptz | |

**`resume_json` shape (structured resume):**
```json
{
  "summary": "…",
  "skills": ["…"],
  "experience": [
    { "company": "…", "title": "…", "start": "2021-01", "end": "2023-06",
      "location": "…", "bullets": ["…", "…"] }
  ],
  "education": [ { "school": "…", "degree": "…", "year": "2020" } ],
  "certifications": ["…"],
  "links": { "linkedin": "…", "github": "…", "portfolio": "…" }
}
```

**`preferences` shape:**
```json
{
  "titles": ["Backend Engineer", "Node.js Developer"],
  "locations": ["Remote", "Bengaluru"],
  "remote_only": true,
  "min_salary": null,
  "keywords_must": ["typescript"],
  "keywords_nice": ["aws", "postgres"],
  "exclude": ["senior manager", "unpaid"],
  "sources_enabled": ["adzuna", "jsearch", "remotive"]
}
```

---

## `jobs`

Every fetched posting, normalized across sources. De-duplicated by `dedupe_hash`.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid (PK) | |
| `source` | text | `adzuna` \| `jooble` \| `remotive` \| `remoteok` \| `jsearch`. |
| `source_job_id` | text | The source's own id when available. |
| `title` | text | |
| `company` | text | |
| `location` | text | |
| `remote` | bool | Best-effort flag from the source. |
| `description` | text | Full JD text (used for scoring & tailoring). |
| `apply_email` | text (nullable) | Contact email if the source exposes one → enables auto-send. |
| `apply_url` | text | Link to the posting / application page. |
| `salary` | text (nullable) | Raw salary string if provided. |
| `posted_date` | date (nullable) | When the job was posted, if known. |
| `dedupe_hash` | text (UNIQUE) | See below. |
| `created_at` | timestamptz | When we first fetched it. |

**`dedupe_hash`** = a stable hash of `lower(source + '|' + company + '|' + title + '|' + location)`.
A `UNIQUE` constraint on this column makes daily upserts idempotent — re-seeing a posting is
a no-op (`ON CONFLICT DO NOTHING`).

---

## `matches`

A job that scored ≥ `match_threshold`, plus its full lifecycle state. This is the heart of
the workflow.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid (PK) | |
| `job_id` | uuid (FK → jobs) | |
| `score` | int | 0–100 from the LLM scoring pass. |
| `reasoning` | text | Short LLM explanation of the score (shown in Telegram). |
| `apply_kind` | text | `email` (job has `apply_email`) or `portal` (link only). |
| `status` | text | Lifecycle — see state machine below. |
| `telegram_message_id` | text | The Telegram message we can edit to reflect status. |
| `tailored_resume_url` | text (nullable) | Supabase Storage path to the generated PDF. |
| `cover_letter_text` | text (nullable) | Generated cover letter. |
| `error` | text (nullable) | Failure reason if `status = error`. |
| `created_at` / `updated_at` | timestamptz | |

**`status` state machine:**
```
              (Stage A creates)
                   pending
                 /    |     \
      Approve tap  Reject tap  (Stage B fails)
             |         |            \
          approved  rejected       error
             |
     ┌───────┴────────┐
 apply_kind=email  apply_kind=portal
     |                    |
 applied_email      applied_manual
```

| Status | Meaning |
|---|---|
| `pending` | Scored & sent to Telegram; awaiting your tap. |
| `approved` | You tapped Approve; tailoring/delivery in progress. |
| `rejected` | You tapped Reject; no further action. |
| `applied_email` | Application emailed via Gmail (see `applications`). |
| `applied_manual` | Portal job: PDF + cover letter delivered to Telegram for manual upload. |
| `error` | Something failed in Stage B; reason in `error`. |

---

## `applications`

Audit log of applications that were actually **emailed** (portal/manual deliveries stay on
the `matches` row as `applied_manual`).

| Column | Type | Notes |
|---|---|---|
| `id` | uuid (PK) | |
| `match_id` | uuid (FK → matches) | |
| `to` | text | Recipient email (`jobs.apply_email`). |
| `subject` | text | |
| `body` | text | Sent cover-letter body. |
| `gmail_msg_id` | text | Gmail's message id for traceability. |
| `sent_at` | timestamptz | |

Use `count(*) where sent_at::date = today` to enforce `daily_send_cap`.

---

## Storage buckets (Supabase Storage)

| Bucket | Contents |
|---|---|
| `resumes` | The original uploaded resume PDF. |
| `tailored` | Per-match generated resume PDFs (`tailored/<match_id>.pdf`). |

Both are **private**; the app reads them via the service key. Files are delivered to the
user through Telegram (as documents) or attached to Gmail — never exposed via public URLs.

---

## Notes

- **Secrets in `profile`:** `gmail_refresh_token` is sensitive. Rely on Supabase's network
  restrictions + the service key (never expose the service key to the browser). Optionally
  encrypt this column at the app layer later.
- **Retention:** `jobs` can grow; a periodic cleanup (e.g. delete jobs older than 60 days
  with no `matches`) keeps the free-tier database small. Defined as a later polish task.
