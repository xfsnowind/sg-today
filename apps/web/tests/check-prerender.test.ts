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

const SCRIPT = path.resolve(__dirname, "../scripts/check-prerender.mjs");
const EN_NAV = 'aria-label="Main navigation"';
const ZH_NAV = 'aria-label="主导航"';
const EN_BROWSE = 'aria-label="Browse all"';
const ZH_BROWSE = 'aria-label="浏览全部"';

// `browse` is the server-rendered <BrowseAllNav>: its text comes from the
// page's own getTranslations call, not from the layout's client messages, so
// it can be English on a /zh page even when the nav is not.
function page(nav: string, items: number | null, browse = ""): string {
  const ld =
    items === null
      ? ""
      : `<script type="application/ld+json">{"@type":"ItemList","numberOfItems":${items}}</script>`;
  const hub = browse ? `<nav ${browse}></nav>` : "";
  return `<!DOCTYPE html><html><body><nav ${nav}></nav>${ld}${hub}</body></html>`;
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
      ),
    ]),
  );
}

describe("check-prerender", () => {
  it("covers the pages moved off per-request SSR, in both locales, but not /contact", () => {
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
      ]) {
        expect(routes).toContain(`${locale}${p}`);
      }
      expect(routes).toContain(`${locale}/events/today`);
    }
    // /contact reads ?category= on the server, so it must stay SSR.
    expect(routes.some((r) => r.endsWith("/contact"))).toBe(false);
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
