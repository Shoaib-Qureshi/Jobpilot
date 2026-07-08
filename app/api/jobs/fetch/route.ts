import { NextRequest, NextResponse } from "next/server";
import { fetchAndStoreJobs } from "@/lib/jobs";
import { loadProfile } from "@/lib/profile";
import { hasCronSecret } from "@/lib/request-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  if (!hasCronSecret(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const profile = await loadProfile();
    if (!profile) {
      return NextResponse.json({ error: "Complete setup before fetching jobs." }, { status: 409 });
    }
    const report = await fetchAndStoreJobs(profile.preferences, profile.gig_preferences, { limit: 40 });
    return NextResponse.json({ status: "ok", ...report });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Job fetch failed" },
      { status: 500 },
    );
  }
}
