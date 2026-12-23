import { NextResponse, type NextRequest } from "next/server";
import createIntlMiddleware from "next-intl/middleware";
import { routing } from "./i18n/routing";
import { COOKIE_DEFAULT_KEY } from "@/lib/consent-state";
import { isMarkdownSupportedPath, markdownRewriteTarget } from "@/lib/markdown/paths";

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

const ONE_WEEK_SECONDS = 60 * 60 * 24 * 7;

const intlMiddleware = createIntlMiddleware(routing);

function wantsMarkdown(req: NextRequest): boolean {
  const accept = req.headers.get("accept") ?? "";
  // Match "text/markdown" anywhere in the Accept header — agents commonly send
  // q-weighted lists like "text/markdown, text/html;q=0.9".
  return /\btext\/markdown\b/i.test(accept);
}

export function middleware(req: NextRequest): NextResponse {
  const url = req.nextUrl;
  const pathname = url.pathname;

  // Decision 3b: /zh/admin (or any /<locale>/admin*) → 308 redirect to /admin
  // (admin is not localized).
  for (const locale of routing.locales) {
    const prefix = `/${locale}/admin`;
    if (pathname === `/${locale}/admin` || pathname.startsWith(`${prefix}/`)) {
      const stripped = pathname.replace(`/${locale}`, "") || "/admin";
      return NextResponse.redirect(new URL(stripped + url.search, url), 308);
    }
  }

  // 1) Markdown content negotiation. When the agent advertises text/markdown
  //    and the path has a markdown twin, rewrite onto /api/md and skip intl —
  //    markdown variants are English-only (same policy as llms.txt). Unknown
  //    paths fall through to the intl middleware so the visitor (or the typo'd
  //    link) gets the regular localized 404 page.
  const rewriteForMarkdown = wantsMarkdown(req) && isMarkdownSupportedPath(pathname);

  let res: NextResponse;
  if (rewriteForMarkdown) {
    const rewriteUrl = url.clone();
    rewriteUrl.pathname = markdownRewriteTarget(pathname);
    res = NextResponse.rewrite(rewriteUrl);
  } else {
    // 2) intl middleware — handles locale routing for non-admin paths.
    res = intlMiddleware(req);
  }

  // 3) Always advertise that the response varies by Accept so caches
  //    (Cloudflare, browsers) keep HTML and markdown variants separate even on
  //    the same URL.
  res.headers.set("Vary", "Accept");

  // 4) Consent cookie based on geolocation.
  const country = (
    req.headers.get("cf-ipcountry") ??
    req.headers.get("x-vercel-ip-country") ??
    ""
  ).toUpperCase();
  const value = STRICT_CONSENT_COUNTRIES.has(country) ? "denied" : "granted";
  res.cookies.set({
    name: COOKIE_DEFAULT_KEY,
    value,
    path: "/",
    sameSite: "lax",
    maxAge: ONE_WEEK_SECONDS,
  });

  // 5) RFC 8288 Link header for header-only AI agents (Cloudflare Agent
  //    Readiness, RFC 9727 catalog readers). next.config.ts → headers() is
  //    discarded once next-intl middleware writes its own Link header for
  //    hreflang alternates, so append the sitemap + llms.txt links here
  //    instead. Use append (not set) so the hreflang entries already on
  //    the response stay intact.
  res.headers.append("Link", '</sitemap.xml>; rel="sitemap"');
  res.headers.append("Link", '</llms.txt>; rel="describedby"; type="text/markdown"');

  // 6) Keep *.pages.dev hosts out of search indexes. That covers PR preview
  //    deployments (created by the Cloudflare Pages GitHub integration —
  //    dashboard-side, not a workflow in this repo) AND the bare
  //    sg-today.pages.dev production alias — both serve the same content as
  //    the canonical sgtoday.sg. Cloudflare does NOT stamp X-Robots-Tag on
  //    preview deployments (verified against a live preview 2026-07-06,
  //    contrary to its docs), and robots.txt here is the app's own Allow: /,
  //    so without this header previews would be indexable duplicate content.
  const host = req.headers.get("host") ?? "";
  if (host.endsWith(".pages.dev")) {
    res.headers.set("X-Robots-Tag", "noindex");
  }

  return res;
}

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|admin|favicon|llms.txt|robots.txt|sitemap.xml|feed.xml|data-sources.txt|sg-icon|opengraph-image|twitter-image|apple-icon|icon|manifest).*)",
  ],
};
