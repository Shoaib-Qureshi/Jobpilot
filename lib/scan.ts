import { enrichMatchEmails } from "./email-discovery";
import { fetchAndStoreJobs, type FetchReport } from "./jobs";
import type { JobKind } from "./jobs/types";
import { loadProfile } from "./profile";
import { scorePendingJobs, type ScoringReport } from "./scoring";
import { notifyPendingMatches, sendText } from "./telegram";

export type ScanResult = {
  fetch: FetchReport;
  scoring: ScoringReport;
  telegram: { notified: number; failed: number; skipped?: string };
};

/**
 * The full scan pipeline: fetch from all sources → dedupe/store → score
 * unscored jobs → notify matches on Telegram → send the digest.
 * `only` restricts to jobs or gigs (used by /scan vs /gigs).
 */
export async function runScan(options: { only?: JobKind } = {}): Promise<ScanResult> {
  const profile = await loadProfile();
  if (!profile?.resume_json) {
    throw new Error("Complete profile and resume setup before scanning.");
  }
  const fetchReport = await fetchAndStoreJobs(profile.preferences, profile.gig_preferences, {
    only: options.only,
    limit: 40,
  });
  // Scoring picks up every unscored job (not just this run's inserts), so
  // jobs orphaned by an earlier failed run are healed automatically.
  const scoringReport = await scorePendingJobs({
    resume: profile.resume_json,
    preferences: profile.preferences,
    gigPreferences: profile.gig_preferences,
    threshold: profile.match_threshold,
    only: options.only,
    limit: 40,
  });
  // Portal matches get a hiring-email lookup before the card goes out.
  await enrichMatchEmails(scoringReport.match_ids).catch(() => 0);
  const telegramReport = profile.telegram_chat_id
    ? await notifyPendingMatches(scoringReport.match_ids, profile.telegram_chat_id)
    : { notified: 0, failed: 0, skipped: "Telegram is not linked" };

  // Always confirm the scan ran, even with zero matches — otherwise a quiet
  // day is indistinguishable from a broken cron.
  if (profile.telegram_chat_id) {
    const label = options.only === "gig" ? "Gig scan" : options.only === "job" ? "Job scan" : "Daily scan";
    const failedSources = fetchReport.sources
      .filter((source) => source.error && source.error !== "Not configured")
      .map((source) => source.source);
    const digest = [
      `🌅 ${label} done — ${fetchReport.inserted} new listing${fetchReport.inserted === 1 ? "" : "s"}, `
        + `${scoringReport.matched} strong match${scoringReport.matched === 1 ? "" : "es"}${scoringReport.matched ? " (sent above ☝️)" : ""}.`,
      scoringReport.unscored
        ? `⏳ ${scoringReport.unscored} still to score — retried on the next run.`
        : null,
      failedSources.length ? `⚠️ Source trouble: ${failedSources.join(", ")}` : null,
    ].filter(Boolean).join("\n");
    await sendText(profile.telegram_chat_id, digest).catch(() => undefined);
  }

  return { fetch: fetchReport, scoring: scoringReport, telegram: telegramReport };
}
