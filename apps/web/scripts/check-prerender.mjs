// Verify the Vercel build output before next-on-pages turns it into the
// Cloudflare Pages deploy. Runs at the end of `build:cf`, so it gates the
// Deploy workflow (production) and the Cloudflare Git builds alike.
//
// The failures it stops, each of which would otherwise deploy silently:
//
// 1. A page that should be prerendered fell back to per-request SSR. Every SSR
//    hit renders inside the Pages Function, and on the Workers Free plan
//    (10 ms CPU) that is what produced the 2026-11-29 CPU-limit email: /concerts
//    and / cost ~180–230 ms CPU per request, prerendered /events/* 3–5 ms. The
//    seven static-segment routes also depend on our next-on-pages patch
//    (patches/@cloudflare__next-on-pages*.patch) — if it stops applying, the
//    pages vanish from this list.
// 2. A /zh page prerendered with English messages. Prerendering has no request,
//    so a next-intl call that does not name its locale falls back to English —
//    production /zh/events/* had English chrome until 2026-12-02. Two markers,
//    because there are two paths: the nav's label comes from the layout's
//    client messages, the browse-all hub's from the page's own server call.
// 3. A data page with no events, on the pages that always have some. A read
//    that fails stops `build:cf` before this (lib/prerender-read.ts, #567); this
//    is for reads that succeed with nothing. A category page may be empty.
// 4. A page whose SEO head is wrong: a canonical outside <head> (ignored by
//    Google; /contact's was streamed into <body> until 2026-12-07), or in the
//    wrong locale: a canonical that is not the page's own URL (every /zh page
//    pointed at the English one from 2026-05-06 to 2026-12-02, telling search
//    engines it was a duplicate), a /zh page
//    without its zh-Hans-SG lang wrapper, or a /zh <title> with no Chinese.
// 5. A page with no GA4 tag. Both GA snippets in the layouts are gated on
//    NEXT_PUBLIC_GA4_MEASUREMENT_ID, so a build without it ships no tag and no
//    error. Prerendering moved that render from the edge (which had the
//    Cloudflare Pages secret) into deploy.yml, which did not pass it: from
//    2026-12-02 to 12-14 GA4 saw ~2 sessions a week, Cloudflare ~1.4k visits.
// 6. A /zh page that links to an English page. A link a server component
//    renders gets no locale from a request either: the related and browse-all
//    <a>s (#352) and the server-rendered next-intl <Link>s on /zh/faq, about,
//    privacy and contact (#353) all dropped the /zh prefix.
// 7. A page that is shared without a picture, or on X with another page's
//    title. Next replaces the layout's openGraph with the page's, picture
//    included, and keeps the layout's twitter title on a page that sets none:
//    until #831 every page had both faults. Every built page is read for this,
//    not only the list below.
//
// Usage: node scripts/check-prerender.mjs [staticDir]   (default .vercel/output/static)
//        node scripts/check-prerender.mjs --list        (print the expected routes)

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

const LOCALES = ["en", "zh"];
// [path under the locale, carries event data?, renders <BrowseAllNav>?]
const PAGES = [
  ["", true, true],
  ["/concerts", true, true],
  ["/exhibitions", true, true],
  ["/events/today", true, true],
  ["/events/week", true, true],
  ["/about", false, true],
  ["/faq", false, true],
  ["/privacy", false, true],
  ["/feedback", false, false],
  // Prerendered since 2026-12-07. It was edge SSR (it read ?category= on the
  // server), and Next streamed its <title> and canonical into <body>.
  ["/contact", false, true],
];

export const ROUTES = LOCALES.flatMap((locale) =>
  PAGES.map(([p, events, browseAll]) => ({ route: `${locale}${p}`, locale, events, browseAll })),
);

// aria-labels rendered from each locale's messages, so they say which locale
// the prerender actually used: the nav (client, layout messages) and the
// browse-all hub (server, the page's own getTranslations).
function localeMarkers() {
  return Object.fromEntries(
    LOCALES.map((locale) => {
      const messages = JSON.parse(
        readFileSync(path.join(here, "..", "messages", `${locale}.json`), "utf8"),
      );
      return [
        locale,
        {
          nav: `aria-label="${messages.nav.mainNavAriaLabel}"`,
          browseAll: `aria-label="${messages.browseAll.ariaLabel}"`,
        },
      ];
    }),
  );
}

// The gtag.js loader <GoogleAnalytics> (@next/third-parties) puts on the page.
const GA4_TAG = "googletagmanager.com/gtag/js?id=G-";

const BASE_URL = "https://sgtoday.sg";
const CJK = /[㐀-鿿]/;

// Every page is canonical to ITS OWN locale's URL; hreflang links the pair.
function expectedCanonical(locale, p) {
  return `${BASE_URL}${locale === "en" ? "" : `/${locale}`}${p}`;
}

