import type { JobAdapter, NormalizedJob } from "../types";
import { dateOnly, fetchJson, findEmail, plainText } from "../utils";

// /search-v2 wraps results as { data: { jobs: [...], cursor } }.
type JSearchResponse = { data?: { jobs?: Array<Record<string, unknown>> } };

export const jsearchAdapter: JobAdapter = {
  source: "jsearch",
  kind: "job",
  isConfigured: () => Boolean(process.env.RAPIDAPI_KEY),
  async fetch(preferences) {
    const key = process.env.RAPIDAPI_KEY;
    if (!key) throw new Error("RapidAPI key is missing");
    const titles = preferences.titles.length ? preferences.titles.slice(0, 3) : [""];
    const batches = await Promise.all(titles.map((title) => {
      const place = preferences.remote_only ? "remote" : preferences.locations[0] ?? "remote";
      const params = new URLSearchParams({
        query: `${title} in ${place}`,
        date_posted: "week",
      });
      return fetchJson<JSearchResponse>(`https://jsearch.p.rapidapi.com/search-v2?${params}`, {
        headers: {
          "X-RapidAPI-Key": key,
          "X-RapidAPI-Host": "jsearch.p.rapidapi.com",
        },
      });
    }));

    return batches.flatMap((batch) => batch.data?.jobs ?? []).map((raw): NormalizedJob => {
      const description = plainText(raw.job_description);
      const location = [
        raw.job_city,
        raw.job_state,
        raw.job_country,
      ].filter(Boolean).join(", ") || (raw.job_is_remote ? "Remote" : "");
      const directEmail = String(raw.employer_email ?? "");
      return {
        source: "jsearch",
        source_job_id: String(raw.job_id ?? "") || null,
        title: plainText(raw.job_title) || "Untitled role",
        company: plainText(raw.employer_name) || "Unknown company",
        location,
        remote: Boolean(raw.job_is_remote),
        description,
        apply_email: directEmail.includes("@") ? directEmail : findEmail(description),
        apply_url: String(raw.job_apply_link ?? raw.job_google_link ?? ""),
        employer_website: String(raw.employer_website ?? "") || null,
        salary: raw.job_min_salary || raw.job_max_salary
          ? `${raw.job_min_salary ?? "?"}–${raw.job_max_salary ?? "?"} ${raw.job_salary_currency ?? ""}`.trim()
          : null,
        posted_date: dateOnly(raw.job_posted_at_datetime_utc),
      };
    }).filter((job) => Boolean(job.apply_url && job.description));
  },
};
