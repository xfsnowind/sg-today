import { describe, it, expect, beforeEach } from "vitest";
import {
  recordFetchFailure,
  drainFetchFailures,
  resetFetchFailures,
  MAX_LISTED_URLS,
  MAX_TRACKED_URLS,
  recordSweepFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import { renderHealthDigest } from "./render-digest.js";

describe("fetch-failure-stats", () => {
  beforeEach(() => resetFetchFailures());

  it("records an HTTP rejection with its status", () => {
    recordFetchFailure({ source: "heritage-fest", url: "https://x/y", status: 403 });
    const [f] = drainFetchFailures();
    expect(f).toMatchObject({ source: "heritage-fest", status: 403, count: 1 });
  });

  it("aggregates repeats into a count instead of one row per page", () => {
    // heritage-fest paginates 17 pages; 17 identical 403 rows would bury the signal.
    for (let i = 0; i < 17; i++) {
      recordFetchFailure({ source: "heritage-fest", status: 403 });
    }
    const out = drainFetchFailures();
    expect(out).toHaveLength(1);
    expect(out[0].count).toBe(17);
  });

  it("keeps distinct statuses separate", () => {
    recordFetchFailure({ source: "mandai", status: 403 });
    recordFetchFailure({ source: "mandai", status: 429 });
    expect(drainFetchFailures()).toHaveLength(2);
  });

  it("records network errors distinctly from HTTP statuses", () => {
    recordFetchFailure({ source: "sportshub", error: "timeout" });
    const [f] = drainFetchFailures();
    expect(f.error).toBe("timeout");
    expect(f.status).toBeUndefined();
  });

  it("drains so a second scrape in the same process starts clean", () => {
    recordFetchFailure({ source: "a", status: 500 });
    expect(drainFetchFailures()).toHaveLength(1);
    expect(drainFetchFailures()).toHaveLength(0);
  });

  it("keeps a 404 distinguishable from an access block", () => {
    // Real run 2026-08-24: esplanade's sitemap lists a detail page that 404s
    // (Esplanade withdrew the show). That is upstream data rot, NOT our
    // scraper being blocked, and it must not read like heritage's 403.
    recordFetchFailure({ source: "esplanade", url: "https://x/y", status: 404 });
    recordFetchFailure({ source: "heritage-fest", url: "https://z", status: 403 });
    const out = drainFetchFailures();
    expect(out.find((f) => f.status === 404)?.source).toBe("esplanade");
    expect(out.find((f) => f.status === 403)?.source).toBe("heritage-fest");
  });

  // 2026-12-06 digest: "esplanade: HTTP 404 ×3 (…/festival-winds-2026)". The key
  // carries no URL, so the row kept the FIRST url and dropped the other two
  // (nostalgic-melodies-live-concert, sounds-of-japan-v-ten-years-on) — the
  // operator could not see which pages had gone without re-running the scrape.
  it("keeps every distinct url of an aggregated row, in first-seen order", () => {
    recordFetchFailure({ source: "esplanade", url: "https://e/a", status: 404 });
    recordFetchFailure({ source: "esplanade", url: "https://e/b", status: 404 });
    recordFetchFailure({ source: "esplanade", url: "https://e/a", status: 404 });
    recordFetchFailure({ source: "esplanade", url: "https://e/c", status: 404 });
    const [f] = drainFetchFailures();
    expect(f.count).toBe(4);
    expect(f.url).toBe("https://e/a");
    expect(f.urls).toEqual(["https://e/a", "https://e/b", "https://e/c"]);
    expect(f.urlCount).toBe(3);
  });

  it("lists a bounded number of urls but counts them all", () => {
    for (let i = 0; i < 17; i++) {
      recordFetchFailure({ source: "heritage-fest", url: `https://h/p${i}`, status: 403 });
    }
    const [f] = drainFetchFailures();
    expect(f.count).toBe(17);
    expect(f.urls).toHaveLength(MAX_LISTED_URLS);
    expect(f.urls![0]).toBe("https://h/p0");
    expect(f.urlCount).toBe(17);
  });

  // The digest diffs a row's urls against the previous run ("2 new, 1 gone"),
  // which needs every url, not the listed few: esplanade's 12 404s were shown
  // as 5, and a diff of the shown 5 would invent changes.
  it("keeps every url, up to MAX_TRACKED_URLS, in allUrls for the run-to-run diff", () => {
    for (let i = 0; i < 17; i++) {
      recordFetchFailure({ source: "heritage-fest", url: `https://h/p${i}`, status: 403 });
    }
    const [f] = drainFetchFailures();
    expect(f.urls).toHaveLength(MAX_LISTED_URLS);
    expect(f.allUrls).toHaveLength(17);
    expect(f.allUrls![16]).toBe("https://h/p16");
  });

  it("bounds allUrls at MAX_TRACKED_URLS, so a whole-site block cannot bloat the row", () => {
    for (let i = 0; i < MAX_TRACKED_URLS + 10; i++) {
      recordFetchFailure({ source: "esplanade", url: `https://e/p${i}`, status: 403 });
    }
    const [f] = drainFetchFailures();
    expect(f.allUrls).toHaveLength(MAX_TRACKED_URLS);
    expect(f.urlCount).toBe(MAX_TRACKED_URLS + 10);
  });

  it("does not carry one scrape's urls into the next", () => {
    recordFetchFailure({ source: "esplanade", url: "https://e/a", status: 404 });
    drainFetchFailures();
    recordFetchFailure({ source: "esplanade", url: "https://e/z", status: 404 });
    expect(drainFetchFailures()[0].urls).toEqual(["https://e/z"]);
  });

  it("never throws — telemetry must not fail a scrape", () => {
    expect(() => recordFetchFailure({ source: "x" })).not.toThrow();
  });
});

describe("recordSweepFailures", () => {
  beforeEach(() => resetFetchFailures());

  const timeout = (i: number) => ({ source: "luma", url: `https://l/${i}`, error: "timeout" });

  it("files a few failures among many pages as scattered, naming how many were checked", () => {
    recordSweepFailures([timeout(1), timeout(2)], 30);
    const [f, ...rest] = drainFetchFailures();
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ source: "luma", error: "timeout", count: 2 });
    expect(f.scattered).toEqual({ checked: 30 });
  });

  it("escalates more than a tenth of the pages as a block", () => {
    recordSweepFailures([timeout(1), timeout(2), timeout(3), timeout(4)], 30);
    const [f] = drainFetchFailures();
    expect(f.count).toBe(4);
    expect(f.scattered).toBeUndefined();
  });

  it("escalates any 403, however few, as a block", () => {
    recordSweepFailures([{ source: "luma", url: "https://l/a", status: 403 }, timeout(1)], 30);
    expect(drainFetchFailures().map((f) => f.scattered)).toEqual([undefined, undefined]);
  });

  it("keeps a 404 out of the judgement and out of scattered", () => {
    // A 404 is a deleted page with its own no-action digest section; marked
    // scattered it would render twice, and counted it would turn a stray
    // timeout into a block.
    const gone = [1, 2, 3, 4].map((i) => ({ source: "luma", url: `https://l/g${i}`, status: 404 }));
    recordSweepFailures([...gone, timeout(1)], 30);
    const rows = drainFetchFailures();
    const notFound = rows.find((f) => f.status === 404);
    expect(notFound?.count).toBe(4);
    expect(notFound?.scattered).toBeUndefined();
    expect(rows.find((f) => f.error === "timeout")?.scattered).toEqual({ checked: 30 });
  });

  // eventbrite runs two sweeps a run, its detail requests and the 404 sweep
  // (#289). Their scattered rows of the same error merge, so the row's pages
  // checked are both sweeps' pages, or "×2 on 2 of 30" undercounts.
  it("counts both sweeps' pages on a row two sweeps share", () => {
    recordSweepFailures([timeout(1), timeout(2)], 30);
    recordSweepFailures([timeout(3)], 50);
    const [f, ...rest] = drainFetchFailures();
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ count: 3, scattered: { checked: 80 } });
  });

  // #442: single deleted pages are daily life, a site that moved its pages is not.
  it.each([
    [12, 12, { checked: 12 }],
    [16, 30, { checked: 30 }],
    [15, 30, undefined], // half is not most
    [4, 4, undefined], // too few pages to tell
  ])("marks %i of %i pages answering 404 as moved: %o", (n, checked, moved) => {
    const gone = Array.from({ length: n }, (_, i) => ({
      source: "luma",
      url: `https://l/g${i}`,
      status: 404,
    }));
    recordSweepFailures(gone, checked);
    const [f, ...rest] = drainFetchFailures();
    expect(rest).toEqual([]);
    expect(f.moved).toEqual(moved);
  });

  it("counts both sweeps' pages when two sweeps' pages have moved", async () => {
    const gone = (kind: string, n: number) =>
      Array.from({ length: n }, (_, i) => ({
        source: "eventbrite",
        url: `https://e/${kind}-${i}`,
        status: 404,
      }));
    recordSweepFailures(gone("image", 6), 8);
    recordSweepFailures(gone("price", 9), 10);
    const { text } = await renderHealthDigest({ fetchFailures: drainFetchFailures() });
    expect(text).toContain("eventbrite: 15 of 18 pages checked answered 404");
  });

  // PR #470 review: the digest names distinct pages ("1 of 12 pages"), so the
  // judgement counts them too, not the requests.
  it.each([
    ["answering 404 is one dead link", { status: 404 }, undefined],
    ["timing out is one failed page", { error: "timeout" }, { checked: 12 }],
  ])("one page requested 8 times and %s", (_what, cause, scattered) => {
    const page = { source: "eventbrite", url: "https://e/image", ...cause };
    recordSweepFailures(Array(8).fill(page), 12);
    const [f, ...rest] = drainFetchFailures();
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ count: 8, urlCount: 1 });
    expect(f.moved).toBeUndefined();
    expect(f.scattered).toEqual(scattered);
  });

  it("records nothing for a sweep with no failures", () => {
    recordSweepFailures([], 30);
    expect(drainFetchFailures()).toEqual([]);
  });
});

