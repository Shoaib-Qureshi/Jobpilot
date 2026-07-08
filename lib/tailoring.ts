import { z } from "zod";
import { requestOpenRouterJson } from "./openrouter";
import { type Profile, type Resume, resumeSchema } from "./profile";
import { getSupabaseAdmin } from "./supabase";

const coverLetterSchema = z.object({
  subject: z.string().trim().min(5).max(180),
  body: z.string().trim().min(300).max(2500).refine((body) => {
    const words = body.split(/\s+/).filter(Boolean).length;
    return words >= 150 && words <= 220;
  }, "Cover letter must contain 150–220 words"),
});

function formattedEmailBody(profile: Profile, generated: string): string {
  const cleaned = generated
    .replace(/^Dear [^,\n]+,\s*/i, "")
    .replace(/\s*(Sincerely|Best regards|Kind regards),?[\s\S]*$/i, "")
    .trim();
  const paragraphs = cleaned
    .split(/\n{2,}/)
    .map((paragraph) => paragraph
      .split(/(?<=[.!?])\s+/)
      .filter((sentence) => !/\bAI\b|artificial intelligence|AI integration/i.test(sentence))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim())
    .filter(Boolean);
  const contact = profile.contact_details;
  const signature = [
    "Best regards,",
    profile.sender_name ?? "Candidate",
    contact.email,
    contact.phone,
    contact.portfolio ? `Portfolio: ${contact.portfolio}` : null,
    contact.linkedin ? `LinkedIn: ${contact.linkedin}` : null,
  ].filter(Boolean).join("\n");
  return `Dear Hiring Team,\n\n${paragraphs.join("\n\n")}\n\n${signature}`;
}

function buildApplicationEmail(
  profile: Profile,
  resume: Resume,
  job: { title: string; company: string },
) {
  const safeSkills = resume.skills
    .filter((skill) => !/\bAI\b|artificial intelligence/i.test(skill))
    .slice(0, 8);
  const primaryRole = resume.experience[0];
  const safeBullet = primaryRole?.bullets.find(
    (bullet) => !/\bAI\b|artificial intelligence|AI integration/i.test(bullet),
  );
  const experienceLine = primaryRole
    ? `In my role as ${primaryRole.title} at ${primaryRole.company}, I have worked on ${safeBullet
      ? safeBullet.charAt(0).toLowerCase() + safeBullet.slice(1).replace(/[.!?]+$/, "")
      : "building and maintaining reliable, user-focused web solutions"}.`
    : "My background includes building and maintaining reliable, user-focused web solutions.";
  const skillsLine = safeSkills.length
    ? `My hands-on experience includes ${safeSkills.join(", ")}.`
    : "";
  const body = [
    `Dear Hiring Team,`,
    `I am writing to apply for the ${job.title} position at ${job.company}. My professional background aligns well with frontend development, responsive implementation, and dependable delivery across web projects.`,
    `${experienceLine} ${skillsLine}`.trim(),
    `I would welcome the opportunity to discuss how my experience can contribute to your team. Thank you for your time and consideration.`,
    [
      "Best regards,",
      profile.sender_name ?? "Candidate",
      profile.contact_details.email,
      profile.contact_details.phone,
      profile.contact_details.portfolio
        ? `Portfolio: ${profile.contact_details.portfolio}`
        : null,
      profile.contact_details.linkedin
        ? `LinkedIn: ${profile.contact_details.linkedin}`
        : null,
    ].filter(Boolean).join("\n"),
  ].join("\n\n");
  return {
    subject: `Application for ${job.title} — ${profile.sender_name ?? "Candidate"}`,
    body,
  };
}

// Freelance proposal (deterministic, like buildApplicationEmail) — reads as a
// bid, not a formal cover letter. rateLine is the optional availability/rate.
function buildProposal(
  profile: Profile,
  resume: Resume,
  gig: { title: string; company: string },
  rateLine: string | null,
) {
  const safeSkills = resume.skills
    .filter((skill) => !/\bAI\b|artificial intelligence/i.test(skill))
    .slice(0, 8);
  const primaryRole = resume.experience[0];
  const proofBullet = primaryRole?.bullets.find(
    (bullet) => !/\bAI\b|artificial intelligence|AI integration/i.test(bullet),
  );
  const proofLine = primaryRole
    ? `As ${primaryRole.title} at ${primaryRole.company}, I ${proofBullet
      ? (proofBullet.charAt(0).toLowerCase() + proofBullet.slice(1)).replace(/[.!?]+$/, "")
      : "delivered reliable, user-focused web work"}.`
    : "I have delivered reliable, user-focused web work across several projects.";
  const skillsLine = safeSkills.length
    ? `Directly relevant here: ${safeSkills.join(", ")}.`
    : "";
  const contact = profile.contact_details;
  const body = [
    `Hi,`,
    `I'd like to help with "${gig.title}". It lines up closely with what I do, and I can start promptly.`,
    `${proofLine} ${skillsLine}`.trim(),
    `I'd approach this by clarifying the exact scope first, then delivering in small, reviewable milestones so you always see progress.`,
    rateLine ? rateLine : null,
    `Happy to share relevant work samples${contact.portfolio ? ` (${contact.portfolio})` : ""}. Looking forward to discussing the details.`,
    [
      profile.sender_name ?? "Freelancer",
      contact.email,
      contact.phone,
      contact.portfolio ? `Portfolio: ${contact.portfolio}` : null,
    ].filter(Boolean).join("\n"),
  ].filter(Boolean).join("\n\n");
  return {
    subject: `Proposal — ${gig.title}`,
    body,
  };
}

