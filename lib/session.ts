import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "jobpilot_setup_session";

function secret(): string {
  const value = process.env.SESSION_SECRET;
  if (!value) throw new Error("SESSION_SECRET is not configured");
  return value;
}

export function createSessionToken(): string {
  return createHmac("sha256", secret())
    .update(`jobpilot:${process.env.APP_PASSWORD ?? ""}`)
    .digest("hex");
}

export function isValidSession(value: string | undefined): boolean {
  if (!value) return false;
  const expected = Buffer.from(createSessionToken());
  const actual = Buffer.from(value);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
