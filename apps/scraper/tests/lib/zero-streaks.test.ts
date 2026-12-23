import { describe, it, expect } from "vitest";
import { computeStreaksFromRows, KNOWN_EMPTY_SOURCES } from "../../src/lib/health/zero-streaks.js";

/** Build a run row at 03:00 SGT (19:00 UTC previous day) for an SGT day. */
function run(source: string, sgtDay: string, found: number, status = "success") {
  const utc = new Date(`${sgtDay}T03:00:00+08:00`).toISOString();
  return { source, started_at: utc, events_found: found, status };
}

describe("computeStreaksFromRows", () => {
  it("counts consecutive dry SGT days ending today", () => {
    const rows = [
      run("sportshub", "2026-08-24", 0),
      run("sportshub", "2026-08-23", 0),
      run("sportshub", "2026-08-22", 0),
      run("sportshub", "2026-08-21", 12),
    ];
    expect(computeStreaksFromRows(rows, "2026-08-24").sportshub).toBe(3);
  });

  it("reports no streak for a healthy source", () => {
    const rows = [run("nlb", "2026-08-24", 301), run("nlb", "2026-08-23", 319)];
    expect(computeStreaksFromRows(rows, "2026-08-24").nlb).toBeUndefined();
  });

  it("does not inflate the streak when a source runs twice in one day", () => {
    // Row-based counting would say 4; the streak is 2 DAYS.
    const rows = [
      run("mandai", "2026-08-24", 0),
      { ...run("mandai", "2026-08-24", 0), started_at: "2026-08-24T12:00:00Z" },
      run("mandai", "2026-08-23", 0),
      { ...run("mandai", "2026-08-23", 0), started_at: "2026-08-23T12:00:00Z" },
      run("mandai", "2026-08-22", 9),
    ];
    expect(computeStreaksFromRows(rows, "2026-08-24").mandai).toBe(2);
  });

  it("breaks the streak when any run that day found events", () => {
    // Same day, one dry run and one good run — the day is not dry.
    const rows = [
      run("gbtb", "2026-08-24", 0),
      { ...run("gbtb", "2026-08-24", 21), started_at: "2026-08-24T12:00:00Z" },
      run("gbtb", "2026-08-23", 0),
    ];
    expect(computeStreaksFromRows(rows, "2026-08-24").gbtb).toBeUndefined();
  });

  it("skips days with no run rather than counting them as dry", () => {
    // The cron may not have fired; only an OBSERVED zero extends the streak.
    const rows = [
      run("esplanade", "2026-08-24", 0),
      // no row for 08-23
      run("esplanade", "2026-08-22", 0),
      run("esplanade", "2026-08-21", 137),
    ];
    expect(computeStreaksFromRows(rows, "2026-08-24").esplanade).toBe(2);
  });

  it("ignores non-success rows so a thrown run is not counted as a dry day", () => {
    const rows = [run("sistic", "2026-08-24", 0, "failed"), run("sistic", "2026-08-23", 324)];
    expect(computeStreaksFromRows(rows, "2026-08-24").sistic).toBeUndefined();
  });

  it("tracks each source independently", () => {
    const rows = [
      run("sportshub", "2026-08-24", 0),
      run("sportshub", "2026-08-23", 0),
      run("nlb", "2026-08-24", 301),
      run("mandai", "2026-08-24", 0),
    ];
    const s = computeStreaksFromRows(rows, "2026-08-24");
    expect(s).toEqual({ sportshub: 2, mandai: 1 });
  });
});

describe("KNOWN_EMPTY_SOURCES", () => {
  it("contains activesg, which returns 0 by design (HubSpot needs browser context)", () => {
    expect(KNOWN_EMPTY_SOURCES.has("activesg")).toBe(true);
  });

  it("does not contain sources whose emptiness is a real break", () => {
    // Guard against someone "silencing" a real outage by adding it here.
    for (const s of ["sportshub", "esplanade", "mandai", "heritage-museum", "heritage-fest"]) {
      expect(KNOWN_EMPTY_SOURCES.has(s)).toBe(false);
    }
  });
});
