import { saveGmailDraft, sendApplicationMail, sentToday } from "./gmail";
import { getSupabaseAdmin } from "./supabase";
import { sendDocument, sendText } from "./telegram";

type DeliveryContext = {
  matchId: string;
  coverLetter: string;
  job: {
    title: string;
    company: string;
    apply_email: string | null;
    apply_url: string;
    kind: "job" | "gig";
  };
  profile: {
    gmail_email: string | null;
    gmail_refresh_token: string | null;
    telegram_chat_id: string | null;
    daily_send_cap: number;
    sender_name: string | null;
  };
  pdf: Uint8Array;
};

async function loadDeliveryContext(matchId: string): Promise<DeliveryContext> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("matches")
    .select("id,apply_kind,cover_letter_text,jobs(title,company,apply_email,apply_url,kind)")
    .eq("id", matchId)
    .single();
  if (error || !data) throw new Error(`Could not load delivery data: ${error?.message}`);
  if (!data.cover_letter_text) throw new Error("Application email is missing");
  const { data: profile, error: profileError } = await supabase
    .from("profile")
    .select("gmail_email,gmail_refresh_token,telegram_chat_id,daily_send_cap,resume_file_url,sender_name")
    .eq("id", 1)
    .single();
  if (profileError || !profile) throw new Error("Profile delivery settings are unavailable");
  if (!profile.resume_file_url) throw new Error("Original uploaded resume is unavailable");
  const { data: pdfBlob, error: downloadError } = await supabase.storage
    .from("resumes")
    .download(profile.resume_file_url);
  if (downloadError) throw new Error(`Could not download original resume: ${downloadError.message}`);
  return {
    matchId,
    coverLetter: data.cover_letter_text,
    job: data.jobs as unknown as DeliveryContext["job"],
    profile,
    pdf: new Uint8Array(await pdfBlob.arrayBuffer()),
  };
}

export function applicationSubject(jobTitle: string, senderName: string | null): string {
  return `Application for ${jobTitle} — ${senderName ?? "Candidate"}`;
}

function resumeFilename(senderName: string | null): string {
  return `${(senderName ?? "Candidate").trim().replace(/[^\w-]+/g, "-")}-Resume.pdf`;
}

/** Portal jobs/gigs (no email): resume + cover letter/proposal to Telegram for manual apply. */
export async function deliverPortal(matchId: string) {
  const supabase = getSupabaseAdmin();
  const { coverLetter, job, profile, pdf } = await loadDeliveryContext(matchId);
  if (!profile.telegram_chat_id) throw new Error("Telegram is not linked");
  const docLabel = job.kind === "gig" ? "Proposal" : "Cover letter";
  await sendDocument(
    profile.telegram_chat_id,
    pdf,
    resumeFilename(profile.sender_name),
    `Résumé for ${job.title} @ ${job.company}`,
  );
  await sendText(
    profile.telegram_chat_id,
    `${docLabel}\n\n${coverLetter}\n\n${job.kind === "gig" ? "Bid here" : "Apply"}: ${job.apply_url}`,
  );
  const { error } = await supabase
    .from("matches")
    .update({ status: "applied_manual" })
    .eq("id", matchId);
  if (error) throw new Error(error.message);
  return { kind: "portal" as const };
}

/**
 * Saves the application into the user's Gmail Drafts (recipient prefilled,
 * resume attached) so they can edit and send it from Gmail themselves.
 */
export async function saveApplicationDraft(matchId: string) {
  const supabase = getSupabaseAdmin();
  const { coverLetter, job, profile, pdf } = await loadDeliveryContext(matchId);
  const overrideTo = process.env.APPLICATION_EMAIL_OVERRIDE?.trim();
  const recipient = overrideTo || job.apply_email;
  if (!recipient) throw new Error("Draft has no recipient address");
  if (!profile.gmail_email) throw new Error("Gmail sender address is not configured");
  await saveGmailDraft({
    from: profile.gmail_email,
    to: recipient,
    subject: applicationSubject(job.title, profile.sender_name),
    body: coverLetter,
    pdf,
    filename: resumeFilename(profile.sender_name),
  });
  const { error } = await supabase
    .from("matches")
    .update({ status: "drafted" })
    .eq("id", matchId);
  if (error) throw new Error(error.message);
  return { to: recipient };
}

/**
 * Email jobs: called only after the user confirms the previewed draft.
 * When APPLICATION_EMAIL_OVERRIDE is set (safe mode), the mail goes to that
 * address instead of the employer, with the real target noted in the subject.
 */
export async function sendApplicationEmail(matchId: string) {
  const supabase = getSupabaseAdmin();
  const { coverLetter, job, profile, pdf } = await loadDeliveryContext(matchId);

  const overrideTo = process.env.APPLICATION_EMAIL_OVERRIDE?.trim();
  if (!job.apply_email && !overrideTo) {
    throw new Error("Email application has no recipient address");
  }
  const recipient = overrideTo || job.apply_email!;
  const baseSubject = applicationSubject(job.title, profile.sender_name);
  // Test sends keep the subject clean; the real target is shown in the
  // Telegram preview, not crammed into the subject line.
  const subject = overrideTo ? `[TEST] ${baseSubject}` : baseSubject;

  if (!profile.gmail_email) throw new Error("Gmail sender address is not configured");
  if (await sentToday() >= profile.daily_send_cap) {
    throw new Error("Daily Gmail send cap reached");
  }

  const messageId = await sendApplicationMail({
    from: profile.gmail_email,
    to: recipient,
    subject,
    body: coverLetter,
    pdf,
    filename: resumeFilename(profile.sender_name),
    refreshToken: profile.gmail_refresh_token,
  });

  const { error: applicationError } = await supabase.from("applications").insert({
    match_id: matchId,
    to: recipient,
    subject,
    body: coverLetter,
    gmail_msg_id: messageId,
  });
  if (applicationError) throw new Error(`Could not log application: ${applicationError.message}`);
  const { error: updateError } = await supabase
    .from("matches")
    .update({ status: "applied_email" })
    .eq("id", matchId);
  if (updateError) throw new Error(updateError.message);
  return { kind: "email" as const, to: recipient };
}
