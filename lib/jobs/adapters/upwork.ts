import type { JobAdapter, NormalizedJob } from "../types";
import { plainText } from "../utils";

type UpworkGraphQLResponse = {
  data?: {
    marketplaceJobPostingsSearch?: {
      edges?: Array<{ node?: Record<string, unknown> }>;
    };
  };
};

// Dormant until UPWORK_ACCESS_TOKEN is set. Upwork's API is read-only for the
// marketplace (no proposal submission), so gigs are always portal-apply.
// Requires a valid OAuth2 access token from an approved Upwork developer app.
export const upworkAdapter: JobAdapter = {
  source: "upwork",
  kind: "gig",
  isConfigured: () => Boolean(process.env.UPWORK_ACCESS_TOKEN),
  async fetch(preferences) {
    const token = process.env.UPWORK_ACCESS_TOKEN;
    if (!token) throw new Error("Upwork access token is missing");
    const term = (preferences.titles[0] ?? "developer").trim();
    const query = `query { marketplaceJobPostingsSearch(marketPlaceJobFilter: { searchExpression_eq: ${JSON.stringify(term)} }, sortAttributes: [{ field: RECENCY }]) { edges { node { id title description ciphertext } } } }`;

    const response = await fetch("https://api.upwork.com/graphql", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Upwork GraphQL HTTP ${response.status}`);
    const payload = await response.json() as UpworkGraphQLResponse;

    return (payload.data?.marketplaceJobPostingsSearch?.edges ?? [])
      .map((edge) => edge.node ?? {})
      .map((raw): NormalizedJob => {
        const cipher = String(raw.ciphertext ?? raw.id ?? "");
        return {
          source: "upwork",
          kind: "gig",
          source_job_id: String(raw.id ?? "") || null,
          title: plainText(raw.title) || "Upwork project",
          company: "Upwork client",
          location: "Remote",
          remote: true,
          description: plainText(raw.description),
          apply_email: null,
          apply_url: cipher ? `https://www.upwork.com/jobs/${cipher}` : "https://www.upwork.com/",
          salary: null,
          posted_date: null,
        };
      })
      .filter((job) => Boolean(job.description));
  },
};
