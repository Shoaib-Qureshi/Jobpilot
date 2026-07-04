"use server";

import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createSessionToken, SESSION_COOKIE } from "@/lib/session";

export async function unlockSetup(formData: FormData) {
  const supplied = String(formData.get("password") ?? "");
  const configured = process.env.APP_PASSWORD;
  if (!configured) redirect("/setup?error=configuration");

  const suppliedBytes = Buffer.from(supplied);
  const configuredBytes = Buffer.from(configured);
  const valid =
    suppliedBytes.length === configuredBytes.length &&
    timingSafeEqual(suppliedBytes, configuredBytes);

  if (!valid) redirect("/setup?error=password");

  const store = await cookies();
  store.set(SESSION_COOKIE, createSessionToken(), {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 8,
    path: "/",
  });
  redirect("/setup");
}
