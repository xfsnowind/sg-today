import { NextResponse, type NextRequest } from "next/server";
import { isMarkdownSupportedPath, markdownRewriteTarget } from "@/lib/markdown/paths";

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

function wantsMarkdown(req: NextRequest): boolean {
  const accept = req.headers.get("accept") ?? "";
  // Match "text/markdown" anywhere in the Accept header — agents commonly send
  // q-weighted lists like "text/markdown, text/html;q=0.9".
  return /\btext\/markdown\b/i.test(accept);
}

export function middleware(req: NextRequest): NextResponse {
  const country = (
    req.headers.get("cf-ipcountry") ??
    req.headers.get("x-vercel-ip-country") ??
    ""
  ).toUpperCase();

  const value = STRICT_CONSENT_COUNTRIES.has(country) ? "denied" : "granted";

  // Markdown content negotiation. When the agent advertises text/markdown and
  // the path has a markdown twin, rewrite onto /api/md so the route handler
  // serves the agent-friendly variant. Unknown paths fall through to HTML so
  // the visitor (or the typo'd link) gets the regular 404 page.
  const pathname = req.nextUrl.pathname;
  const rewriteForMarkdown = wantsMarkdown(req) && isMarkdownSupportedPath(pathname);

  let res: NextResponse;
  if (rewriteForMarkdown) {
    const url = req.nextUrl.clone();
    url.pathname = markdownRewriteTarget(pathname);
    res = NextResponse.rewrite(url);
  } else {
    res = NextResponse.next();
  }

  // Always advertise that the response varies by Accept so caches (Cloudflare,
  // browsers) keep HTML and markdown variants separate even on the same URL.
  res.headers.set("Vary", "Accept");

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
