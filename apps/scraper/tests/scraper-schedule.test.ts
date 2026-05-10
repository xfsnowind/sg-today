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

  it("yaml exposes exactly three cron entries (fast / slow / dedup)", () => {
    expect(yamlCrons).toHaveLength(3);
  });

  it("fast cron in yaml matches SCHEDULE_GROUPS.fast.cronUtc", () => {
    expect(yamlCrons).toContain(SCHEDULE_GROUPS.fast.cronUtc);
  });

  it("slow cron in yaml matches SCHEDULE_GROUPS.slow.cronUtc", () => {
    expect(yamlCrons).toContain(SCHEDULE_GROUPS.slow.cronUtc);
  });

  it("dedup cron in yaml matches SCHEDULE_GROUPS.dedup.cronUtc", () => {
    expect(yamlCrons).toContain(SCHEDULE_GROUPS.dedup.cronUtc);
  });

  it("SGT and UTC crontabs are 8h apart for each group", () => {
    // SGT = UTC + 8 → every SGT hour `H` is UTC hour `(H + 16) mod 24`
    for (const group of [SCHEDULE_GROUPS.fast, SCHEDULE_GROUPS.slow, SCHEDULE_GROUPS.dedup]) {
      const sgtHour = Number(group.cronSgt.split(" ")[1]);
      const utcHour = Number(group.cronUtc.split(" ")[1]);
      expect((sgtHour + 16) % 24).toBe(utcHour);
    }
  });
});

describe("getScraperSchedules row → group mapping", () => {
  const rows = getScraperSchedules();

  it("each fast/slow row's cron matches its group's SGT cron", () => {
    for (const row of rows) {
      if (row.group === "fast") expect(row.cron).toBe(SCHEDULE_GROUPS.fast.cronSgt);
      if (row.group === "slow") expect(row.cron).toBe(SCHEDULE_GROUPS.slow.cronSgt);
      if (row.group === "disabled") expect(row.cron).toBe("");
    }
  });

  it("each row's frequency label matches its group's label", () => {
    for (const row of rows) {
      if (row.group === "fast") expect(row.frequency).toBe(SCHEDULE_GROUPS.fast.label);
      if (row.group === "slow") expect(row.frequency).toBe(SCHEDULE_GROUPS.slow.label);
    }
  });
});
