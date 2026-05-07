import { NextResponse, type NextRequest } from "next/server";
import createIntlMiddleware from "next-intl/middleware";
import { routing } from "./i18n/routing";

const STRICT_CONSENT_COUNTRIES = new Set([
  "AT",
  "BE",
  "BG",
  "HR",
  "CY",
  "CZ",
  "DK",
  "EE",
  "FI",
  "FR",
  "DE",
  "GR",
  "HU",
  "IE",
  "IT",
  "LV",
  "LT",
  "LU",
  "MT",
  "NL",
  "PL",
  "PT",
  "RO",
  "SK",
  "SI",
  "ES",
  "SE",
  "IS",
  "LI",
  "NO",
  "GB",
  "CH",
]);

const COOKIE_NAME = "sg-consent-default";
const ONE_WEEK_SECONDS = 60 * 60 * 24 * 7;

const intlMiddleware = createIntlMiddleware(routing);

export function middleware(req: NextRequest): NextResponse {
  // Decision 3b: /zh/admin (or any /<locale>/admin*) → 308 redirect to /admin
  // (admin is not localized).
  const url = req.nextUrl;
  const pathname = url.pathname;
  for (const locale of routing.locales) {
    const prefix = `/${locale}/admin`;
    if (pathname === `/${locale}/admin` || pathname.startsWith(`${prefix}/`)) {
      const stripped = pathname.replace(`/${locale}`, "") || "/admin";
      return NextResponse.redirect(new URL(stripped + url.search, url), 308);
    }
  }

  // 1) intl middleware — handles locale routing for non-admin paths.
  const intlRes = intlMiddleware(req);

  // 2) consent cookie — copied onto whatever response intl produced.
  const country = (
    req.headers.get("cf-ipcountry") ??
    req.headers.get("x-vercel-ip-country") ??
    ""
  ).toUpperCase();
  const value = STRICT_CONSENT_COUNTRIES.has(country) ? "denied" : "granted";
  intlRes.cookies.set({
    name: COOKIE_NAME,
    value,
    path: "/",
    sameSite: "lax",
    maxAge: ONE_WEEK_SECONDS,
  });

  // 3) RFC 8288 Link header for header-only AI agents (Cloudflare Agent
  // Readiness, RFC 9727 catalog readers). next.config.ts → headers() is
  // discarded once next-intl middleware writes its own Link header for
  // hreflang alternates, so append the sitemap + llms.txt links here
  // instead. Use append (not set) so the hreflang entries already on
  // the response stay intact.
  intlRes.headers.append("Link", '</sitemap.xml>; rel="sitemap"');
  intlRes.headers.append("Link", '</llms.txt>; rel="describedby"; type="text/markdown"');

  return intlRes;
}

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|admin|favicon|llms.txt|robots.txt|sitemap.xml|feed.xml|data-sources.txt|sg-icon|opengraph-image|twitter-image|apple-icon|icon|manifest).*)",
  ],
};
