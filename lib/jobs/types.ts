import type { Preferences } from "@/lib/profile";

export const jobSources = ["adzuna", "jooble", "remotive", "remoteok", "jsearch", "hn"] as const;
export const gigSources = ["freelancer", "reddit", "upwork", "rapidupwork"] as const;
export const allSources = [...jobSources, ...gigSources] as const;
export type JobSource = (typeof allSources)[number];

// 'job' = full-time role, 'gig' = freelance project. Drives cover-letter vs
// proposal generation and the Telegram tag.
export type JobKind = "job" | "gig";

export type NormalizedJob = {
  source: JobSource;
  source_job_id: string | null;
  title: string;
  company: string;
  location: string;
  remote: boolean;
  description: string;
  apply_email: string | null;
  apply_url: string;
  salary: string | null;
  posted_date: string | null;
  employer_website?: string | null;
  // Adapters may omit; the orchestrator stamps it from the adapter's kind.
  kind?: JobKind;
};

export type StoredJob = NormalizedJob & {
  dedupe_hash: string;
  kind: JobKind;
};

export type JobAdapter = {
  source: JobSource;
  kind: JobKind;
  isConfigured(): boolean;
  fetch(preferences: Preferences): Promise<NormalizedJob[]>;
};
