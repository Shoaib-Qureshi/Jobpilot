import { NextRequest, NextResponse } from "next/server";
import { hasCronSecret } from "@/lib/request-auth";
import { generateTailoredApplication } from "@/lib/tailoring";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  if (!hasCronSecret(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const matchId = request.nextUrl.searchParams.get("match_id");
    if (!matchId) {
      return NextResponse.json({ error: "match_id is required" }, { status: 400 });
    }
    const result = await generateTailoredApplication(matchId);
    return NextResponse.json({ status: "ok", ...result });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Tailoring failed" },
      { status: 500 },
    );
  }
}
