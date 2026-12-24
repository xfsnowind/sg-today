// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// `build:cf` runs scripts/check-prerender.mjs over the Vercel build output, so
// a page that silently fell back to per-request SSR, a /zh page that
// prerendered with English messages, or a data page built while Supabase was
// unreachable fails the BUILD — on the Cloudflare builder and in the Deploy
// workflow alike — instead of reaching production. All three happened or
// would have: per-request SSR is what tripped the Free-plan CPU cap on
// 2026-11-29, /zh/events/* had been English since it was prerendered, and a
// page whose Supabase read fails catches the error and renders empty.
// A page built without the GA4 measurement id ships with no tag at all — the
// layout gates both snippets on the env var — and that DID reach production.

const SCRIPT = path.resolve(__dirname, "../scripts/check-prerender.mjs");
const EN_NAV = 'aria-label="Main navigation"';
const ZH_NAV = 'aria-label="主导航"';
const EN_BROWSE = 'aria-label="Browse all"';
const ZH_BROWSE = 'aria-label="浏览全部"';
// What @next/third-parties' <GoogleAnalytics> leaves in a prerendered page.
const GA_TAG =
  '<link rel="preload" href="https://www.googletagmanager.com/gtag/js?id=G-TEST000001" as="script"/>';
const PICTURE = "https://sgtoday.sg/opengraph-image";

// `browse` is the server-rendered <BrowseAllNav>: its text comes from the
// page's own getTranslations call, not from the layout's client messages, so
// it can be English on a /zh page even when the nav is not.
// `head` and `lang` default to what a healthy page of that route carries: a
// canonical pointing at ITS OWN locale's URL, a <title> in its language and,
// on /zh, the zh-Hans-SG wrapper (the root <html> is always lang="en").
// Every page carries the GA4 tag, and the head its share tags: a picture that is
// a file of the build, and the page's own title and description for X too.
function page(
  nav: string,
  items: number | null,
  browse = "",
  { head = "", lang = "" }: { head?: string; lang?: string } = {},
): string {
  const ld =
    items === null
      ? ""
      : `<script type="application/ld+json">{"@type":"ItemList","numberOfItems":${items}}</script>`;
  const hub = browse ? `<nav ${browse}></nav>` : "";
  const body = `<nav ${nav}></nav>${ld}${hub}`;
  const content = lang ? `<div lang="${lang}" class="contents">${body}</div>` : body;
  return `<!DOCTYPE html><html lang="en"><head>${GA_TAG}${head}</head><body>${content}</body></html>`;
}

function headFor(route: string, locale: string): string {
  const p = route.slice(locale.length);
  const href = `https://sgtoday.sg${locale === "en" ? "" : "/zh"}${p}`;
  const title = locale === "zh" ? "新加坡活动" : "Singapore Events";
  const share = [
    ["og:title", title],
    ["og:description", "Every event, refreshed daily."],
    ["og:image", PICTURE],
    ["twitter:title", title],
    ["twitter:description", "Every event, refreshed daily."],
    ["twitter:image", PICTURE],
  ].map(([name, content]) => {
    const key = name.startsWith("og:") ? "property" : "name";
    return `<meta ${key}="${name}" content="${content}"/>`;
  });
  return `<title>${title} | SG Today</title><link rel="canonical" href="${href}"/>${share.join("")}`;
}

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function run(files: Record<string, string>) {
  dir = mkdtempSync(path.join(tmpdir(), "check-prerender-"));
  for (const [rel, html] of Object.entries(files)) {
    const file = path.join(dir!, `${rel}.html`);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, html);
  }
  writeFileSync(path.join(dir!, "opengraph-image"), "PNG");
  const res = spawnSync(process.execPath, [SCRIPT, dir!], { encoding: "utf8" });
  return { code: res.status, out: `${res.stdout}${res.stderr}` };
}

function listRoutes(): { route: string; locale: string; events: boolean; browseAll: boolean }[] {
  const res = spawnSync(process.execPath, [SCRIPT, "--list"], { encoding: "utf8" });
  return JSON.parse(res.stdout);
}

