import type { JobAdapter, NormalizedJob } from "../types";
import { dateOnly, fetchJson, findEmail, plainText } from "../utils";

type JoobleResponse = { jobs?: Array<Record<string, unknown>> };

export const joobleAdapter: JobAdapter = {
  source: "jooble",
  kind: "job",
  isConfigured: () => Boolean(process.env.JOOBLE_API_KEY),
  async fetch(preferences) {
    const key = process.env.JOOBLE_API_KEY;
    if (!key) throw new Error("Jooble API key is missing");
    const titles = preferences.titles.length ? preferences.titles.slice(0, 3) : [""];
    const batches = await Promise.all(titles.map((title) =>
      fetchJson<JoobleResponse>(`https://jooble.org/api/${key}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          keywords: `${title}${preferences.remote_only ? " remote" : ""}`.trim(),
          location: preferences.remote_only ? "" : preferences.locations[0] ?? "",
          page: 1,
        }),
      }),
    ));

    return batches.flatMap((batch) => batch.jobs ?? []).map((raw): NormalizedJob => {
      const description = plainText(raw.snippet);
      const location = plainText(raw.location);
      return {
        source: "jooble",
        source_job_id: String(raw.id ?? "") || null,
        title: plainText(raw.title) || "Untitled role",
        company: plainText(raw.company) || "Unknown company",
        location,
        remote: /remote|work from home/i.test(`${raw.title} ${location} ${description}`),
        description,
        apply_email: findEmail(description),
        apply_url: String(raw.link ?? ""),
        salary: plainText(raw.salary) || null,
        posted_date: dateOnly(raw.updated),
      };
    }).filter((job) => Boolean(job.apply_url && job.description));
  },
};
