import type { JobAdapter, NormalizedJob } from "../types";
import { dateOnly, fetchJson, findEmail, plainText } from "../utils";

export const remoteOkAdapter: JobAdapter = {
  source: "remoteok",
  kind: "job",
  isConfigured: () => true,
  async fetch(preferences) {
    const payload = await fetchJson<Array<Record<string, unknown>>>(
      "https://remoteok.com/api",
    );
    const terms = [
      ...preferences.titles,
      ...preferences.keywords_must,
      ...preferences.keywords_nice,
    ].map((term) => term.toLowerCase());

    return payload
      .filter((raw) => raw.id && raw.position)
      .map((raw): NormalizedJob => {
        const description = plainText(raw.description);
        const tags = Array.isArray(raw.tags) ? raw.tags.join(" ") : "";
        const location = plainText(raw.location) || "Remote";
        return {
          source: "remoteok",
          source_job_id: String(raw.id),
          title: plainText(raw.position),
          company: plainText(raw.company) || "Unknown company",
          location,
          remote: true,
          description,
          apply_email: findEmail(description),
          apply_url: String(raw.apply_url ?? raw.url ?? ""),
          salary: [raw.salary_min, raw.salary_max].filter(Boolean).join("–") || null,
          posted_date: dateOnly(raw.date ?? raw.epoch),
          kind: /contract|freelance/i.test(`${raw.position} ${tags}`) ? "gig" : undefined,
          _search: `${raw.position} ${description} ${tags}`.toLowerCase(),
        } as NormalizedJob & { _search: string };
      })
      .filter((job) => {
        const searchable = (job as NormalizedJob & { _search: string })._search;
        delete (job as NormalizedJob & { _search?: string })._search;
        return job.apply_url && job.description && (!terms.length || terms.some((term) => searchable.includes(term)));
      });
  },
};
