import { NextRequest, NextResponse } from "next/server";
import { fetchAndStoreJobs } from "@/lib/jobs";
import { loadProfile } from "@/lib/profile";
import { hasCronSecret } from "@/lib/request-auth";
import { scorePendingJobs } from "@/lib/scoring";
import { notifyPendingMatches, sendText } from "@/lib/telegram";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (!hasCronSecret(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const profile = await loadProfile();
    if (!profile?.resume_json) {
      return NextResponse.json(
        { error: "Complete profile and resume setup before scanning." },
        { status: 409 },
      );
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
        `🌅 Daily scan done — ${fetchReport.inserted} new job${fetchReport.inserted === 1 ? "" : "s"}, `
          + `${scoringReport.matched} strong match${scoringReport.matched === 1 ? "" : "es"}${scoringReport.matched ? " (sent above ☝️)" : ""}.`,
        scoringReport.unscored
          ? `⏳ ${scoringReport.unscored} job${scoringReport.unscored === 1 ? "" : "s"} still to score — retried on the next run.`
          : null,
        failedSources.length ? `⚠️ Source trouble: ${failedSources.join(", ")}` : null,
      ].filter(Boolean).join("\n");
      await sendText(profile.telegram_chat_id, digest).catch(() => undefined);
    }

    return NextResponse.json({
      status: "ok",
      fetch: fetchReport,
      scoring: scoringReport,
      telegram: telegramReport,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Daily scan failed" },
      { status: 500 },
    );
  }
}
