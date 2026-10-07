"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { extractText } from "unpdf";
import { z } from "zod";
import { extractResume } from "@/lib/openrouter";
import { defaultGigPreferences, defaultPreferences } from "@/lib/profile";
import { isValidSession, SESSION_COOKIE } from "@/lib/session";
import { getSupabaseAdmin } from "@/lib/supabase";

export type ActionState = { ok: boolean; message: string };

async function requireSetupSession() {
  const store = await cookies();
  if (!isValidSession(store.get(SESSION_COOKIE)?.value)) {
    throw new Error("Your setup session expired. Refresh and unlock setup again.");
  }
}

function list(value: FormDataEntryValue | null): string[] {
  return String(value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

const preferencesSchema = z.object({
  sender_name: z.string().trim().min(1, "Your name is required").max(120),
  email: z.string().trim().email("Enter a valid email").or(z.literal("")),
  phone: z.string().trim().max(60),
  location: z.string().trim().max(160),
  linkedin: z.string().trim().max(300),
  github: z.string().trim().max(300),
  portfolio: z.string().trim().max(300),
  titles: z.array(z.string()).min(1, "Add at least one target title"),
  locations: z.array(z.string()),
  remote_only: z.boolean(),
  min_salary: z.number().nonnegative().nullable(),
  keywords_must: z.array(z.string()),
  keywords_nice: z.array(z.string()),
  exclude: z.array(z.string()),
  sources_enabled: z.array(z.enum(["adzuna", "jooble", "remotive", "remoteok", "jsearch", "hn"])).min(1),
  match_threshold: z.number().int().min(0).max(100),
  daily_send_cap: z.number().int().min(0).max(100),
});

export async function saveProfile(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await requireSetupSession();
    const minSalaryRaw = String(formData.get("min_salary") ?? "").trim();
    const parsed = preferencesSchema.parse({
      sender_name: String(formData.get("sender_name") ?? ""),
      email: String(formData.get("email") ?? ""),
      phone: String(formData.get("phone") ?? ""),
      location: String(formData.get("location") ?? ""),
      linkedin: String(formData.get("linkedin") ?? ""),
      github: String(formData.get("github") ?? ""),
      portfolio: String(formData.get("portfolio") ?? ""),
      titles: list(formData.get("titles")),
      locations: list(formData.get("locations")),
      remote_only: formData.get("remote_only") === "on",
      min_salary: minSalaryRaw ? Number(minSalaryRaw) : null,
      keywords_must: list(formData.get("keywords_must")),
      keywords_nice: list(formData.get("keywords_nice")),
      exclude: list(formData.get("exclude")),
      sources_enabled: formData.getAll("sources_enabled"),
      match_threshold: Number(formData.get("match_threshold")),
      daily_send_cap: Number(formData.get("daily_send_cap")),
    });

    const preferences = {
      ...defaultPreferences,
      titles: parsed.titles,
      locations: parsed.locations,
      remote_only: parsed.remote_only,
      min_salary: parsed.min_salary,
      keywords_must: parsed.keywords_must,
      keywords_nice: parsed.keywords_nice,
      exclude: parsed.exclude,
      sources_enabled: parsed.sources_enabled,
    };

    const { error } = await getSupabaseAdmin().from("profile").upsert({
      id: 1,
      sender_name: parsed.sender_name,
      contact_details: {
        email: parsed.email || undefined,
        phone: parsed.phone || undefined,
        location: parsed.location || undefined,
        linkedin: parsed.linkedin || undefined,
        github: parsed.github || undefined,
        portfolio: parsed.portfolio || undefined,
      },
      preferences,
      match_threshold: parsed.match_threshold,
      daily_send_cap: parsed.daily_send_cap,
    });
    if (error) throw new Error(error.message);

    revalidatePath("/setup");
    return { ok: true, message: "Profile and search preferences saved." };
  } catch (error) {
    const message = error instanceof z.ZodError
      ? error.issues[0]?.message ?? "Check the form values."
      : error instanceof Error ? error.message : "Could not save your profile.";
    return { ok: false, message };
  }
}

const gigPreferencesSchema = z.object({
  skills: z.array(z.string()),
  min_budget: z.number().nonnegative().nullable(),
  engagement: z.enum(["any", "fixed", "hourly"]),
  exclude: z.array(z.string()),
  sources_enabled: z.array(z.enum(["freelancer", "reddit", "upwork", "rapidupwork"])),
  match_threshold: z.number().int().min(0).max(100).nullable(),
  rate_line: z.string().trim().max(300),
});

export async function saveGigPreferences(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await requireSetupSession();
    const budgetRaw = String(formData.get("min_budget") ?? "").trim();
    const thresholdRaw = String(formData.get("gig_match_threshold") ?? "").trim();
    const parsed = gigPreferencesSchema.parse({
      skills: list(formData.get("skills")),
      min_budget: budgetRaw ? Number(budgetRaw) : null,
      engagement: String(formData.get("engagement") ?? "any"),
      exclude: list(formData.get("gig_exclude")),
      sources_enabled: formData.getAll("gig_sources_enabled"),
      match_threshold: thresholdRaw ? Number(thresholdRaw) : null,
      rate_line: String(formData.get("rate_line") ?? ""),
    });

    const gig_preferences = {
      ...defaultGigPreferences,
      skills: parsed.skills,
      min_budget: parsed.min_budget,
      engagement: parsed.engagement,
      exclude: parsed.exclude,
      sources_enabled: parsed.sources_enabled,
      match_threshold: parsed.match_threshold,
      rate_line: parsed.rate_line || null,
    };

    const { error } = await getSupabaseAdmin().from("profile").upsert({
      id: 1,
      gig_preferences,
    });
    if (error) throw new Error(error.message);

    revalidatePath("/setup");
    return { ok: true, message: "Freelance preferences saved." };
  } catch (error) {
    const message = error instanceof z.ZodError
      ? error.issues[0]?.message ?? "Check the form values."
      : error instanceof Error ? error.message : "Could not save freelance preferences.";
    return { ok: false, message };
  }
}

