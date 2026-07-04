import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

function matches(supplied: string | null | undefined, configured: string): boolean {
  if (!supplied) return false;
  const left = Buffer.from(supplied);
  const right = Buffer.from(configured);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function hasCronSecret(request: NextRequest): boolean {
  const configured = process.env.CRON_SECRET;
  if (!configured) return false;
  const querySecret = request.nextUrl.searchParams.get("secret");
  const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  return matches(querySecret, configured) || matches(bearer, configured);
}
