import type { JobAdapter, NormalizedJob } from "../types";
import { dateOnly, findEmail, plainText } from "../utils";

type RedditListing = {
  data?: {
    children?: Array<{ data?: Record<string, unknown> }>;
  };
};

function userAgent(): string {
  return process.env.REDDIT_USER_AGENT || "JobPilot/1.0 (personal freelance search)";
}

// Reddit blocks anonymous JSON from datacenter IPs (403), so we authenticate
// with a free "script" app via client-credentials (app-only read access).
async function redditToken(): Promise<string> {
  const id = process.env.REDDIT_CLIENT_ID;
  const secret = process.env.REDDIT_CLIENT_SECRET;
  if (!id || !secret) throw new Error("Reddit app credentials are missing");
  const basic = Buffer.from(`${id}:${secret}`).toString("base64");
  const response = await fetch("https://www.reddit.com/api/v1/access_token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": userAgent(),
    },
    body: "grant_type=client_credentials",
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await response.json() as { access_token?: string; error?: string };
  if (!response.ok || !payload.access_token) {
    throw new Error(`Reddit auth failed: ${payload.error ?? response.status}`);
  }
  return payload.access_token;
}

// r/forhire tags client posts "[Hiring]". `titles` carries the freelance skills.
export const redditAdapter: JobAdapter = {
  source: "reddit",
  kind: "gig",
  isConfigured: () => Boolean(process.env.REDDIT_CLIENT_ID && process.env.REDDIT_CLIENT_SECRET),
  async fetch(preferences) {
    const token = await redditToken();
    const skills = preferences.titles.length ? preferences.titles.slice(0, 3) : ["developer"];
    const query = skills.map((skill) => `"${skill}"`).join(" OR ");
    const params = new URLSearchParams({
      q: `${query} self:yes`,
      restrict_sr: "1",
      sort: "new",
      t: "week",
      limit: "40",
    });

    const response = await fetch(
      `https://oauth.reddit.com/r/forhire/search?${params}`,
      {
        headers: { Authorization: `Bearer ${token}`, "User-Agent": userAgent() },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!response.ok) throw new Error(`Reddit search HTTP ${response.status}`);
    const payload = await response.json() as RedditListing;

    return (payload.data?.children ?? [])
      .map((child) => child.data ?? {})
      .filter((raw) => /\[hiring\]/i.test(String(raw.title ?? "")))
      .map((raw): NormalizedJob => {
        const selftext = plainText(raw.selftext);
        const title = plainText(raw.title).replace(/\[hiring\]/i, "").trim();
        const permalink = String(raw.permalink ?? "");
        return {
          source: "reddit",
          kind: "gig",
          source_job_id: String(raw.id ?? "") || null,
          title: title || "Freelance gig",
          company: raw.author ? `u/${raw.author}` : "Reddit client",
          location: "Remote",
          remote: true,
          description: selftext || title,
          apply_email: findEmail(selftext),
          apply_url: permalink ? `https://www.reddit.com${permalink}` : String(raw.url ?? ""),
          salary: null,
          posted_date: raw.created_utc ? dateOnly(new Date(Number(raw.created_utc) * 1000)) : null,
        };
      })
      .filter((job) => Boolean(job.apply_url && job.description));
  },
};
