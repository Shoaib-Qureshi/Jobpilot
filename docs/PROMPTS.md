# LLM Prompts

JobPilot makes four LLM calls (all via OpenRouter). This document specifies each prompt's
purpose, inputs, output schema, and rules. These are **drafts to implement and tune** —
treat the JSON schemas as contracts the code depends on.

Global rules for all prompts:
- **Return only valid JSON** matching the given schema (no markdown, no prose around it).
- **Never fabricate.** Use only facts present in the provided resume/profile.
- Keep language professional, concise, and free of clichés.

---

## 1. Resume extraction (setup time)

**Purpose:** convert uploaded resume text → structured `resume_json`.

**Input:** raw `resume_text`.

**Output schema:** the `resume_json` shape from [DATA_MODEL.md](DATA_MODEL.md#profile)
(`summary`, `skills`, `experience[]`, `education[]`, `certifications[]`, `links`).

**Prompt (sketch):**
```
System: You convert a resume into structured JSON. Extract only what is present.
Do not invent employers, dates, titles, or skills. If a field is missing, omit it or use
null. Return ONLY JSON matching this schema: { ...resume_json... }.

User: <resume_text>
```

---

## 2. Scoring (Stage A — batched, the hot path)

**Purpose:** score many jobs against the resume + preferences in **one** call.

**Input:** `resume_json`, `preferences`, and an array of jobs
`[{ job_id, title, company, location, description }]` (descriptions may be truncated to
control token cost).

**Output schema:**
```json
{
  "results": [
    { "job_id": "…", "score": 0, "reasoning": "one concise sentence" }
  ]
}
```

**Scoring rubric (in the system prompt):**
- 0–100 where 100 = ideal fit.
- Weigh: skills/tech overlap, seniority match, title relevance, location/remote fit,
  must-have keywords (`preferences.keywords_must`), and exclusions (`preferences.exclude`
  should push score down hard).
- `reasoning` = one sentence explaining the main driver of the score (shown in Telegram).

**Prompt (sketch):**
```
System: You are a strict job-fit scorer. Given a candidate profile and a list of jobs,
score each 0–100 for how well it fits, and give a one-sentence reason. Penalize missing
must-have skills and any excluded terms. Return ONLY JSON: { "results": [ {job_id, score,
reasoning} ] } with one entry per input job.

User: PROFILE: <resume_json>
      PREFERENCES: <preferences>
      JOBS: <array of {job_id,title,company,location,description}>
```

**Cost/latency notes:** truncate each `description` (e.g. first ~1500 chars), cap job count
per batch (e.g. 40), and prefer a cheaper model for scoring than for tailoring if desired.

---

## 3. Résumé tailoring (Stage B — per approved job)

**Purpose:** produce a job-specific `resume_json` that emphasizes relevant real experience.

**Input:** base `resume_json` + the target `job.description`.

**Output schema:** same `resume_json` shape (so the PDF renderer is unchanged).

**Hard rules (the important part):**
- **Only reorder, rephrase, and emphasize existing content.** You may reword bullets to use
  the job's terminology *where truthful*, reorder skills/experience by relevance, and tighten
  the summary toward the role.
- **Never add** employers, titles, dates, degrees, certifications, or skills the candidate
  does not already have. **No invented metrics.**
- Keep the same jobs and dates; don't inflate seniority.

**Prompt (sketch):**
```
System: You tailor a resume to a specific job WITHOUT fabricating anything. You may reorder
and rephrase existing bullets/skills to highlight relevance and mirror the job's wording
only where it is already true. You must NOT invent employers, roles, dates, skills, tools,
degrees, or numbers. Return ONLY JSON matching the resume schema.

User: BASE_RESUME: <resume_json>
      JOB_DESCRIPTION: <job.description>
```

**Verification tip:** after tailoring, the app can diff skill/employer lists against the base
resume and reject (status=error) if new employers/degrees appear — a cheap guard against
fabrication. (Optional hardening task.)

---

## 4. Cover letter (Stage B — per approved job)

**Purpose:** a short, specific cover letter for the job.

**Input:** `profile` (`sender_name`, `contact_details`), tailored `resume_json`, and
`{ job.title, job.company, job.description }`.

**Output schema:**
```json
{ "subject": "…", "body": "…" }
```
`subject` is used as the email subject (email jobs); `body` is the letter (email body or the
Telegram message for portal jobs).

**Rules:**
- 150–220 words, 3 short paragraphs: hook + why-fit (referencing 2–3 real, relevant points
  from the resume that match the JD) + close with availability/contact.
- Address the company/role by name; no generic "To whom it may concern" if a company is known.
- **No fabricated achievements**; only reference real resume content.
- Professional, warm, not sycophantic. No emojis.

**Prompt (sketch):**
```
System: Write a concise, specific cover letter (150–220 words, 3 short paragraphs). Use only
real facts from the provided resume. Reference concrete, relevant experience that matches the
job. No fabrication, no clichés, no emojis. Return ONLY JSON: { "subject", "body" }.

User: CANDIDATE: <sender_name + contact_details>
      RESUME: <tailored resume_json>
      JOB: <title, company, description>
```

---

## Model configuration

- All calls go through OpenRouter using `OPENROUTER_MODEL`.
- You may use different models per task later (e.g. cheaper for scoring, stronger for
  tailoring/cover letters). Start with one model for simplicity.
- Always request JSON output and **validate/parse defensively** — if parsing fails, retry
  once with a "return valid JSON only" reminder, then mark the item `error`.
