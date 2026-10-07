import { getSupabaseAdmin } from "./supabase";

// careers@, jobs-us@, talent.acquisition@, recruiting@, hr.india@ — but not hrvoje@.
const PREFERRED_PREFIX = /^(careers?|jobs?|hiring|recruit|talent|apply|applications?|resumes?)[\w.-]*@|^hr([._-][\w.-]*)?@/i;
const ACCEPTABLE_PREFIX = /^(contact(us)?|hello|info|admin|office|mail|enquir(y|ies))@/i;
const BLOCKED = /(no-?reply|donotreply|example\.|sentry|wixpress|cloudflare|godaddy|@[^@]*\.(png|jpe?g|gif|webp|svg|css|js)$)/i;
const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9][A-Z0-9.-]*\.[A-Z]{2,}\b/gi;

// Apply links on these hosts belong to a job board / ATS, not the employer.
const AGGREGATOR_HOST = /(linkedin|indeed|glassdoor|ziprecruiter|adzuna|jooble|remotive|remoteok|ycombinator|reddit|upwork|freelancer|google|greenhouse|lever|workable|ashbyhq|bamboohr|smartrecruiters|jobvite|myworkdayjobs|icims|recruitee|breezy|applytojob|rippling|dover|wellfound|angel)\./i;

function registrableDomain(host: string): string {
  const parts = host.toLowerCase().replace(/^www\./, "").split(".");
  return parts.slice(-2).join(".");
}

/** The employer's own site: the listed one, else the apply link when it isn't a job board. */
export function companyWebsite(job: { employer_website?: string | null; apply_url: string }): string | null {
  if (job.employer_website) return job.employer_website;
  try {
    const url = new URL(job.apply_url);
    return AGGREGATOR_HOST.test(url.hostname) ? null : url.origin;
  } catch {
    return null;
  }
}

