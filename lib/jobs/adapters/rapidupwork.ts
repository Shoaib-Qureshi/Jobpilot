import type { JobAdapter, NormalizedJob } from "../types";
import { dateOnly, fetchJson, plainText } from "../utils";

type RapidUpworkResponse = {
  jobs?: Array<Record<string, unknown>>;
  data?: Array<Record<string, unknown>>;
  results?: Array<Record<string, unknown>>;
};

// Dormant until RAPIDAPI_UPWORK_HOST is set (RAPIDAPI_KEY is shared with JSearch).
// Unofficial Upwork aggregators on RapidAPI vary in shape, so this reads the
// common list keys defensively. Portal-apply only.
export const rapidUpworkAdapter: JobAdapter = {
  source: "rapidupwork",
  kind: "gig",
  isConfigured: () => Boolean(process.env.RAPIDAPI_KEY && process.env.RAPIDAPI_UPWORK_HOST),
  async fetch(preferences) {
    const key = process.env.RAPIDAPI_KEY;
    const host = process.env.RAPIDAPI_UPWORK_HOST;
    if (!key || !host) throw new Error("RapidAPI Upwork host/key is missing");
    const term = (preferences.titles[0] ?? "developer").trim();
    const params = new URLSearchParams({ query: term, page: "1" });

    const payload = await fetchJson<RapidUpworkResponse>(
      `https://${host}/search?${params}`,
      { headers: { "X-RapidAPI-Key": key, "X-RapidAPI-Host": host } },
    );
    const rows = payload.jobs ?? payload.data ?? payload.results ?? [];

    return rows.map((raw): NormalizedJob => {
      const url = String(raw.url ?? raw.link ?? raw.job_url ?? "");
      return {
        source: "rapidupwork",
        kind: "gig",
        source_job_id: String(raw.id ?? raw.job_id ?? "") || null,
        title: plainText(raw.title ?? raw.job_title) || "Upwork project",
        company: "Upwork client",
        location: "Remote",
        remote: true,
        description: plainText(raw.description ?? raw.snippet ?? raw.job_description),
        apply_email: null,
        apply_url: url || "https://www.upwork.com/",
        salary: plainText(raw.budget ?? raw.salary) || null,
        posted_date: dateOnly(raw.date ?? raw.posted_at ?? raw.created),
      };
    }).filter((job) => Boolean(job.apply_url && job.description));
  },
};
