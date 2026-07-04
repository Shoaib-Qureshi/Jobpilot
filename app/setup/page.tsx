import { cookies } from "next/headers";
import { isValidSession, SESSION_COOKIE } from "@/lib/session";
import { loadProfile } from "@/lib/profile";
import { unlockSetup } from "./actions";
import { SetupForms } from "./setup-forms";

type SetupPageProps = {
  searchParams: Promise<{ error?: string; gmail?: string; detail?: string }>;
};

export default async function SetupPage({ searchParams }: SetupPageProps) {
  const store = await cookies();
  const unlocked = isValidSession(store.get(SESSION_COOKIE)?.value);
  const { error, gmail, detail } = await searchParams;

  if (!unlocked) {
    return (
      <main className="page centered">
        <section className="card setup">
          <span className="eyebrow">PRIVATE SETUP</span>
          <h1>Let&apos;s unlock JobPilot.</h1>
          <p>This page controls your resume and connected accounts.</p>
          <form action={unlockSetup}>
            <label className="field">
              <span>Password</span>
              <input autoComplete="current-password" autoFocus name="password" required type="password" />
            </label>
            {error === "password" && <p className="error">That password did not match.</p>}
            {error === "configuration" && <p className="error">APP_PASSWORD is not configured.</p>}
            <button className="button" type="submit">Continue</button>
          </form>
        </section>
      </main>
    );
  }

  let profile = null;
  let configurationError = "";
  try {
    profile = await loadProfile();
  } catch (error) {
    configurationError = error instanceof Error ? error.message : "Could not connect to Supabase.";
  }

  return (
    <main className="page setup-page">
      <header className="setup-header">
        <span className="eyebrow">JOBPILOT · PRIVATE SETUP</span>
        <h1>Build the search around you.</h1>
        <p>Your original résumé remains the source of truth for every future match and tailored document.</p>
      </header>
      {configurationError ? (
        <section className="setup-panel config-error">
          <h2>Supabase connection needed</h2>
          <p>{configurationError}</p>
          <p>Copy <code>.env.example</code> to <code>.env.local</code>, add the Supabase values, and apply <code>supabase/schema.sql</code>.</p>
        </section>
      ) : (
        <SetupForms
          profile={profile}
          telegramLinkCode={process.env.TELEGRAM_LINK_CODE ?? ""}
          gmailStatus={gmail}
          gmailDetail={detail}
        />
      )}
    </main>
  );
}