// A complete, healthy output tree for every route the script expects.
function healthy(): Record<string, string> {
  return Object.fromEntries(
    listRoutes().map(({ route, locale, events, browseAll }) => [
      route,
      page(
        locale === "zh" ? ZH_NAV : EN_NAV,
        events ? 12 : null,
        browseAll ? (locale === "zh" ? ZH_BROWSE : EN_BROWSE) : "",
        { head: headFor(route, locale), lang: locale === "zh" ? "zh-Hans-SG" : "en-SG" },
      ),
    ]),
  );
}

describe("check-prerender", () => {
  it("covers the pages moved off per-request SSR, in both locales", () => {
    const routes = listRoutes().map((r) => r.route);
    for (const locale of ["en", "zh"]) {
      for (const p of [
        "",
        "/concerts",
        "/exhibitions",
        "/about",
        "/faq",
        "/privacy",
        "/feedback",
        // Prerendered since 2026-12-07: it read ?category= on the server, and
        // as an edge SSR page its canonical was streamed into <body>.
        "/contact",
      ]) {
        expect(routes).toContain(`${locale}${p}`);
      }
      expect(routes).toContain(`${locale}/events/today`);
    }
  });

  it("passes a complete, localised, non-empty build", () => {
    const { code, out } = run(healthy());
    expect(out).toContain("prerender check passed");
    expect(code).toBe(0);
  });

  it("fails when a page was not prerendered", () => {
    const files = healthy();
    delete files["en/concerts"];
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toMatch(/en\/concerts.*not prerendered/);
  });

  it("fails when a /zh page prerendered with English messages", () => {
    const files = { ...healthy(), "zh/events/today": page(EN_NAV, 12, ZH_BROWSE) };
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toMatch(/zh\/events\/today.*not in zh/);
  });

  // The 2026-12-02 shape after the layout was fixed: client chrome in Chinese,
  // the page's own server-rendered text still English.
  it("fails when a /zh page's server-rendered text is English", () => {
    const files = { ...healthy(), "zh/about": page(ZH_NAV, null, EN_BROWSE) };
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toMatch(/zh\/about.*server-rendered.*not in zh/);
  });

  // buildAlternates gave every /zh page the ENGLISH canonical from 2026-05-06
  // to 2026-12-02, which tells search engines the Chinese page is a duplicate
  // of the English one and keeps it out of the index.
  it("fails when a /zh page's canonical points at the English URL", () => {
    const files = healthy();
    files["zh/concerts"] = files["zh/concerts"].replace(
      "https://sgtoday.sg/zh/concerts",
      "https://sgtoday.sg/concerts",
    );
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toMatch(/zh\/concerts.*canonical.*https:\/\/sgtoday\.sg\/concerts/);
  });

  it("fails when an English page's canonical points somewhere else", () => {
    const files = healthy();
    files.en = files.en.replace('href="https://sgtoday.sg"', 'href="https://sgtoday.sg/zh"');
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toMatch(/\ben: canonical/);
  });

  // Next streams an SSR page's metadata after </head> (edge runtime, any UA),
  // and Google ignores a canonical in <body>: Search Console reported all six
  // /contact?category= URLs as "Duplicate without user-selected canonical"
  // while the tag was right there, 20 KB below </head>.
  it("fails when the canonical is outside <head>", () => {
    const files = healthy();
    const html = files["en/about"];
    const tag = html.match(/<link rel="canonical"[^>]*>/)![0];
    files["en/about"] = html.replace(tag, "").replace("</body>", `${tag}</body>`);
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toMatch(/en\/about.*canonical.*outside <head>/);
  });

  it("fails when a /zh page lacks the zh-Hans-SG lang wrapper", () => {
    const files = healthy();
    files["zh/faq"] = files["zh/faq"].replace('lang="zh-Hans-SG"', 'lang="en-SG"');
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toMatch(/zh\/faq.*zh-Hans-SG/);
  });

  // The title was the last English left on /zh and /zh/events/*: it comes
  // from generateMetadata, which neither the nav nor the hub marker covers.
  it("fails when a /zh page's <title> is English", () => {
    const files = healthy();
    files["zh/events/week"] = files["zh/events/week"].replace(
      "新加坡活动 | SG Today",
      "Singapore Events This Week | SG Today",
    );
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toMatch(/zh\/events\/week.*<title>.*Singapore Events This Week/);
  });

  // A next-intl <Link> in a SERVER component took its locale from the request,
  // and a prerender has none: on /zh/faq, /zh/about, /zh/privacy and
  // /zh/contact the back, about, contact and FAQ-answer links all pointed at
  // the English pages (#353). Plain <a>s in server components did the same
  // to the related and browse-all links (#352).
  it("fails when a /zh page links to an English page", () => {
    const files = healthy();
    files["zh/faq"] = files["zh/faq"].replace(
      "</body>",
      '<a href="/zh/about">关于</a><a class="x" href="/contact?category=data-source">联系表单</a></body>',
    );
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toContain("FAILED (1)");
    expect(out).toMatch(/zh\/faq.*English.*\/contact\?category=data-source/);
  });

  // The RSC payload carries a client <Link>'s href BEFORE the locale is added,
  // so only the rendered <a> tags count.
  it("accepts /zh links, external links, English pages and the RSC payload", () => {
    const files = healthy();
    files["zh/faq"] = files["zh/faq"].replace(
      "</body>",
      '<a href="/zh">首页</a><a href="/zh/contact?category=press">联系</a>' +
        '<a href="/zh#top">顶部</a><a href="https://www.instagram.com/sgtodaysg/">IG</a>' +
        '<a href="mailto:ops@sgtoday.sg">邮件</a><a href="#takedown">#</a>' +
        '<script>self.__next_f.push([1,"[\\"$\\",\\"$L1\\",null,{\\"href\\":\\"/contact\\"}]"])</script></body>',
    );
    files["en/faq"] = files["en/faq"].replace("</body>", '<a href="/contact">Contact</a></body>');
    const { code, out } = run(files);
    expect(out).toContain("prerender check passed");
    expect(code).toBe(0);
  });

  // Resources without a locale prefix are the same file on /zh and on /, so a
  // /zh page may link to them as they are.
  it.each([
    ["a feed file", '<a href="/feed.xml">RSS</a>'],
    ["a text file", '<a href="/llms.txt">llms</a>'],
    ["a file with a query", '<a href="/data-sources.txt?v=2">sources</a>'],
    ["an image", '<a href="/images/og/home">图</a>'],
    ["a Next asset", '<a href="/_next/static/media/a">字</a>'],
    ["a protocol-relative URL", '<a href="//www.instagram.com/sgtodaysg/">IG</a>'],
    ["a data-href attribute", '<a data-href="/contact" href="/zh/contact">联系</a>'],
  ])("accepts %s on a /zh page", (_name, anchor) => {
    const files = healthy();
    files["zh/faq"] = files["zh/faq"].replace("</body>", `${anchor}</body>`);
    const { code, out } = run(files);
    expect(out).toContain("prerender check passed");
    expect(code).toBe(0);
  });

  // The site never links to the admin from /zh; a link there is a mistake.
  it("still fails on a /zh link to /admin", () => {
    const files = healthy();
    files["zh/faq"] = files["zh/faq"].replace("</body>", '<a href="/admin/review">管理</a></body>');
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toMatch(/zh\/faq.*English.*\/admin\/review/);
  });

  it("fails when a data page was built with no events", () => {
    const files = { ...healthy(), "en/exhibitions": page(EN_NAV, 0) };
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toMatch(/en\/exhibitions.*no events/);
  });

  it("treats a data page with no ItemList at all as empty", () => {
    const files = { ...healthy(), en: page(EN_NAV, null) };
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toMatch(/\ben\b.*no events/);
  });

  // 2026-12-02..12-14: prerendering moved the layout's render from the edge
  // (where the Cloudflare Pages secret supplied NEXT_PUBLIC_GA4_MEASUREMENT_ID)
  // into deploy.yml's build, whose env did not pass it. Both GA snippets are
  // gated on that value, so every page shipped without a tag: GA4 showed ~2
  // sessions a week while Cloudflare Web Analytics counted 1.4k visits.
  it("fails when a page ships without the GA4 tag", () => {
    const files = healthy();
    files["en/concerts"] = files["en/concerts"].replace(GA_TAG, "");
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toMatch(/en\/concerts.*no GA4 tag.*NEXT_PUBLIC_GA4_MEASUREMENT_ID/);
  });

  // Until #831 no page had an og:image: each sets its own openGraph, and Next
  // then drops the picture of the layout. Shared on Facebook, WhatsApp,
  // Telegram or LinkedIn, a link had no picture. The twitter tags came from the
  // layout, so on X every page had the home page's title and description.
  it("fails when a page has no og:image", () => {
    const files = healthy();
    files["en/faq"] = files["en/faq"].replace(
      `<meta property="og:image" content="${PICTURE}"/>`,
      "",
    );
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toContain("FAILED (1)");
    expect(out).toMatch(/en\/faq.*og:image.*\(none\)/);
  });

  it.each([
    // What Next prints for an image file above the layout with metadataBase.
    ["on localhost", "http://localhost:3000/opengraph-image?b4304951db9961f7"],
    // The file is gone, or a function draws the picture on every request.
    ["not a file of the build", "https://sgtoday.sg/twitter-image?709184c46b1b8043"],
  ])("fails when a page's picture is %s", (_name, address) => {
    const files = healthy();
    files["zh/about"] = files["zh/about"].replaceAll(PICTURE, address);
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toContain("FAILED (2)");
    expect(out).toMatch(/zh\/about.*og:image/);
    expect(out).toMatch(/zh\/about.*twitter:image/);
  });

  it("accepts a picture's address with a version in the query", () => {
    const files = healthy();
    files["en/faq"] = files["en/faq"].replaceAll(PICTURE, `${PICTURE}?b4304951db9961f7`);
    const { code, out } = run(files);
    expect(out).toContain("prerender check passed");
    expect(code).toBe(0);
  });

  it("fails when X would show another page's title and description", () => {
    const files = healthy();
    files["en/concerts"] = files["en/concerts"]
      .replace('"twitter:title" content="Singapore Events"', '"twitter:title" content="SG Today"')
      .replace('"twitter:description" content="Every', '"twitter:description" content="Find every');
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toContain("FAILED (2)");
    expect(out).toMatch(/en\/concerts.*twitter:title.*SG Today/);
    expect(out).toMatch(/en\/concerts.*twitter:description/);
  });

  it("fails when a page is shared under another page's title", () => {
    const files = healthy();
    files["en/about"] = files["en/about"].replaceAll(
      'title" content="Singapore Events"',
      'title" content="SG Today"',
    );
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toContain("FAILED (1)");
    expect(out).toMatch(/en\/about.*og:title.*SG Today/);
  });

  // The category cells are not in the list of routes, and are shared as often.
  it("reads the share tags of every built page, not only the listed ones", () => {
    const cell = page(ZH_NAV, 0, ZH_BROWSE, { head: headFor("zh/events/week/music", "zh") });
    const { code, out } = run({
      ...healthy(),
      "zh/events/week/music": cell.replace(`<meta property="og:image" content="${PICTURE}"/>`, ""),
    });
    expect(code).toBe(1);
    expect(out).toContain("FAILED (1)");
    expect(out).toMatch(/zh\/events\/week\/music.*og:image/);
  });

  it("reports every problem, not just the first", () => {
    const files = healthy();
    delete files["en/about"];
    files["zh/faq"] = page(EN_NAV, null, ZH_BROWSE);
    const { code, out } = run(files);
    expect(code).toBe(1);
    expect(out).toMatch(/en\/about/);
    expect(out).toMatch(/zh\/faq/);
  });
});