// "Acme Corp Ltd." → "acmecorp": legal suffixes and punctuation don't identify a company.
function normalizeName(name: string): string {
  return name.toLowerCase()
    .replace(/\b(inc|llc|ltd|limited|corp|corporation|co|gmbh|pvt|private|plc|sa|ag|bv)\b/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * Company name → website via Context.dev brand search (1 credit). The index is
 * fuzzy ("Fig" → Figma), so only an exact normalized-name match is trusted;
 * among several, the exact-case one wins (RealResponse → .com, not .com.au).
 */
export async function resolveCompanyWebsite(company: string): Promise<string | null> {
  const key = process.env.CONTEXT_DEV_API_KEY;
  const wanted = normalizeName(company);
  if (!key || wanted.length < 3 || /unknown|confidential|^hnuser/.test(wanted)) return null;
  try {
    const params = new URLSearchParams({ query: company.slice(0, 100) });
    const response = await fetch(`https://api.context.dev/v1/brand/search?${params}`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const payload = await response.json() as { results?: Array<{ name: string; domain: string }> };
    const matches = (payload.results ?? []).filter((brand) => normalizeName(brand.name) === wanted);
    const best = matches.find((brand) => brand.name === company) ?? matches[0];
    return best ? `https://${best.domain}` : null;
  } catch {
    return null;
  }
}

/**
 * Rendered HTML of a page, or null if unreachable / not HTML.
 * With CONTEXT_DEV_API_KEY set, Context.dev does the fetch (JS rendering +
 * anti-bot, 1 credit/page, 1,000 free/month); any failure there falls back
 * to a plain fetch so discovery never gets worse than before.
 */
async function fetchPageHtml(url: string): Promise<string | null> {
  const key = process.env.CONTEXT_DEV_API_KEY;
  if (key) {
    try {
      const response = await fetch("https://api.context.dev/v1/web/scrape", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ url, formats: { html: true } }),
        signal: AbortSignal.timeout(20_000),
      });
      const payload = await response.json() as { html?: { success?: boolean; data?: string } };
      if (response.ok && payload.html?.success && payload.html.data) {
        return payload.html.data.slice(0, 2_000_000);
      }
    } catch {
      // Credits spent / timeout — plain fetch below.
    }
  }
  try {
    const response = await fetch(url, {
      headers: { Accept: "text/html", "User-Agent": "JobPilot/0.1 (+personal job search)" },
      redirect: "follow",
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok || !(response.headers.get("content-type") ?? "").includes("text/html")) return null;
    return (await response.text()).slice(0, 2_000_000);
  } catch {
    return null;
  }
}

/**
 * Hunter.io domain search (free tier: 60 req/month) — only hiring/contact
 * role addresses (careers@, jobs@, hello@…); billing@/support@ and people
 * are dropped so an application never lands in the wrong inbox.
 */
async function hunterGenericEmails(domain: string): Promise<string[]> {
  const key = process.env.HUNTER_API_KEY;
  if (!key) return [];
  try {
    const params = new URLSearchParams({ domain, type: "generic", limit: "10", api_key: key });
    const response = await fetch(`https://api.hunter.io/v2/domain-search?${params}`, {
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return []; // 429 = monthly quota spent; just fall through
    const payload = await response.json() as { data?: { emails?: Array<{ value: string; confidence: number }> } };
    return (payload.data?.emails ?? [])
      .filter((email) => email.confidence >= 50)
      .map((email) => email.value.toLowerCase())
      .filter((value) => PREFERRED_PREFIX.test(value) || ACCEPTABLE_PREFIX.test(value));
  } catch {
    return [];
  }
}

/**
 * Looks for a hiring email the company itself publishes on its website.
 * Only returns addresses actually found on their pages — never guesses.
 * Ranking: hiring-specific prefixes first, then generic contact prefixes on
 * the company's own domain. Generic prefixes on foreign domains are rejected.
 */
export async function discoverHiringEmail(
  website: string | null | undefined,
): Promise<string | null> {
  if (!website) return null;
  let origin: string;
  let host: string;
  try {
    const url = new URL(website.startsWith("http") ? website : `https://${website}`);
    origin = url.origin;
    host = url.hostname;
  } catch {
    return null;
  }

  const pages = ["", "/careers", "/jobs", "/contact", "/contact-us"];
  const found = new Set<string>();
  for (const page of pages) {
    const html = await fetchPageHtml(`${origin}${page}`);
    if (!html) continue;
    for (const raw of html.match(EMAIL_PATTERN) ?? []) {
      const email = raw.toLowerCase();
      if (!BLOCKED.test(email)) found.add(email);
    }
    // A hiring-specific address is as good as it gets; stop fetching.
    if ([...found].some((email) => PREFERRED_PREFIX.test(email))) break;
  }

  const companyDomain = registrableDomain(host);
  if (!found.size) {
    for (const email of await hunterGenericEmails(companyDomain)) found.add(email);
  }
  const rank = (email: string): number => {
    const sameDomain = registrableDomain(email.split("@")[1] ?? "") === companyDomain;
    if (PREFERRED_PREFIX.test(email)) return sameDomain ? 0 : 1;
    if (ACCEPTABLE_PREFIX.test(email)) return sameDomain ? 2 : 99;
    return sameDomain ? 3 : 99; // personal mailbox on their own domain: last resort
  };
  const best = [...found].sort((a, b) => rank(a) - rank(b))[0];
  return best !== undefined && rank(best) < 99 ? best : null;
}

/**
 * Scan-time pass over fresh portal matches: find a hiring email now so the
 * Telegram card is labelled ✉️ honestly and Approve goes straight to a draft.
 * Returns how many matches were upgraded to email-apply.
 */
export async function enrichMatchEmails(matchIds: string[], limit = 10): Promise<number> {
  if (!matchIds.length) return 0;
  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from("matches")
    .select("id,job_id,jobs(company,apply_email,apply_url,employer_website)")
    .in("id", matchIds)
    .eq("apply_kind", "portal")
    .order("score", { ascending: false })
    .limit(limit);
  const candidates = (data ?? []).map((row) => ({
    ...row,
    job: row.jobs as unknown as { company: string; apply_email: string | null; apply_url: string; employer_website: string | null },
  })).filter((row) => !row.job.apply_email);

  // ponytail: ≤10 companies/run × (1 lookup + ≤5 pages) keeps Context.dev's
  // 1,000 free credits/month; raise the cap if the plan grows.
  const results = await Promise.all(candidates.map(async (row) => {
    const website = companyWebsite(row.job) ?? await resolveCompanyWebsite(row.job.company);
    if (!website) return false;
    if (!row.job.employer_website) {
      await supabase.from("jobs").update({ employer_website: website }).eq("id", row.job_id);
    }
    const email = await discoverHiringEmail(website);
    if (!email) return false;
    await supabase.from("jobs").update({ apply_email: email }).eq("id", row.job_id);
    await supabase.from("matches").update({ apply_kind: "email" }).eq("id", row.id);
    return true;
  }));
  return results.filter(Boolean).length;
}
