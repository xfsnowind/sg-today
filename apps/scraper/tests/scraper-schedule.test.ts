import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { SCHEDULE_GROUPS, getScraperSchedules } from "../src/lib/scraper-schedule.js";

// `.github/workflows/scraper.yml` is the GitHub Actions cron contract;
// SCHEDULE_GROUPS is what /admin/scrapers and the long-running scheduler
// read. They MUST stay in sync — this test pins both to the same UTC
// crontab strings so a one-sided edit fails CI.

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORKFLOW_PATH = resolve(__dirname, "../../../.github/workflows/scraper.yml");

function extractCronUtcs(yaml: string): string[] {
  const matches = [...yaml.matchAll(/-\s+cron:\s*"([^"]+)"/g)];
  return matches.map((m) => m[1]);
}

describe("SCHEDULE_GROUPS parity with .github/workflows/scraper.yml", () => {
  const yaml = readFileSync(WORKFLOW_PATH, "utf-8");
  const yamlCrons = extractCronUtcs(yaml);

  // dedup's separate slot merged in 2026-08-28: Actions delayed that morning's
  // scrape trigger 7h26m and then dropped the dedup trigger, so a cron gap
  // never really ordered them. Ordering + failure isolation now live in
  // lib/run-daily.ts (see run-daily.test.ts).
  it("yaml exposes exactly one cron entry (scrape → dedup in a single job)", () => {
    expect(yamlCrons).toHaveLength(1);
  });

  it("the single cron in yaml matches SCHEDULE_GROUPS.daily.cronUtc", () => {
    expect(yamlCrons).toContain(SCHEDULE_GROUPS.daily.cronUtc);
  });

  // A leftover dispatch `case` branch would be dead code that skips a step.
  it("routes the scheduled run through the combined all mode", () => {
    expect(yaml).toMatch(/mode=all/);
  });

  it("SGT and UTC crontabs are 8h apart for each group", () => {
    // SGT = UTC + 8 → every SGT hour `H` is UTC hour `(H + 16) mod 24`
    for (const group of Object.values(SCHEDULE_GROUPS)) {
      const sgtHour = Number(group.cronSgt.split(" ")[1]);
      const utcHour = Number(group.cronUtc.split(" ")[1]);
      expect((sgtHour + 16) % 24).toBe(utcHour);
    }
  });

  // /admin/runs clusters sessions by a 30-min gap and pages by DAY, so a run
  // straddling SGT midnight renders as two wrong halves. Combined job ~7-12 min.
  it("keeps the daily run clear of SGT midnight", () => {
    const hour = Number(SCHEDULE_GROUPS.daily.cronSgt.split(" ")[1]);
    expect(hour).toBeGreaterThanOrEqual(1);
    expect(hour).toBeLessThan(23);
  });

  // `--mode all` exits 1 on a dedup-only failure too, but the scrape already
  // wrote fresh events — gating on success() alone would leave SSG stale a day.
  it("still refreshes SSG when only the dedup half failed", () => {
    const step = yaml.slice(yaml.indexOf("Trigger Cloudflare Pages redeploy"));
    const ifLine = step.slice(0, step.indexOf("\n        env:"));
    // `success()` alone would skip the redeploy on a dedup-only failure.
    expect(ifLine).not.toMatch(/if:\s*\$\{\{\s*success\(\)\s*&&/);
    // `always()` would fire it even when the scrape itself died with no data.
    expect(ifLine).not.toMatch(/always\(\)/);
    expect(ifLine).toMatch(/scrape_ok/);
  });

  // continue-on-error alone would report success with a dead step.
  it("re-fails the job when the scraper step failed", () => {
    expect(yaml).toMatch(/continue-on-error: true/);
    expect(yaml).toMatch(/steps\.run\.outcome == 'failure'/);
  });

  // Round-7 REL-1: a step's own env: block is NOT available to that same
  // step's if: expression, so gating the CF redeploy on `env.CF_HOOK != ''`
  // in the if: made it ALWAYS skip — the SSG redeploy hook never fired. The
  // unset-secret check must live in the run script instead.
  it("gates the Cloudflare redeploy on the secret inside the run script, not the step if:", () => {
    expect(yaml).not.toMatch(/if:.*env\.CF_HOOK/);
    expect(yaml).toMatch(/if \[ -z "\$CF_HOOK" \]/);
  });
});

describe("getScraperSchedules row → group mapping", () => {
  const rows = getScraperSchedules();

  it("each scrape row's cron matches the scrape group's SGT cron", () => {
    for (const row of rows) {
      if (row.group === "scrape") expect(row.cron).toBe(SCHEDULE_GROUPS.daily.cronSgt);
      if (row.group === "disabled") expect(row.cron).toBe("");
    }
  });

  it("each row's frequency label matches its group's label", () => {
    for (const row of rows) {
      if (row.group === "scrape") expect(row.frequency).toBe(SCHEDULE_GROUPS.daily.label);
    }
  });

  // The schedule list is the operator-facing inventory on /admin/scrapers. It
  // had silently drifted from the orchestrator: luma / heritage-museum /
  // heritage-fest were being scraped but never listed, so an admin reading the
  // page saw 14 sources where 17 were running. Pin the two lists together.
  /**
   * heritage-museum / heritage-fest disabled 2026-08-26 after 43 consecutive dry
   * days. heritage.sg's CloudFront returns 403 to datacenter ASNs (verified from
   * the Azure `eastus` runner and an unrelated cloud proxy); the parsers return
   * 13 and 127 events from a Singapore IP, so nothing in this repo can fix it.
   *
   * Pinned because the two failure modes must not be confused: DISABLED means no
   * request is issued, so there is no failure to report. Putting the sources in
   * KNOWN_EMPTY_SOURCES instead would have kept requesting and then hidden the
   * 403 — see the guard in zero-streaks.test.ts.
   */
  it("keeps the geo-blocked heritage sources disabled, not silenced", () => {
    for (const source of ["heritage-museum", "heritage-fest"]) {
      const row = rows.find((r) => r.source === source);
      expect(row, `${source} must stay listed so /admin/scrapers explains the gap`).toBeDefined();
      expect(row!.enabled).toBe(false);
      expect(row!.group).toBe("disabled");
      // The reason has to name the cause; "broken" would send the next reader
      // looking for a selector bug that does not exist.
      expect(row!.disabledReason).toMatch(/403|egress/i);
      // A disabled source must not carry a cron, or the workflow would still fire.
      expect(row!.cron).toBe("");
    }
  });

  it("lists every source the orchestrator actually scrapes", () => {
    const listed = rows
      .filter((r) => r.enabled)
      .map((r) => r.source)
      .sort();
    expect(listed).toEqual(
      [
        "activesg",
        "esplanade",
        "eventbrite",
        "gbtb",
        "luma",
        "mandai",
        "meetup",
        "natgallery",
        "nlb",
        "nparks",
        "onepa",
        "sentosa",
        "sistic",
        "sportshub",
        "visitsg",
      ].sort(),
    );
  });
});