function canonical(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function enforceTruthfulTailoring(base: Resume, tailored: Resume): Resume {
  if (base.experience.length !== tailored.experience.length) {
    throw new Error("Tailoring guard rejected changed employment history");
  }
  const availableRoles = [...base.experience];
  const experience = tailored.experience.map((role) => {
    const index = availableRoles.findIndex((baseRole) =>
      canonical(baseRole.company) === canonical(role.company) &&
      canonical(baseRole.title) === canonical(role.title));
    if (index < 0) throw new Error("Tailoring guard rejected an invented or changed role");
    const original = availableRoles.splice(index, 1)[0];
    return { ...original, bullets: role.bullets };
  });
  const skillsByName = new Map(base.skills.map((skill) => [canonical(skill), skill]));
  const reorderedSkills = tailored.skills
    .map((skill) => skillsByName.get(canonical(skill)))
    .filter((skill): skill is string => Boolean(skill));
  const usedSkills = new Set(reorderedSkills.map(canonical));
  const skills = [
    ...reorderedSkills,
    ...base.skills.filter((skill) => !usedSkills.has(canonical(skill))),
  ];
  return {
    ...tailored,
    skills,
    experience,
    education: base.education,
    certifications: base.certifications,
    links: base.links,
  };
}

async function tailorResume(base: Resume, description: string): Promise<Resume> {
  const output = await requestOpenRouterJson(
    `Tailor a resume to the target job without fabricating anything. You may reorder existing skills and roles, rephrase existing bullets where truthful, and tighten the summary. Keep exactly the same employers, job titles, dates, education, certifications, and skill set. Never add tools, metrics, achievements, seniority, or facts. Return only JSON matching the supplied resume schema.`,
    `BASE_RESUME:\n${JSON.stringify(base)}\n\nJOB_DESCRIPTION:\n${description.slice(0, 8000)}`,
  );
  return enforceTruthfulTailoring(base, resumeSchema.parse(output));
}

async function writeCoverLetter(
  profile: Profile,
  resume: Resume,
  job: { title: string; company: string; description: string },
) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const output = await requestOpenRouterJson(
      `Write the core of a concise, specific application email in 150–220 words and exactly three short paragraphs. Do not include a greeting, sign-off, signature, phone, email, or portfolio; the application adds those deterministically. Use only facts from the resume. Reference two or three relevant real points and naturally name the role and company. Never mention AI, AI integration, artificial intelligence, this prompt, testing, or generated content. Never fabricate achievements. Avoid clichés, flattery, and emojis. Return only JSON: {"subject":"string","body":"string"}.${attempt ? " The previous draft violated the word limit; rewrite it to 170–190 words." : ""}`,
      `CANDIDATE:\n${JSON.stringify({ name: profile.sender_name, contact: profile.contact_details })}\n\nRESUME:\n${JSON.stringify(resume)}\n\nJOB:\n${JSON.stringify(job)}`,
    );
    try {
      return coverLetterSchema.parse(output);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

export async function generateTailoredApplication(matchId: string) {
  const supabase = getSupabaseAdmin();
  try {
    const [profile, matchResult] = await Promise.all([
      supabase
        .from("profile")
        .select("id,resume_text,resume_json,resume_file_url,preferences,gig_preferences,sender_name,contact_details,match_threshold,daily_send_cap,telegram_chat_id")
        .eq("id", 1)
        .single(),
      supabase
        .from("matches")
        .select("id,status,jobs(title,company,description,kind)")
        .eq("id", matchId)
        .single(),
    ]);
    if (profile.error || !profile.data?.resume_json) throw new Error("Base resume is unavailable");
    if (matchResult.error || !matchResult.data) throw new Error("Match is unavailable");

    const typedProfile = profile.data as Profile;
    const baseResume = resumeSchema.parse(profile.data.resume_json);
    const job = matchResult.data.jobs as unknown as {
      title: string;
      company: string;
      description: string;
      kind: "job" | "gig";
    };
    // Gigs get a freelance proposal; jobs get a cover letter. Both are stored in
    // cover_letter_text so delivery is identical.
    const coverLetter = job.kind === "gig"
      ? buildProposal(typedProfile, baseResume, job, typedProfile.gig_preferences?.rate_line ?? null)
      : buildApplicationEmail(typedProfile, baseResume, job);
    const path = typedProfile.resume_file_url;
    if (!path) throw new Error("Original uploaded resume is unavailable");

    const { error: updateError } = await supabase
      .from("matches")
      .update({
        tailored_resume_url: null,
        cover_letter_text: coverLetter.body,
        error: null,
      })
      .eq("id", matchId);
    if (updateError) throw new Error(`Match update failed: ${updateError.message}`);
    return { path, coverLetter };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Tailoring failed";
    await supabase
      .from("matches")
      .update({ status: "error", error: message })
      .eq("id", matchId);
    throw error;
  }
}
