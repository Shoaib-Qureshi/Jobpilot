import { NextRequest, NextResponse } from "next/server";
import { hasCronSecret } from "@/lib/request-auth";
import { runScan } from "@/lib/scan";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (!hasCronSecret(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await runScan();
    return NextResponse.json({ status: "ok", ...result });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Daily scan failed" },
      { status: 500 },
    );
  }
}
