import type { Preferences } from "@/lib/profile";
import { getSupabaseAdmin } from "@/lib/supabase";
import { adzunaAdapter } from "./adapters/adzuna";
import { joobleAdapter } from "./adapters/jooble";
import { jsearchAdapter } from "./adapters/jsearch";
import { remotiveAdapter } from "./adapters/remotive";
import { remoteOkAdapter } from "./adapters/remoteok";
import { jobSources, type JobAdapter, type JobSource, type StoredJob } from "./types";
import { withDedupeHash } from "./utils";

const adapters: Record<JobSource, JobAdapter> = {
  adzuna: adzunaAdapter,
  jooble: joobleAdapter,
  remotive: remotiveAdapter,
  remoteok: remoteOkAdapter,
  jsearch: jsearchAdapter,
};

export type FetchReport = {
  fetched: number;
  inserted: number;
  skipped: number;
  inserted_job_ids: string[];
  sources: Array<{ source: JobSource; fetched: number; error?: string }>;
};

export async function fetchAndStoreJobs(
  preferences: Preferences,
  limit = 40,
): Promise<FetchReport> {
  const enabled = preferences.sources_enabled
    .filter((source): source is JobSource => jobSources.includes(source as JobSource));

  const results = await Promise.all(enabled.map(async (source) => {
    const adapter = adapters[source];
    if (!adapter.isConfigured()) {
      return { source, fetched: 0, error: "Not configured", jobs: [] as StoredJob[] };
    }
    try {
      const jobs = await adapter.fetch(preferences);
      return { source, fetched: jobs.length, error: undefined, jobs: jobs.map(withDedupeHash) };
    } catch (error) {
      return {
        source,
        fetched: 0,
        error: error instanceof Error ? error.message : "Unknown source error",
        jobs: [] as StoredJob[],
      };
    }
  }));

  const sourceReports: FetchReport["sources"] = results.map(({ source, fetched, error }) =>
    error ? { source, fetched, error } : { source, fetched },
  );
  const collected: StoredJob[] = results.flatMap((result) => result.jobs);

  // Store every unique job (inserting rows is cheap; the expensive LLM scoring
  // has its own per-run cap and drains the backlog across runs). The limit
  // only guards against a source going haywire.
  const unique = Array.from(
    new Map(collected.map((job) => [job.dedupe_hash, job])).values(),
  ).slice(0, Math.max(limit, 200));

  if (!unique.length) {
    return { fetched: collected.length, inserted: 0, skipped: collected.length, inserted_job_ids: [], sources: sourceReports };
  }

  const { data, error } = await getSupabaseAdmin()
    .from("jobs")
    .upsert(unique, { onConflict: "dedupe_hash", ignoreDuplicates: true })
    .select("id");
  if (error) throw new Error(`Could not store jobs: ${error.message}`);

  const inserted = data?.length ?? 0;
  return {
    fetched: collected.length,
    inserted,
    skipped: collected.length - inserted,
    inserted_job_ids: (data ?? []).map((row) => row.id),
    sources: sourceReports,
  };
}
