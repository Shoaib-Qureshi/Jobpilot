import type { JobAdapter, NormalizedJob } from "../types";
import { dateOnly, fetchJson, findEmail, plainText } from "../utils";

// Hacker News "Ask HN: Who is hiring?" via the free Algolia API (no key).
// Posts are written by the hiring company itself and very often include a
// real "email us at …" address, which is exactly what email-apply needs.
type AlgoliaHits<T> = { hits?: T[] };
type Story = { objectID: string; title?: string };
type Comment = {
  objectID: string;
  author?: string;
  comment_text?: string;
  created_at_i?: number;
  parent_id?: number;
  story_id?: number;
};

const API = "https://hn.algolia.com/api/v1/search_by_date";
const GENERIC = new Set(["developer", "engineer", "senior", "junior", "lead", "manager", "remote", "software", "full", "stack"]);

// Terms the post must mention: full titles/keywords, plus each specific word
// of a title ("shopify developer" → "shopify") so "Shopify Engineer" still hits.
function matcher(preferences: { titles: string[]; keywords_must: string[]; keywords_nice: string[] }): (text: string) => boolean {
  const terms = new Set<string>();
  for (const term of [...preferences.titles, ...preferences.keywords_must, ...preferences.keywords_nice]) {
    const lower = term.trim().toLowerCase();
    if (lower) terms.add(lower);
  }
  for (const title of preferences.titles) {
    for (const word of title.toLowerCase().split(/\W+/)) {
      if (word.length >= 4 && !GENERIC.has(word)) terms.add(word);
    }
  }
  if (!terms.size) return () => true;
  return (text) => {
    const lower = text.toLowerCase();
    return [...terms].some((term) => lower.includes(term));
  };
}

export const hnAdapter: JobAdapter = {
  source: "hn",
  kind: "job",
  isConfigured: () => true,
  async fetch(preferences) {
    const stories = await fetchJson<AlgoliaHits<Story>>(
      `${API}?tags=story,author_whoishiring&hitsPerPage=4`,
    );
    const thread = (stories.hits ?? []).find((hit) => /who is hiring/i.test(hit.title ?? ""));
    if (!thread) throw new Error("No current 'Who is hiring' thread");

    const since = Math.floor(Date.now() / 1000) - 7 * 24 * 3600;
    const comments = await fetchJson<AlgoliaHits<Comment>>(
      `${API}?tags=comment,story_${thread.objectID}&hitsPerPage=300&numericFilters=created_at_i>${since}`,
    );
    const wanted = matcher(preferences);

    return (comments.hits ?? [])
      // Top-level comments are the job posts; replies are chatter.
      .filter((hit) => hit.parent_id === hit.story_id && hit.comment_text)
      .map((hit): NormalizedJob | null => {
        const text = plainText(hit.comment_text);
        if (!wanted(text)) return null;
        // Convention: "Company | Role | Location | Type | …" as the first paragraph.
        const header = plainText(String(hit.comment_text).split(/<p>|<br/i)[0]).slice(0, 300);
        const remote = /remote/i.test(header);
        // Location gate (HN can't be queried): remote-only wants remote posts;
        // otherwise a post must be remote or name one of the user's cities.
        const cities = preferences.locations.map((loc) => loc.trim().toLowerCase()).filter((loc) => loc && loc !== "remote");
        const inCity = cities.some((city) => header.toLowerCase().includes(city));
        if (!remote && (preferences.remote_only || (cities.length && !inCity))) return null;
        const site = header.match(/https?:\/\/[^\s|)]+/)?.[0] ?? null;
        const parts = header.split("|").map((part) => part.replace(/\(\s*https?:\/\/[^\s)]+\s*\)|https?:\/\/\S+/g, "").trim()).filter(Boolean);
        return {
          source: "hn",
          kind: /\b(contract|freelance|part[- ]time)\b/i.test(header) ? "gig" : undefined,
          source_job_id: hit.objectID,
          title: parts[1] ?? header.slice(0, 120),
          company: parts[0] || `HN user ${hit.author ?? ""}`.trim(),
          location: parts.slice(2).find((part) => !/^(full|part)[- ]?time|^contract|^remote$/i.test(part)) ?? "",
          remote,
          description: text,
          apply_email: findEmail(text),
          apply_url: `https://news.ycombinator.com/item?id=${hit.objectID}`,
          employer_website: site,
          salary: null,
          posted_date: hit.created_at_i ? dateOnly(new Date(hit.created_at_i * 1000)) : null,
        };
      })
      .filter((job): job is NormalizedJob => job !== null);
  },
};
