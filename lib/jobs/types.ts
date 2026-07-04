import type { Preferences } from "@/lib/profile";

export const jobSources = ["adzuna", "jooble", "remotive", "remoteok", "jsearch"] as const;
export type JobSource = (typeof jobSources)[number];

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
};

export type StoredJob = NormalizedJob & {
  dedupe_hash: string;
};

export type JobAdapter = {
  source: JobSource;
  isConfigured(): boolean;
  fetch(preferences: Preferences): Promise<NormalizedJob[]>;
};
