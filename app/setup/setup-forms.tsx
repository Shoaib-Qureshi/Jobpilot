"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import type { Profile } from "@/lib/profile";
import {
  saveGigPreferences,
  saveProfile,
  uploadResume,
} from "./profile-actions";
import type { ActionState } from "./profile-actions";

const initialActionState: ActionState = { ok: false, message: "" };

const sourceOptions = [
  ["adzuna", "Adzuna"],
  ["remotive", "Remotive"],
  ["remoteok", "RemoteOK"],
  ["jooble", "Jooble"],
  ["jsearch", "JSearch"],
  ["hn", "HN Who is hiring"],
] as const;

const gigSourceOptions = [
  ["freelancer", "Freelancer.com (needs token)"],
  ["reddit", "Reddit r/forhire (needs app)"],
  ["upwork", "Upwork (needs token)"],
  ["rapidupwork", "RapidAPI Upwork (needs key)"],
] as const;

function Feedback({ state }: { state: typeof initialActionState }) {
  if (!state.message) return null;
  return <p className={state.ok ? "success" : "error"}>{state.message}</p>;
}

function SubmitButton({ label, pendingLabel }: { label: string; pendingLabel: string }) {
  const { pending } = useFormStatus();
  return <button className="button" disabled={pending} type="submit">{pending ? pendingLabel : label}</button>;
}

