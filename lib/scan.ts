import { fetchAndStoreJobs, type FetchReport } from "./jobs";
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
 * Used by the daily cron and by the /scan Telegram command.
 */
export async function runScan(): Promise<ScanResult> {
  const profile = await loadProfile();
  if (!profile?.resume_json) {
    throw new Error("Complete profile and resume setup before scanning.");
  }
  const fetchReport = await fetchAndStoreJobs(profile.preferences, 40);
  // Scoring picks up every unscored job (not just this run's inserts), so
  // jobs orphaned by an earlier failed run are healed automatically.
  const scoringReport = await scorePendingJobs({
    resume: profile.resume_json,
    preferences: profile.preferences,
    threshold: profile.match_threshold,
    limit: 40,
  });
  const telegramReport = profile.telegram_chat_id
    ? await notifyPendingMatches(scoringReport.match_ids, profile.telegram_chat_id)
    : { notified: 0, failed: 0, skipped: "Telegram is not linked" };

  // Always confirm the scan ran, even with zero matches — otherwise a quiet
  // day is indistinguishable from a broken cron.
  if (profile.telegram_chat_id) {
    const failedSources = fetchReport.sources
      .filter((source) => source.error && source.error !== "Not configured")
      .map((source) => source.source);
    const digest = [
      `🌅 Scan done — ${fetchReport.inserted} new job${fetchReport.inserted === 1 ? "" : "s"}, `
        + `${scoringReport.matched} strong match${scoringReport.matched === 1 ? "" : "es"}${scoringReport.matched ? " (sent above ☝️)" : ""}.`,
      scoringReport.unscored
        ? `⏳ ${scoringReport.unscored} job${scoringReport.unscored === 1 ? "" : "s"} still to score — retried on the next run.`
        : null,
      failedSources.length ? `⚠️ Source trouble: ${failedSources.join(", ")}` : null,
    ].filter(Boolean).join("\n");
    await sendText(profile.telegram_chat_id, digest).catch(() => undefined);
  }

  return { fetch: fetchReport, scoring: scoringReport, telegram: telegramReport };
}
