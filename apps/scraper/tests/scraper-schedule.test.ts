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

  // 2026-08-15: the fast/slow split was merged into one `scrape` group. The
  // split's only remaining justification was a cadence difference (fast used
  // to run twice daily) that had already been removed, and the labels had
  // become actively misleading — the 4-source "fast" group measured 5-7 min
  // against the 13-source "slow" group's 2-3.5 min. dedup deliberately KEEPS
  // its own slot: it must follow every source, and it is the one step that
  // can still repair data when the scrape job itself dies.
  it("yaml exposes exactly two cron entries (scrape / dedup)", () => {
    expect(yamlCrons).toHaveLength(2);
  });

  it("scrape cron in yaml matches SCHEDULE_GROUPS.scrape.cronUtc", () => {
    expect(yamlCrons).toContain(SCHEDULE_GROUPS.scrape.cronUtc);
  });

  it("dedup cron in yaml matches SCHEDULE_GROUPS.dedup.cronUtc", () => {
    expect(yamlCrons).toContain(SCHEDULE_GROUPS.dedup.cronUtc);
  });

  // Two jobs must never share a crontab: the workflow's dispatch `case`
  // keys off `github.event.schedule`, so a shared string would match only
  // the first branch and the other step would silently stop running.
  it("scrape and dedup occupy distinct cron slots", () => {
    expect(SCHEDULE_GROUPS.scrape.cronUtc).not.toBe(SCHEDULE_GROUPS.dedup.cronUtc);
  });

  // dedup collapses duplicates ACROSS sources, so every source has to be in
  // the DB first.
  it("dedup runs after scrape", () => {
    const scrapeHour = Number(SCHEDULE_GROUPS.scrape.cronSgt.split(" ")[1]);
    const dedupHour = Number(SCHEDULE_GROUPS.dedup.cronSgt.split(" ")[1]);
    expect(dedupHour).toBeGreaterThan(scrapeHour);
  });

  it("SGT and UTC crontabs are 8h apart for each group", () => {
    // SGT = UTC + 8 → every SGT hour `H` is UTC hour `(H + 16) mod 24`
    for (const group of [SCHEDULE_GROUPS.scrape, SCHEDULE_GROUPS.dedup]) {
      const sgtHour = Number(group.cronSgt.split(" ")[1]);
      const utcHour = Number(group.cronUtc.split(" ")[1]);
      expect((sgtHour + 16) % 24).toBe(utcHour);
    }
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
      if (row.group === "scrape") expect(row.cron).toBe(SCHEDULE_GROUPS.scrape.cronSgt);
      if (row.group === "disabled") expect(row.cron).toBe("");
    }
  });

  it("each row's frequency label matches its group's label", () => {
    for (const row of rows) {
      if (row.group === "scrape") expect(row.frequency).toBe(SCHEDULE_GROUPS.scrape.label);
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
