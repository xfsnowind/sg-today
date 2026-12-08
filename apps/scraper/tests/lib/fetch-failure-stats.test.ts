import { describe, it, expect, beforeEach } from "vitest";
import {
  recordFetchFailure,
  drainFetchFailures,
  resetFetchFailures,
  MAX_LISTED_URLS,
  MAX_TRACKED_URLS,
} from "../../src/lib/fetch-failure-stats.js";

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
