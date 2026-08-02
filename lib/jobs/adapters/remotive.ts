import type { JobAdapter, NormalizedJob } from "../types";
import { dateOnly, fetchJson, findEmail, plainText } from "../utils";

type RemotiveResponse = {
  jobs?: Array<Record<string, unknown>>;
};

export const remotiveAdapter: JobAdapter = {
  source: "remotive",
  kind: "job",
  isConfigured: () => true,
  async fetch(preferences) {
    const queries = preferences.titles.length ? preferences.titles.slice(0, 3) : [""];
    const batches = await Promise.all(queries.map(async (query) => {
      const params = new URLSearchParams({ limit: "30" });
      if (query) params.set("search", query);
      const payload = await fetchJson<RemotiveResponse>(
        `https://remotive.com/api/remote-jobs?${params}`,
      );
      return payload.jobs ?? [];
    }));

    return batches.flat().map((raw): NormalizedJob => {
      const description = plainText(raw.description);
      return {
        source: "remotive",
        source_job_id: String(raw.id ?? "") || null,
        title: plainText(raw.title) || "Untitled role",
        company: plainText(raw.company_name) || "Unknown company",
        location: plainText(raw.candidate_required_location) || "Remote",
        remote: true,
        description,
        apply_email: findEmail(description),
        apply_url: String(raw.url ?? ""),
        salary: plainText(raw.salary) || null,
        posted_date: dateOnly(raw.publication_date),
        kind: /contract|freelance/i.test(String(raw.job_type ?? "")) ? "gig" : undefined,
      };
    }).filter((job) => Boolean(job.apply_url && job.description));
  },
};
