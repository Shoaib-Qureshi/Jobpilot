import type { GigPreferences, Preferences } from "@/lib/profile";
import { getSupabaseAdmin } from "@/lib/supabase";
import { adzunaAdapter } from "./adapters/adzuna";
import { freelancerAdapter } from "./adapters/freelancer";
import { hnAdapter } from "./adapters/hn";
import { joobleAdapter } from "./adapters/jooble";
import { jsearchAdapter } from "./adapters/jsearch";
import { rapidUpworkAdapter } from "./adapters/rapidupwork";
import { redditAdapter } from "./adapters/reddit";
import { remotiveAdapter } from "./adapters/remotive";
import { remoteOkAdapter } from "./adapters/remoteok";
import { upworkAdapter } from "./adapters/upwork";
import { allSources, type JobAdapter, type JobKind, type JobSource, type StoredJob } from "./types";
import { withDedupeHash } from "./utils";

const adapters: Record<JobSource, JobAdapter> = {
  adzuna: adzunaAdapter,
  jooble: joobleAdapter,
  remotive: remotiveAdapter,
  remoteok: remoteOkAdapter,
  jsearch: jsearchAdapter,
  hn: hnAdapter,
  freelancer: freelancerAdapter,
  reddit: redditAdapter,
  upwork: upworkAdapter,
  rapidupwork: rapidUpworkAdapter,
};

export type FetchReport = {
  fetched: number;
  inserted: number;
  skipped: number;
  inserted_job_ids: string[];
  sources: Array<{ source: JobSource; fetched: number; error?: string }>;
};

// Gig adapters share the Preferences shape: skills become the search `titles`
// and `keywords_nice`, min budget becomes `min_salary`.
function gigToPreferences(gig: GigPreferences): Preferences {
  return {
    titles: gig.skills,
    locations: [],
    remote_only: true,
    min_salary: gig.min_budget,
    keywords_must: [],
    keywords_nice: gig.skills,
    exclude: gig.exclude,
    sources_enabled: gig.sources_enabled,
  };
}

export async function fetchAndStoreJobs(
  preferences: Preferences,
  gigPreferences: GigPreferences,
  options: { only?: JobKind; limit?: number } = {},
): Promise<FetchReport> {
  const limit = options.limit ?? 40;
  const gigPrefs = gigToPreferences(gigPreferences);

  // Build (source, preferences) pairs for every enabled, kind-matching source.
  const tasks: Array<{ source: JobSource; prefs: Preferences }> = [];
  if (options.only !== "gig") {
    for (const source of preferences.sources_enabled) {
      if (allSources.includes(source as JobSource) && adapters[source as JobSource]?.kind === "job") {
        tasks.push({ source: source as JobSource, prefs: preferences });
      }
    }
  }
  if (options.only !== "job") {
    for (const source of gigPreferences.sources_enabled) {
      if (allSources.includes(source as JobSource) && adapters[source as JobSource]?.kind === "gig") {
        tasks.push({ source: source as JobSource, prefs: gigPrefs });
      }
    }
    // Free feeds also carry contract/freelance listings (tagged kind=gig per
    // job). Pull them for gig-only runs so /gigs isn't empty. No quota cost.
    if (options.only === "gig") {
      for (const source of ["remotive", "remoteok", "hn"] as const) {
        tasks.push({ source, prefs: preferences });
      }
    }
  }

  const results = await Promise.all(tasks.map(async ({ source, prefs }) => {
    const adapter = adapters[source];
    if (!adapter.isConfigured()) {
      return { source, fetched: 0, error: "Not configured", jobs: [] as StoredJob[] };
    }
    try {
      const jobs = await adapter.fetch(prefs);
      // Stamp kind from the adapter so every stored row is correctly tagged.
      // Respect a per-job kind (feeds tag contract/freelance as gigs); else the adapter's.
      const stamped = jobs.map((job) => withDedupeHash({ ...job, kind: job.kind ?? adapter.kind }));
      return { source, fetched: stamped.length, error: undefined, jobs: stamped };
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
  const collected: StoredJob[] = results
    .flatMap((result) => result.jobs)
    .filter((job) => !options.only || job.kind === options.only);

  // Store every unique job (inserting rows is cheap; the expensive LLM scoring
  // has its own per-run cap and drains the backlog across runs). The limit
  // only guards against a source going haywire.
  const unique = Array.from(
    new Map(collected.map((job) => [job.dedupe_hash, job])).values(),
  ).slice(0, Math.max(limit, 200));

  if (!unique.length) {
    return { fetched: collected.length, inserted: 0, skipped: collected.length, inserted_job_ids: [], sources: sourceReports };
  }

  const supabase = getSupabaseAdmin();

  // Re-tag stored rows the feed now recognizes as gigs (they were inserted as
  // 'job' before gig-tagging existed) and re-queue them for gig scoring.
  const gigHashes = unique.filter((job) => job.kind === "gig").map((job) => job.dedupe_hash);
  if (gigHashes.length) {
    await supabase.from("jobs")
      .update({ kind: "gig", scored_at: null })
      .in("dedupe_hash", gigHashes)
      .neq("kind", "gig");
  }

  const { data, error } = await supabase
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
