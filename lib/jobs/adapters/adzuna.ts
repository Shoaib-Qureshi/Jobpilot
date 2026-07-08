import type { JobAdapter, NormalizedJob } from "../types";
import { dateOnly, fetchJson, findEmail, plainText } from "../utils";

type AdzunaResponse = { results?: Array<Record<string, unknown>> };

export const adzunaAdapter: JobAdapter = {
  source: "adzuna",
  kind: "job",
  isConfigured: () => Boolean(process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY),
  async fetch(preferences) {
    const appId = process.env.ADZUNA_APP_ID;
    const appKey = process.env.ADZUNA_APP_KEY;
    if (!appId || !appKey) throw new Error("Adzuna credentials are missing");
    const country = process.env.ADZUNA_COUNTRY || "in";
    const titles = preferences.titles.length ? preferences.titles.slice(0, 3) : [""];

    const batches = await Promise.all(titles.map(async (title) => {
      const params = new URLSearchParams({
        app_id: appId,
        app_key: appKey,
        results_per_page: "25",
        sort_by: "date",
        what: title,
      });
      // "Remote" is not a place Adzuna can geocode — sending it returns zero
      // results. Use the first real city, or no location filter at all.
      const city = preferences.locations.find((loc) => !/^remote$/i.test(loc.trim()));
      if (!preferences.remote_only && city) {
        params.set("where", city);
      } else if (preferences.remote_only) {
        params.set("what_and", "remote");
      }
      return fetchJson<AdzunaResponse>(
        `https://api.adzuna.com/v1/api/jobs/${country}/search/1?${params}`,
      );
    }));

    return batches.flatMap((batch) => batch.results ?? []).map((raw): NormalizedJob => {
      const company = raw.company as Record<string, unknown> | undefined;
      const location = raw.location as Record<string, unknown> | undefined;
      const description = plainText(raw.description);
      const salaryMin = raw.salary_min ? Number(raw.salary_min).toLocaleString() : "";
      const salaryMax = raw.salary_max ? Number(raw.salary_max).toLocaleString() : "";
      return {
        source: "adzuna",
        source_job_id: String(raw.id ?? "") || null,
        title: plainText(raw.title) || "Untitled role",
        company: plainText(company?.display_name) || "Unknown company",
        location: plainText(location?.display_name),
        remote: /remote|work from home/i.test(`${raw.title} ${location?.display_name} ${description}`),
        description,
        apply_email: findEmail(description),
        apply_url: String(raw.redirect_url ?? ""),
        salary: [salaryMin, salaryMax].filter(Boolean).join("–") || null,
        posted_date: dateOnly(raw.created),
      };
    }).filter((job) => Boolean(job.apply_url && job.description));
  },
};