/**
 * #240: the summary watches a scattered row as "too few to be a block", and the
 * details listed its urls under the heading for a block, beside a real 403.
 */
describe("a sweep's failures in the digest details", () => {
  beforeEach(() => resetFetchFailures());

  const BLOCK_HEADING = "Fetch failures (upstream rejected the request, NOT an empty listing):";
  const ebTimeout = (id: number) => ({
    source: "eventbrite",
    url: `https://www.eventbrite.sg/e/${id}`,
    error: "The operation was aborted due to timeout",
  });

  /** The details heading a url is listed under: the nearest unindented line above it. */
  const headingOver = (text: string, url: string) => {
    const lines = text.split("\n");
    const at = lines.findIndex((l) => l.startsWith(" ") && l.includes(url));
    if (at === -1) return undefined;
    return lines
      .slice(0, at)
      .reverse()
      .find((l) => l !== "" && !l.startsWith(" "));
  };

  it("lists scattered urls under a heading that agrees with Watch, not under the block heading", async () => {
    recordSweepFailures([ebTimeout(1007), ebTimeout(1009)], 500);
    const { subject, text, html } = await renderHealthDigest({
      fetchFailures: drainFetchFailures(),
    });

    expect(text).toContain("on 2 of 500 pages checked, too few to be a block");
    expect(subject).not.toContain("ACTION REQUIRED");
    const heading = headingOver(text, "https://www.eventbrite.sg/e/1009");
    expect(heading).toMatch(/^Fetch failures\b.*too few to be a block/);
    expect(text).not.toContain(BLOCK_HEADING);
    expect(html).toContain(`<b style="color:#9a6700">${heading}</b>`);
  });

  it("keeps a block under the block heading when scattered rows share the digest", async () => {
    recordSweepFailures([ebTimeout(1007), ebTimeout(1009)], 500);
    recordSweepFailures([{ source: "luma", url: "https://luma.com/x", status: 403 }], 30);
    const { text } = await renderHealthDigest({ fetchFailures: drainFetchFailures() });

    expect(headingOver(text, "https://luma.com/x")).toBe(BLOCK_HEADING);
    expect(headingOver(text, "https://www.eventbrite.sg/e/1007")).toMatch(/too few to be a block/);
  });
});

