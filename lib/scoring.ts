import { z } from "zod";
import { requestOpenRouterJson } from "./openrouter";
import type { GigPreferences, Preferences, Resume } from "./profile";
import { getSupabaseAdmin } from "./supabase";
import type { JobKind } from "./jobs/types";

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
  kind: JobKind;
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

const JOB_SYSTEM = `You are a strict job-fit scorer. Score every supplied job from 0 to 100 against the candidate profile and preferences. Weigh skills and technology overlap, seniority match, title relevance, location or remote fit, required keywords, and excluded terms. Missing must-have keywords and excluded terms must sharply reduce the score. Return only JSON in this exact shape: {"results":[{"job_id":"uuid","score":0,"reasoning":"one concise sentence"}]}. Include exactly one result for every input job and preserve each job_id.`;

const GIG_SYSTEM = `You are a strict freelance-fit scorer. Score every supplied gig from 0 to 100 for how well it fits the freelancer's skills and rate expectations. Weigh skill overlap, project clarity, scope fit, and budget adequacy — sharply penalize contests, unpaid work, missing/very-low budgets, and excluded terms. Return only JSON in this exact shape: {"results":[{"job_id":"uuid","score":0,"reasoning":"one concise sentence"}]}. Include exactly one result for every input gig and preserve each job_id.`;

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

async function getUnscoredJobs(limit: number, only?: JobKind): Promise<ScoringJob[]> {
  let query = getSupabaseAdmin()
    .from("jobs")
    .select("id,title,company,location,remote,description,apply_email,kind")
    .is("scored_at", null)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (only) query = query.eq("kind", only);
  const { data, error } = await query;
  if (error) throw new Error(`Could not load jobs for scoring: ${error.message}`);
  return (data ?? []) as ScoringJob[];
}

// Scores one kind's candidates with the given system prompt + context, returns
// matches to insert plus the ids that were resolved (scored) or prefiltered.
async function scoreGroup(input: {
  candidates: ScoringJob[];
  system: string;
  context: string;
  excludeTerms: string[];
  threshold: number;
}): Promise<{
  matches: Array<Record<string, unknown>>;
  scoredIds: string[];
  prefiltered: number;
  unscored: number;
  errors: string[];
}> {
  const { candidates } = input;
  if (!candidates.length) {
    return { matches: [], scoredIds: [], prefiltered: 0, unscored: 0, errors: [] };
  }

  // Title-level exclusions never reach the LLM — marked scored so they cost
  // nothing today and never come back.
  const excludedIds = new Set(
    candidates
      .filter((job) => {
        const title = job.title.toLowerCase();
        return input.excludeTerms.some((term) => title.includes(term));
      })
      .map((job) => job.id),
  );
  const scorable = candidates.filter((job) => !excludedIds.has(job.id));
  const payload = scorable.map((job) => ({
    job_id: job.id,
    title: job.title,
    company: job.company,
    location: job.location,
    remote: job.remote,
    description: job.description.slice(0, 1500),
  }));

  const scoreBatch = async (batch: typeof payload) => {
    const output = await requestOpenRouterJson(
      input.system,
      `${input.context}\n\nLISTINGS:\n${JSON.stringify(batch)}`,
    );
    return resultSchema.parse(output).results;
  };

  const validIds = new Set(scorable.map((job) => job.id));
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

  if (payload.length) {
    collect(await Promise.allSettled(chunk(payload, scoreChunkSize()).map(scoreBatch)));
    const missing = payload.filter((job) => !resultMap.has(job.job_id));
    if (missing.length) {
      collect(await Promise.allSettled(chunk(missing, scoreChunkSize()).map(scoreBatch)));
    }
  }

  const byId = new Map(scorable.map((job) => [job.id, job]));
  const matches = Array.from(resultMap.values())
    .filter((result) => result.score >= input.threshold)
    .map((result) => ({
      job_id: result.job_id,
      score: result.score,
      reasoning: result.reasoning,
      apply_kind: byId.get(result.job_id)?.apply_email ? "email" : "portal",
      status: "pending",
    }));

  return {
    matches,
    scoredIds: [...excludedIds, ...resultMap.keys()],
    prefiltered: excludedIds.size,
    unscored: scorable.length - resultMap.size,
    errors,
  };
}

export async function scorePendingJobs(input: {
  resume: Resume;
  preferences: Preferences;
  gigPreferences: GigPreferences;
  threshold: number;
  only?: JobKind;
  limit?: number;
}): Promise<ScoringReport> {
  const supabase = getSupabaseAdmin();
  const candidates = await getUnscoredJobs(input.limit ?? 40, input.only);
  const emptyReport: ScoringReport = {
    scored: 0, prefiltered: 0, unscored: 0, matched: 0,
    threshold: input.threshold, match_ids: [], errors: [],
  };
  if (!candidates.length) return emptyReport;

  const jobCandidates = candidates.filter((c) => c.kind === "job");
  const gigCandidates = candidates.filter((c) => c.kind === "gig");
  const gigThreshold = input.gigPreferences.match_threshold ?? input.threshold;

  const [jobGroup, gigGroup] = await Promise.all([
    scoreGroup({
      candidates: jobCandidates,
      system: JOB_SYSTEM,
      context: `PROFILE:\n${JSON.stringify(input.resume)}\n\nPREFERENCES:\n${JSON.stringify(input.preferences)}`,
      excludeTerms: input.preferences.exclude.map((t) => t.trim().toLowerCase()).filter(Boolean),
      threshold: input.threshold,
    }),
    scoreGroup({
      candidates: gigCandidates,
      system: GIG_SYSTEM,
      context: `PROFILE:\n${JSON.stringify(input.resume)}\n\nFREELANCE_PREFERENCES:\n${JSON.stringify({
        skills: input.gigPreferences.skills,
        min_budget: input.gigPreferences.min_budget,
        engagement: input.gigPreferences.engagement,
        exclude: input.gigPreferences.exclude,
      })}`,
      excludeTerms: input.gigPreferences.exclude.map((t) => t.trim().toLowerCase()).filter(Boolean),
      threshold: gigThreshold,
    }),
  ]);

  const allMatches = [...jobGroup.matches, ...gigGroup.matches];
  let matchIds: string[] = [];
  if (allMatches.length) {
    const { data, error } = await supabase
      .from("matches")
      .upsert(allMatches, { onConflict: "job_id", ignoreDuplicates: true })
      .select("id");
    if (error) throw new Error(`Could not create matches: ${error.message}`);
    matchIds = (data ?? []).map((row) => row.id);
  }

  const scoredIds = [...jobGroup.scoredIds, ...gigGroup.scoredIds];
  if (scoredIds.length) {
    const { error } = await supabase
      .from("jobs")
      .update({ scored_at: new Date().toISOString() })
      .in("id", scoredIds);
    if (error) throw new Error(`Could not mark jobs as scored: ${error.message}`);
  }

  return {
    scored: (jobCandidates.length - jobGroup.prefiltered - jobGroup.unscored)
      + (gigCandidates.length - gigGroup.prefiltered - gigGroup.unscored),
    prefiltered: jobGroup.prefiltered + gigGroup.prefiltered,
    unscored: jobGroup.unscored + gigGroup.unscored,
    matched: allMatches.length,
    threshold: input.threshold,
    match_ids: matchIds,
    errors: [...jobGroup.errors, ...gigGroup.errors].slice(0, 5),
  };
}
