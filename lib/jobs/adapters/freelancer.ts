import type { JobAdapter, NormalizedJob } from "../types";
import { dateOnly, fetchJson, plainText } from "../utils";

type FreelancerProject = Record<string, unknown> & {
  budget?: { minimum?: number; maximum?: number };
  currency?: { code?: string };
};
type FreelancerResponse = {
  status?: string;
  result?: { projects?: FreelancerProject[] };
};

function budgetString(project: FreelancerProject): string | null {
  const min = project.budget?.minimum;
  const max = project.budget?.maximum;
  const code = project.currency?.code ?? "";
  if (!min && !max) return null;
  const range = [min, max].filter(Boolean).join("–");
  return `${range} ${code}`.trim();
}

// Freelancer.com active projects. Bidding is on-platform (portal), so
// apply_email stays null. `titles` carries the freelance skills.
export const freelancerAdapter: JobAdapter = {
  source: "freelancer",
  kind: "gig",
  isConfigured: () => Boolean(process.env.FREELANCER_OAUTH_TOKEN),
  async fetch(preferences) {
    const token = process.env.FREELANCER_OAUTH_TOKEN;
    if (!token) throw new Error("Freelancer OAuth token is missing");
    const skills = preferences.titles.length ? preferences.titles.slice(0, 3) : [""];

    const batches = await Promise.all(skills.map((skill) => {
      const params = new URLSearchParams({
        limit: "20",
        full_description: "true",
        project_statuses: "active",
        sort_field: "time_updated",
      });
      if (skill) params.set("query", skill);
      return fetchJson<FreelancerResponse>(
        `https://www.freelancer.com/api/projects/0.1/projects/active/?${params}`,
        { headers: { "freelancer-oauth-v1": token } },
      );
    }));

    return batches.flatMap((batch) => batch.result?.projects ?? []).map((raw): NormalizedJob => {
      const seoUrl = String(raw.seo_url ?? "");
      const description = plainText(raw.preview_description ?? raw.description);
      const type = String(raw.type ?? ""); // "fixed" | "hourly"
      return {
        source: "freelancer",
        kind: "gig",
        source_job_id: String(raw.id ?? "") || null,
        title: plainText(raw.title) || "Freelance project",
        company: "Freelancer.com client",
        location: "Remote",
        remote: true,
        description: type ? `[${type}] ${description}` : description,
        apply_email: null,
        apply_url: seoUrl ? `https://www.freelancer.com/projects/${seoUrl}` : "",
        salary: budgetString(raw),
        posted_date: raw.time_submitted ? dateOnly(new Date(Number(raw.time_submitted) * 1000)) : null,
      };
    }).filter((job) => Boolean(job.apply_url && job.description));
  },
};