/**
 * Guard: a `scattered` fetch failure stays OUT of the subject line, so it is
 * reserved for a caller that requests many pages per run and judges a handful
 * of failures to be network weather. Like `truncation: "upstream"`, it must
 * never become the way to quiet a real outage. The judgement lives in ONE
 * place, `recordSweepFailures`, and its callers are listed here:
 *   - the Eventbrite 404 sweep (up to 500 HEADs a run, PR #219);
 *   - the detail-page JSON-LD passes of luma (≤80 pages) and meetup (≤50),
 *     both through `overrideFromDetailJsonLd`, and visitsg (≤50 venue pages), #126;
 *   - eventbrite's image, price and description API requests, judged as one
 *     sweep a run (≤250 price requests, an image per row without one, ≤20
 *     descriptions): one host and one key, so a block fails all of them, #289;
 *   - nparks' detail pages (≤100 a run, one per card that says "Free" or shows
 *     no amount): one host, so a block fails all of them, #346;
 *   - gbtb's event pages (≤100 a run, one per card that is not free): one host,
 *     so a block fails all of them, #574;
 *   - sistic's detail API (≤1250 requests a run), so that a moved API escalates. It
 *     passes `fewEscalate`: no failure is `scattered` there, #601;
 *   - natgallery's event pages (about 70 a run), so that a changed address
 *     escalates. Each page is an event, so it passes `fewEscalate` too.
 * A new caller needs that judgement written down first; then add it here.
 */
describe("scattered fetch-failure callers", () => {
  it("only recordSweepFailures marks failures scattered, and its callers are listed", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { join, relative } = await import("node:path");
    const root = join(import.meta.dirname, "../../src");
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
        d.isDirectory()
          ? walk(join(dir, d.name))
          : d.name.endsWith(".ts")
            ? [join(dir, d.name)]
            : [],
      );
    const files = walk(root).map((f) => ({
      path: relative(root, f),
      text: readFileSync(f, "utf8"),
    }));
    const writers = files
      .filter((f) => /scattered:\s*\{\s*checked/.test(f.text))
      .map((f) => f.path);
    expect(writers).toEqual(["lib/health/fetch-failure-stats.ts"]);
    const callers = files
      .filter(
        (f) =>
          f.path !== "lib/health/fetch-failure-stats.ts" &&
          /\b(recordSweepFailures|overrideFromDetailJsonLd)\b/.test(f.text),
      )
      .map((f) => f.path)
      .sort();
    expect(callers).toEqual([
      "lib/jsonld/detail-override.ts",
      "lib/store/cleanup-eventbrite.ts",
      "sources/eventbrite.ts",
      "sources/gardens-by-the-bay.ts",
      "sources/luma.ts",
      "sources/meetup.ts",
      "sources/national-gallery.ts",
      "sources/nparks.ts",
      "sources/sentosa.ts",
      "sources/sistic.ts",
      "sources/stb.ts",
    ]);
  });
});