export function SetupForms({
  profile,
  telegramLinkCode,
  gmailStatus,
  gmailDetail,
}: {
  profile: Profile | null;
  telegramLinkCode: string;
  gmailStatus?: string;
  gmailDetail?: string;
}) {
  const [resumeState, resumeAction] = useActionState(uploadResume, initialActionState);
  const [profileState, profileAction] = useActionState(saveProfile, initialActionState);
  const [gigState, gigAction] = useActionState(saveGigPreferences, initialActionState);
  const preferences = profile?.preferences;
  const gig = profile?.gig_preferences;
  const contact = profile?.contact_details ?? {};
  const csv = (values?: string[]) => values?.join(", ") ?? "";

  return (
    <div className="setup-grid">
      <section className="setup-panel">
        <div className="panel-heading">
          <span className="step-number">01</span>
          <div><h2>Source resume</h2><p>PDF only, up to 10 MB. Parsing never invents details.</p></div>
        </div>
        {profile?.resume_json && (
          <div className="resume-status">
            <strong>Resume ready</strong>
            <span>{profile.resume_json.skills.length} skills · {profile.resume_json.experience.length} roles extracted</span>
          </div>
        )}
        <form action={resumeAction}>
          <label className="upload-field">
            <span>Choose resume PDF</span>
            <input accept="application/pdf,.pdf" name="resume" required type="file" />
          </label>
          <Feedback state={resumeState} />
          <SubmitButton label={profile?.resume_json ? "Replace and parse" : "Upload and parse"} pendingLabel="Parsing…" />
        </form>
      </section>

      <section className="setup-panel">
        <div className="panel-heading">
          <span className="step-number">02</span>
          <div><h2>Profile and search</h2><p>Comma-separate multiple titles, locations, or keywords.</p></div>
        </div>
        <form action={profileAction} className="profile-form">
          <div className="form-grid two">
            <label className="field"><span>Your name</span><input defaultValue={profile?.sender_name ?? ""} name="sender_name" required /></label>
            <label className="field"><span>Email</span><input defaultValue={contact.email ?? ""} name="email" type="email" /></label>
            <label className="field"><span>Phone</span><input defaultValue={contact.phone ?? ""} name="phone" /></label>
            <label className="field"><span>Your location</span><input defaultValue={contact.location ?? ""} name="location" /></label>
          </div>
          <div className="form-grid three">
            <label className="field"><span>LinkedIn</span><input defaultValue={contact.linkedin ?? ""} name="linkedin" /></label>
            <label className="field"><span>GitHub</span><input defaultValue={contact.github ?? ""} name="github" /></label>
            <label className="field"><span>Portfolio</span><input defaultValue={contact.portfolio ?? ""} name="portfolio" /></label>
          </div>
          <label className="field"><span>Target titles</span><input defaultValue={csv(preferences?.titles)} name="titles" placeholder="Backend Engineer, Node.js Developer" required /></label>
          <div className="form-grid two">
            <label className="field"><span>Locations</span><input defaultValue={csv(preferences?.locations)} name="locations" placeholder="Remote, Bengaluru" /></label>
            <label className="field"><span>Minimum salary</span><input defaultValue={preferences?.min_salary ?? ""} min="0" name="min_salary" type="number" /></label>
          </div>
          <label className="check"><input defaultChecked={preferences?.remote_only ?? false} name="remote_only" type="checkbox" /><span>Remote roles only</span></label>
          <div className="form-grid three">
            <label className="field"><span>Must-have keywords</span><input defaultValue={csv(preferences?.keywords_must)} name="keywords_must" /></label>
            <label className="field"><span>Nice-to-have keywords</span><input defaultValue={csv(preferences?.keywords_nice)} name="keywords_nice" /></label>
            <label className="field"><span>Exclude terms</span><input defaultValue={csv(preferences?.exclude)} name="exclude" /></label>
          </div>
          <fieldset>
            <legend>Job sources</legend>
            <div className="checks">
              {sourceOptions.map(([value, label]) => (
                <label className="check" key={value}>
                  <input defaultChecked={(preferences?.sources_enabled ?? ["adzuna", "remotive"]).includes(value)} name="sources_enabled" type="checkbox" value={value} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="form-grid two">
            <label className="field"><span>Match threshold (0–100)</span><input defaultValue={profile?.match_threshold ?? 70} max="100" min="0" name="match_threshold" required type="number" /></label>
            <label className="field"><span>Daily email cap</span><input defaultValue={profile?.daily_send_cap ?? 15} max="100" min="0" name="daily_send_cap" required type="number" /></label>
          </div>
          <Feedback state={profileState} />
          <SubmitButton label="Save profile" pendingLabel="Saving…" />
        </form>
      </section>

      <section className="setup-panel">
        <div className="panel-heading">
          <span className="step-number">03</span>
          <div><h2>Freelance gigs</h2><p>Separate skills and budget for freelance hunts. Send /gigs in Telegram to run on demand.</p></div>
        </div>
        <form action={gigAction} className="profile-form">
          <label className="field"><span>Freelance skills</span><input defaultValue={csv(gig?.skills)} name="skills" placeholder="WordPress, React, Landing pages" /></label>
          <div className="form-grid two">
            <label className="field"><span>Minimum budget</span><input defaultValue={gig?.min_budget ?? ""} min="0" name="min_budget" type="number" /></label>
            <label className="field"><span>Engagement</span>
              <select defaultValue={gig?.engagement ?? "any"} name="engagement">
                <option value="any">Any</option>
                <option value="fixed">Fixed price</option>
                <option value="hourly">Hourly</option>
              </select>
            </label>
          </div>
          <label className="field"><span>Exclude terms</span><input defaultValue={csv(gig?.exclude)} name="gig_exclude" placeholder="contest, unpaid" /></label>
          <label className="field"><span>Rate / availability line (added to proposals)</span><input defaultValue={gig?.rate_line ?? ""} name="rate_line" placeholder="Available ~20 hrs/week; typical rate ₹1,500/hr." /></label>
          <fieldset>
            <legend>Gig sources</legend>
            <div className="checks">
              {gigSourceOptions.map(([value, label]) => (
                <label className="check" key={value}>
                  <input defaultChecked={(gig?.sources_enabled ?? ["reddit"]).includes(value)} name="gig_sources_enabled" type="checkbox" value={value} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="field"><span>Gig match threshold (blank = use job threshold)</span><input defaultValue={gig?.match_threshold ?? ""} max="100" min="0" name="gig_match_threshold" type="number" /></label>
          <Feedback state={gigState} />
          <SubmitButton label="Save freelance preferences" pendingLabel="Saving…" />
        </form>
      </section>

      <section className="setup-panel">
        <div className="panel-heading">
          <span className="step-number">04</span>
          <div><h2>Telegram approvals</h2><p>Link your private chat to receive matches and use Approve/Reject buttons.</p></div>
        </div>
        {profile?.telegram_chat_id ? (
          <div className="resume-status">
            <strong>Telegram linked</strong>
            <span>Chat ending in {profile.telegram_chat_id.slice(-4)}</span>
          </div>
        ) : telegramLinkCode ? (
          <div className="link-instructions">
            <p>After the deployed webhook is registered, open your bot and send:</p>
            <code>/start {telegramLinkCode}</code>
          </div>
        ) : (
          <p className="error">Add TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, and TELEGRAM_LINK_CODE to .env.local.</p>
        )}
      </section>

      <section className="setup-panel">
        <div className="panel-heading">
          <span className="step-number">05</span>
          <div><h2>Gmail delivery</h2><p>Send approved email applications from your own Gmail account.</p></div>
        </div>
        {profile?.gmail_email ? (
          <div className="resume-status">
            <strong>Gmail connected</strong>
            <span>{profile.gmail_email}</span>
          </div>
        ) : (
          <a className="button" href="/api/auth/google">Connect Gmail</a>
        )}
        {gmailStatus === "connected" && <p className="success">Gmail connected successfully.</p>}
        {gmailStatus === "error" && <p className="error">Gmail connection failed: {gmailDetail ?? "Unknown error"}</p>}
        {gmailStatus === "denied" && <p className="error">Google permission was not granted.</p>}
      </section>
    </div>
  );
}
