import { z } from "zod";
import { getSupabaseAdmin } from "./supabase";

export const resumeSchema = z.object({
  summary: z.string().nullable().optional(),
  skills: z.array(z.string()).default([]),
  experience: z.array(z.object({
    company: z.string(),
    title: z.string(),
    start: z.string().nullable().optional(),
    end: z.string().nullable().optional(),
    location: z.string().nullable().optional(),
    bullets: z.array(z.string()).default([]),
  })).default([]),
  education: z.array(z.object({
    school: z.string(),
    degree: z.string().nullable().optional(),
    year: z.string().nullable().optional(),
  })).default([]),
  certifications: z.array(z.string()).default([]),
  links: z.object({
    linkedin: z.string().nullable().optional(),
    github: z.string().nullable().optional(),
    portfolio: z.string().nullable().optional(),
  }).default({}),
});

export type Resume = z.infer<typeof resumeSchema>;

export type Preferences = {
  titles: string[];
  locations: string[];
  remote_only: boolean;
  min_salary: number | null;
  keywords_must: string[];
  keywords_nice: string[];
  exclude: string[];
  sources_enabled: string[];
};

// Freelance search config, kept separate from full-time job preferences.
export type GigPreferences = {
  skills: string[];
  min_budget: number | null;
  engagement: "any" | "fixed" | "hourly";
  exclude: string[];
  sources_enabled: string[];
  match_threshold: number | null; // falls back to profile.match_threshold
  rate_line: string | null; // optional availability/rate line for proposals
};

export type Profile = {
  id: number;
  resume_text: string | null;
  resume_json: Resume | null;
  resume_file_url: string | null;
  preferences: Preferences;
  sender_name: string | null;
  contact_details: {
    email?: string;
    phone?: string;
    location?: string;
    linkedin?: string;
    github?: string;
    portfolio?: string;
  };
  match_threshold: number;
  daily_send_cap: number;
  telegram_chat_id: string | null;
  gmail_email: string | null;
  gmail_refresh_token?: string | null;
  gig_preferences: GigPreferences;
};

export const defaultPreferences: Preferences = {
  titles: [],
  locations: [],
  remote_only: false,
  min_salary: null,
  keywords_must: [],
  keywords_nice: [],
  exclude: [],
  sources_enabled: ["adzuna", "remotive"],
};

export const defaultGigPreferences: GigPreferences = {
  skills: [],
  min_budget: null,
  engagement: "any",
  exclude: [],
  sources_enabled: ["reddit"],
  match_threshold: null,
  rate_line: null,
};

export async function loadProfile(): Promise<Profile | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("profile")
    .select("id,resume_text,resume_json,resume_file_url,preferences,gig_preferences,sender_name,contact_details,match_threshold,daily_send_cap,telegram_chat_id,gmail_email")
    .eq("id", 1)
    .maybeSingle();

  if (error) throw new Error(`Could not load profile: ${error.message}`);
  return data as Profile | null;
}
