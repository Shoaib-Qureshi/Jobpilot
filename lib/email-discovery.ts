const PREFERRED_PREFIX = /^(careers?|jobs?|hr|hiring|recruit(ing|ment|er)?|talent)@/i;
const ACCEPTABLE_PREFIX = /^(contact(us)?|hello|info|admin|office|mail|enquir(y|ies))@/i;
const BLOCKED = /(no-?reply|donotreply|example\.|sentry|wixpress|cloudflare|godaddy|@[^@]*\.(png|jpe?g|gif|webp|svg|css|js)$)/i;
const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9][A-Z0-9.-]*\.[A-Z]{2,}\b/gi;

function registrableDomain(host: string): string {
  const parts = host.toLowerCase().replace(/^www\./, "").split(".");
  return parts.slice(-2).join(".");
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

  const pages = ["", "/careers", "/contact", "/contact-us", "/about", "/jobs"];
  const found = new Set<string>();
  for (const page of pages) {
    try {
      const response = await fetch(`${origin}${page}`, {
        headers: {
          Accept: "text/html",
          "User-Agent": "JobPilot/0.1 (+personal job search)",
        },
        redirect: "follow",
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) continue;
      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.includes("text/html")) continue;
      const html = (await response.text()).slice(0, 500_000);
      for (const raw of html.match(EMAIL_PATTERN) ?? []) {
        const email = raw.toLowerCase();
        if (!BLOCKED.test(email)) found.add(email);
      }
      // A hiring-specific address is as good as it gets; stop fetching.
      if ([...found].some((email) => PREFERRED_PREFIX.test(email))) break;
    } catch {
      // Page unreachable — try the next one.
    }
  }

  const companyDomain = registrableDomain(host);
  const rank = (email: string): number => {
    const sameDomain = registrableDomain(email.split("@")[1] ?? "") === companyDomain;
    if (PREFERRED_PREFIX.test(email)) return sameDomain ? 0 : 1;
    if (ACCEPTABLE_PREFIX.test(email)) return sameDomain ? 2 : 99;
    return sameDomain ? 3 : 99; // personal mailbox on their own domain: last resort
  };
  const best = [...found].sort((a, b) => rank(a) - rank(b))[0];
  return best !== undefined && rank(best) < 99 ? best : null;
}
