import { NextRequest, NextResponse } from "next/server";
import { loadProfile } from "@/lib/profile";
import { hasCronSecret } from "@/lib/request-auth";
import { scorePendingJobs } from "@/lib/scoring";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  if (!hasCronSecret(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const profile = await loadProfile();
    if (!profile?.resume_json) {
      return NextResponse.json({ error: "Resume setup is incomplete." }, { status: 409 });
    }
    const report = await scorePendingJobs({
      resume: profile.resume_json,
      preferences: profile.preferences,
      gigPreferences: profile.gig_preferences,
      threshold: profile.match_threshold,
      limit: 40,
    });
    return NextResponse.json({ status: "ok", ...report });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Scoring failed" },
      { status: 500 },
    );
  }
}