export async function uploadResume(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await requireSetupSession();
    const file = formData.get("resume");
    if (!(file instanceof File) || file.size === 0) throw new Error("Choose a PDF resume.");
    if (file.type !== "application/pdf") throw new Error("The resume must be a PDF.");
    if (file.size > 10 * 1024 * 1024) throw new Error("The PDF must be smaller than 10 MB.");

    const fileBuffer = await file.arrayBuffer();
    // PDF.js may transfer and detach its input buffer. Keep a separate copy
    // for the later Supabase Storage upload.
    const extractionBytes = new Uint8Array(fileBuffer.slice(0));
    const uploadBytes = new Uint8Array(fileBuffer.slice(0));
    const { text, totalPages } = await extractText(extractionBytes, { mergePages: true });
    const resumeText = text.replace(/\s+\n/g, "\n").trim();
    if (resumeText.length < 100) {
      throw new Error("Very little text was found. Please use a text-based PDF, not a scanned image.");
    }

    const resumeJson = await extractResume(resumeText);
    const supabase = getSupabaseAdmin();
    const storagePath = "profile/original-resume.pdf";
    const { error: uploadError } = await supabase.storage
      .from("resumes")
      .upload(storagePath, uploadBytes, { contentType: "application/pdf", upsert: true });
    if (uploadError) throw new Error(`Resume upload failed: ${uploadError.message}`);

    const { error: profileError } = await supabase.from("profile").upsert({
      id: 1,
      resume_text: resumeText,
      resume_json: resumeJson,
      resume_file_url: storagePath,
    });
    if (profileError) throw new Error(`Profile update failed: ${profileError.message}`);

    revalidatePath("/setup");
    return { ok: true, message: `Resume parsed successfully (${totalPages} page${totalPages === 1 ? "" : "s"}).` };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Could not process the resume.",
    };
  }
}
