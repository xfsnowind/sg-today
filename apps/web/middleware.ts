import { NextResponse, type NextRequest } from "next/server";

// EU/EEA + UK + Switzerland — Consent Mode v2 strictly applies here, so we
// default GA4 `analytics_storage` to "denied" until the visitor dismisses
// the cookie notice. Singapore (where the bulk of our traffic comes from)
// and the rest of the world default to "granted" so SG analytics volume
// stays intact.
const STRICT_CONSENT_COUNTRIES = new Set([
  // EU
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
  // EEA non-EU
  "IS",
  "LI",
  "NO",
  // UK + Switzerland
  "GB",
  "CH",
]);

const COOKIE_NAME = "sg-consent-default";
const ONE_WEEK_SECONDS = 60 * 60 * 24 * 7;

export function middleware(req: NextRequest): NextResponse {
  const country = (
    req.headers.get("cf-ipcountry") ??
    req.headers.get("x-vercel-ip-country") ??
    ""
  ).toUpperCase();

  const value = STRICT_CONSENT_COUNTRIES.has(country) ? "denied" : "granted";

  const res = NextResponse.next();
  res.cookies.set({
    name: COOKIE_NAME,
    value,
    path: "/",
    sameSite: "lax",
    maxAge: ONE_WEEK_SECONDS,
  });
  return res;
}

// Run on user-facing pages only; skip API routes, static assets, image
// proxy, and admin (admin already uses its own analytics gates).
export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|admin|favicon|llms.txt|robots.txt|sitemap.xml|sg-icon|opengraph-image|twitter-image|apple-icon|icon|manifest).*)",
  ],
};
