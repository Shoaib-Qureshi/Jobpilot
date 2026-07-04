import { z } from "zod";
import { requestOpenRouterJson } from "./openrouter";
import type { Preferences, Resume } from "./profile";
import { getSupabaseAdmin } from "./supabase";

const resultSchema = z.object({
  results: z.array(z.object({
    job_id: z.string().uuid(),
    score: z.coerce.number().int().min(0).max(100),
    reasoning: z.string().trim().min(1).max(500),
  })),
});

type ScoringJob = {
  id: string;
  title: string;
  company: string;
  location: string;
  remote: boolean;
  description: string;
  apply_email: string | null;
};

type ScoringResult = z.infer<typeof resultSchema>["results"][number];

export type ScoringReport = {
  scored: number;
  prefiltered: number;
  unscored: number;
  matched: number;
  threshold: number;
  match_ids: string[];
  errors: string[];
};

function scoreChunkSize(): number {
  const parsed = Number(process.env.SCORE_CHUNK);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 15;
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

async function getUnscoredJobs(limit: number): Promise<ScoringJob[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("jobs")
    .select("id,title,company,location,remote,description,apply_email")
    .is("scored_at", null)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Could not load jobs for scoring: ${error.message}`);
  return (data ?? []) as ScoringJob[];
}

export async function scorePendingJobs(input: {
  resume: Resume;
  preferences: Preferences;
  threshold: number;
  limit?: number;
}): Promise<ScoringReport> {
  const supabase = getSupabaseAdmin();
  const jobs = await getUnscoredJobs(input.limit ?? 40);
  const emptyReport: ScoringReport = {
    scored: 0,
    prefiltered: 0,
    unscored: 0,
    matched: 0,
    threshold: input.threshold,
    match_ids: [],
    errors: [],
  };
  if (!jobs.length) return emptyReport;

  // Jobs whose title hits an exclude term never reach the LLM: they are
  // marked scored immediately so they cost nothing today and nothing tomorrow.
  const excludeTerms = input.preferences.exclude
    .map((term) => term.trim().toLowerCase())
    .filter(Boolean);
  const excludedIds = new Set(
    jobs
      .filter((job) => {
        const title = job.title.toLowerCase();
        return excludeTerms.some((term) => title.includes(term));
      })
      .map((job) => job.id),
  );
  const candidates = jobs.filter((job) => !excludedIds.has(job.id));

  const jobPayload = candidates.map((job) => ({
    job_id: job.id,
    title: job.title,
    company: job.company,
    location: job.location,
    remote: job.remote,
    description: job.description.slice(0, 1500),
  }));
  const scoringSystem = `You are a strict job-fit scorer. Score every supplied job from 0 to 100 against the candidate profile and preferences. Weigh skills and technology overlap, seniority match, title relevance, location or remote fit, required keywords, and excluded terms. Missing must-have keywords and excluded terms must sharply reduce the score. Return only JSON in this exact shape: {"results":[{"job_id":"uuid","score":0,"reasoning":"one concise sentence"}]}. Include exactly one result for every input job and preserve each job_id.`;
  const scoreBatch = async (batch: typeof jobPayload) => {
    const output = await requestOpenRouterJson(
      scoringSystem,
      `PROFILE:\n${JSON.stringify(input.resume)}\n\nPREFERENCES:\n${JSON.stringify(input.preferences)}\n\nJOBS:\n${JSON.stringify(batch)}`,
    );
    return resultSchema.parse(output).results;
  };

  const validIds = new Set(candidates.map((job) => job.id));
  const resultMap = new Map<string, ScoringResult>();
  const errors: string[] = [];
  const collect = (settled: PromiseSettledResult<ScoringResult[]>[]) => {
    for (const outcome of settled) {
      if (outcome.status === "fulfilled") {
        for (const result of outcome.value) {
          if (validIds.has(result.job_id)) resultMap.set(result.job_id, result);
        }
      } else {
        errors.push(outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason));
      }
    }
  };

  // Chunked and parallel: several small calls return faster and fail smaller
  // than one giant call, and a failed chunk only delays its own jobs.
  if (jobPayload.length) {
    collect(await Promise.allSettled(chunk(jobPayload, scoreChunkSize()).map(scoreBatch)));

    // One retry pass for anything a chunk omitted or a failed chunk dropped.
    const missing = jobPayload.filter((job) => !resultMap.has(job.job_id));
    if (missing.length) {
      collect(await Promise.allSettled(chunk(missing, scoreChunkSize()).map(scoreBatch)));
    }
  }

  // Whatever is still missing keeps scored_at = null and is retried by the
  // next scan instead of failing this one.
  const byId = new Map(candidates.map((job) => [job.id, job]));
  const matches = Array.from(resultMap.values())
    .filter((result) => result.score >= input.threshold)
    .map((result) => ({
      job_id: result.job_id,
      score: result.score,
      reasoning: result.reasoning,
      apply_kind: byId.get(result.job_id)?.apply_email ? "email" : "portal",
      status: "pending",
    }));

  let matchIds: string[] = [];
  if (matches.length) {
    const { data, error } = await supabase
      .from("matches")
      .upsert(matches, { onConflict: "job_id", ignoreDuplicates: true })
      .select("id");
    if (error) throw new Error(`Could not create matches: ${error.message}`);
    matchIds = (data ?? []).map((row) => row.id);
  }

  const scoredIds = [...excludedIds, ...resultMap.keys()];
  if (scoredIds.length) {
    const { error } = await supabase
      .from("jobs")
      .update({ scored_at: new Date().toISOString() })
      .in("id", scoredIds);
    if (error) throw new Error(`Could not mark jobs as scored: ${error.message}`);
  }

  return {
    scored: resultMap.size,
    prefiltered: excludedIds.size,
    unscored: candidates.length - resultMap.size,
    matched: matches.length,
    threshold: input.threshold,
    match_ids: matchIds,
    errors: errors.slice(0, 5),
  };
}
