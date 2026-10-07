import { createHash } from "node:crypto";
import type { JobKind, NormalizedJob, StoredJob } from "./types";

export function plainText(value: unknown): string {
  return String(value ?? "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/\s+/g, " ")
    .trim();
}

export function dateOnly(value: unknown): string | null {
  if (!value) return null;
  const date = new Date(String(value));
  return Number.isNaN(date.valueOf()) ? null : date.toISOString().slice(0, 10);
}

export function findEmail(value: string): string | null {
  const all = value.match(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi) ?? [];
  const usable = all.filter((email) => !/no-?reply|donotreply|example\./i.test(email));
  // Prefer an address that looks like it receives applications; a description
  // can also contain sales@/support@ addresses that must not win by position.
  const hiring = usable.find((email) =>
    /^(careers?|jobs?|hr|hiring|recruit|apply|applications?|talent|resumes?|cv)/i.test(email),
  );
  return hiring ?? usable[0] ?? null;
}

export function withDedupeHash(job: NormalizedJob & { kind: JobKind }): StoredJob {
  // Source is deliberately excluded so the same posting surfaced by two
  // aggregators (e.g. Adzuna and JSearch) stores and notifies only once.
  const identity = [job.company, job.title, job.location]
    .map((part) => part.trim().toLowerCase())
    .join("|");
  return {
    ...job,
    dedupe_hash: createHash("sha256").update(identity).digest("hex"),
  };
}

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: "application/json",
      "User-Agent": "JobPilot/0.1 (+personal job search)",
      ...init?.headers,
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).hostname}`);
  return response.json() as Promise<T>;
}
