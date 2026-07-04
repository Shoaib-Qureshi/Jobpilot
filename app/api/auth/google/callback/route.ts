import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  error?: string;
  error_description?: string;
};

function emailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null;
  try {
    const payload = idToken.split(".")[1];
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      email?: string;
      email_verified?: boolean;
    };
    return decoded.email_verified === false ? null : decoded.email ?? null;
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const store = await cookies();
  const state = request.nextUrl.searchParams.get("state");
  const expectedState = store.get("jobpilot_google_oauth_state")?.value;
  store.delete("jobpilot_google_oauth_state");
  if (!state || !expectedState || state !== expectedState) {
    return NextResponse.redirect(new URL("/setup?gmail=invalid_state", request.url));
  }
  const code = request.nextUrl.searchParams.get("code");
  if (!code) {
    return NextResponse.redirect(new URL("/setup?gmail=denied", request.url));
  }

  try {
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID ?? "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
        redirect_uri: process.env.GOOGLE_REDIRECT_URI ?? "",
        grant_type: "authorization_code",
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const token = await response.json() as TokenResponse;
    if (!response.ok || !token.refresh_token) {
      throw new Error(token.error_description ?? token.error ?? "No refresh token returned");
    }
    const email = emailFromIdToken(token.id_token);
    if (!email) throw new Error("Google did not return a verified email address");
    const { error } = await getSupabaseAdmin()
      .from("profile")
      .update({ gmail_refresh_token: token.refresh_token, gmail_email: email })
      .eq("id", 1);
    if (error) throw new Error(error.message);
    return NextResponse.redirect(new URL("/setup?gmail=connected", request.url));
  } catch (error) {
    const message = error instanceof Error ? error.message : "OAuth failed";
    return NextResponse.redirect(
      new URL(`/setup?gmail=error&detail=${encodeURIComponent(message.slice(0, 120))}`, request.url),
    );
  }
}