// Same-site paths with no locale: protocol-relative URLs, Next's assets, the
// images, and any file with an extension (/feed.xml, /llms.txt). /admin is not
// here: the site does not link to it from /zh.
function isLocaleFree(href) {
  const pathname = href.split(/[?#]/)[0];
  return (
    href.startsWith("//") ||
    /^\/(?:_next|images)\//.test(pathname) ||
    /\/[^/]*\.[a-z0-9]{2,5}$/i.test(pathname)
  );
}

// Internal hrefs of the <a> tags, not of the RSC payload: that carries a client
// <Link>'s href before the locale is added. Only a real href attribute counts
// (whitespace before it), not data-href.
function englishLinks(html) {
  const hrefs = [...html.matchAll(/<a\s(?:[^>]*?\s)?href="(\/[^"]*)"/g)].map((m) => m[1]);
  return [
    ...new Set(hrefs.filter((href) => !/^\/zh(?:[/?#]|$)/.test(href) && !isLocaleFree(href))),
  ];
}

function maxItemCount(html) {
  const counts = [...html.matchAll(/"numberOfItems":(\d+)/g)].map((m) => Number(m[1]));
  return counts.length ? Math.max(...counts) : 0;
}

function shareTagProblems(html, staticDir) {
  const tag = (name) =>
    html.match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`))?.[1] ?? "(none)";
  const problems = [];
  for (const name of ["og:image", "twitter:image"]) {
    // A picture that a function draws on request is not a file either.
    const address = tag(name);
    const inBuild =
      address.startsWith(`${BASE_URL}/`) &&
      existsSync(path.join(staticDir, new URL(address).pathname));
    if (!inBuild) problems.push(`${name} is ${address}, not a file of this build at ${BASE_URL}`);
  }
  const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "";
  if (!title.startsWith(tag("og:title"))) {
    problems.push(`og:title is "${tag("og:title")}", not the page's own "${title}"`);
  }
  for (const name of ["title", "description"]) {
    if (tag(`twitter:${name}`) !== tag(`og:${name}`)) {
      problems.push(
        `twitter:${name} is "${tag(`twitter:${name}`)}", og:${name} "${tag(`og:${name}`)}"`,
      );
    }
  }
  return problems;
}

function builtPages(staticDir) {
  return readdirSync(staticDir, { recursive: true }).filter((file) =>
    /^(?:en|zh)(?:\/.*)?\.html$/.test(file),
  );
}

export function checkPrerender(staticDir) {
  const markers = localeMarkers();
  const problems = [];
  for (const { route, locale, events, browseAll } of ROUTES) {
    const file = path.join(staticDir, `${route}.html`);
    if (!existsSync(file)) {
      problems.push(`${route}: not prerendered (no ${route}.html) — it will SSR on every request`);
      continue;
    }
    const html = readFileSync(file, "utf8");
    const { nav, browseAll: hub } = markers[locale];
    if (!html.includes(nav)) {
      problems.push(`${route}: not in ${locale} — the nav lacks ${nav} (layout messages)`);
    }
    if (browseAll && !html.includes(hub)) {
      problems.push(
        `${route}: server-rendered text not in ${locale} — the browse-all hub lacks ${hub} (pass the locale explicitly)`,
      );
    }
    if (!html.includes(GA4_TAG)) {
      problems.push(
        `${route}: no GA4 tag (${GA4_TAG}…) — was NEXT_PUBLIC_GA4_MEASUREMENT_ID set for the build?`,
      );
    }
    if (events && maxItemCount(html) === 0) {
      problems.push(`${route}: no events in the prerendered HTML — was Supabase reachable?`);
    }
    const canonical = html.match(/<link rel="canonical" href="([^"]*)"/)?.[1] ?? "(none)";
    const wantCanonical = expectedCanonical(locale, route.slice(locale.length));
    if (canonical !== wantCanonical) {
      problems.push(`${route}: canonical is ${canonical}, expected ${wantCanonical}`);
    }
    // Google ignores a canonical in <body>. Next puts an SSR page's metadata
    // there (streamed, after </head>), which is how all six /contact?category=
    // URLs became "Duplicate without user-selected canonical".
    const canonicalAt = html.indexOf('<link rel="canonical"');
    if (canonicalAt !== -1 && canonicalAt > html.indexOf("</head>")) {
      problems.push(`${route}: canonical is outside <head> — search engines ignore it there`);
    }
    if (locale === "zh") {
      // The root <html> is always lang="en" (the root layout has to stay
      // sync); the [locale] layout marks the content with its own lang.
      if (!html.includes('lang="zh-Hans-SG"')) {
        problems.push(`${route}: no lang="zh-Hans-SG" wrapper around the content`);
      }
      const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "";
      if (!CJK.test(title)) {
        problems.push(`${route}: <title> is not Chinese — "${title}"`);
      }
      const english = englishLinks(html);
      if (english.length > 0) {
        problems.push(`${route}: links to English pages without /zh: ${english.join(", ")}`);
      }
    }
  }
  for (const file of builtPages(staticDir)) {
    const html = readFileSync(path.join(staticDir, file), "utf8");
    const page = file.slice(0, -".html".length);
    problems.push(...shareTagProblems(html, staticDir).map((problem) => `${page}: ${problem}`));
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = process.argv[2];
  if (arg === "--list") {
    process.stdout.write(JSON.stringify(ROUTES));
  } else {
    const staticDir = arg ?? ".vercel/output/static";
    const problems = checkPrerender(staticDir);
    if (problems.length > 0) {
      console.error(`prerender check FAILED (${problems.length}):`);
      for (const p of problems) console.error(`  - ${p}`);
      process.exit(1);
    }
    console.log(`prerender check passed: ${ROUTES.length} pages`);
  }
}
