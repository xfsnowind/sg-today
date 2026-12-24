import { describe, it, expect } from "vitest";
import { parseStepMode, VALID_MODES } from "../../src/lib/run/parse-step-mode.js";

describe("parseStepMode", () => {
  // 2026-08-28: `all` joined the set when scrape + dedup merged into a single
  // cron slot. It is what the scheduled Actions run fires, so a regression here
  // stops the entire daily pipeline (index.ts exits 1 on an unknown mode).
  // `scrape` / `dedup` stay for manual single-step dispatch.
  it("exposes exactly the three post-merge modes", () => {
    expect([...VALID_MODES]).toEqual(["all", "scrape", "dedup"]);
  });

  it("resolves each valid mode", () => {
    expect(parseStepMode(["--mode", "all"])).toEqual({ mode: "all" });
    expect(parseStepMode(["--mode", "scrape"])).toEqual({ mode: "scrape" });
    expect(parseStepMode(["--mode", "dedup"])).toEqual({ mode: "dedup" });
  });

  it("returns mode null when --mode is absent (caller falls back to --cron / once)", () => {
    expect(parseStepMode([])).toEqual({ mode: null });
    expect(parseStepMode(["--cron"])).toEqual({ mode: null });
  });

  it("returns mode null when --mode is the last arg with no value", () => {
    expect(parseStepMode(["--mode"])).toEqual({ mode: null });
  });

  // 2026-08-15 fast/slow merge: these must NOT exit 1. A stale
  // workflow_dispatch choice or a bookmarked command line hitting an unknown
  // flag reads as a broken scraper rather than a renamed one.
  it("maps the deprecated fast/slow aliases onto scrape and reports the alias", () => {
    expect(parseStepMode(["--mode", "fast"])).toEqual({
      mode: "scrape",
      deprecatedFrom: "fast",
    });
    expect(parseStepMode(["--mode", "slow"])).toEqual({
      mode: "scrape",
      deprecatedFrom: "slow",
    });
  });

  it("flags an unrecognised value as invalid rather than resolving it", () => {
    const result = parseStepMode(["--mode", "bogus"]);
    expect(result.mode).toBeNull();
    expect(result.invalid).toBe("bogus");
    // Must not be mistaken for "flag absent" — the caller exits 1 on invalid.
    expect(result.deprecatedFrom).toBeUndefined();
  });

  it("reads the value following the flag, not a positional elsewhere", () => {
    expect(parseStepMode(["--source", "luma", "--mode", "dedup"])).toEqual({ mode: "dedup" });
  });
});
