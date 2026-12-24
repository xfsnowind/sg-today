import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { SCHEDULE_GROUPS } from "../../src/lib/run/scraper-schedule.js";
import {
  slotStart,
  TRIGGER_CRON,
  WATCHDOG_CRON,
} from "../../../../workers/scraper-trigger/src/plan.js";
import { slotStart as guardSlotStart } from "../../../../scripts/scraper-run-guard.mjs";

// Three places agree on when the daily scrape starts: SCHEDULE_GROUPS (what
// /admin/scrapers shows), the trigger worker's wrangler.toml crons (what
// actually fires it), and the Actions backup guard's notion of "today's slot"
// (what decides whether the backup schedule skips itself).

const __dirname = dirname(fileURLToPath(import.meta.url));
const WRANGLER = readFileSync(
  resolve(__dirname, "../../../../workers/scraper-trigger/wrangler.toml"),
  "utf-8",
);

function wranglerCrons(toml: string): string[] {
  const line = toml.match(/^crons\s*=\s*\[([^\]]*)\]/m);
  if (!line) return [];
  return [...line[1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
}

const hourOf = (cron: string) => Number(cron.split(" ")[1]);
const minuteOf = (cron: string) => Number(cron.split(" ")[0]);

describe("scraper-trigger worker ↔ schedule config", () => {
  it("wrangler.toml declares exactly the trigger and watchdog crons", () => {
    expect(wranglerCrons(WRANGLER)).toEqual([TRIGGER_CRON, WATCHDOG_CRON]);
  });

  it("the trigger cron is SCHEDULE_GROUPS.daily.cronUtc", () => {
    expect(TRIGGER_CRON).toBe(SCHEDULE_GROUPS.daily.cronUtc);
  });

  // The watchdog judges the trigger's slot, so it must fire after it on the
  // same UTC day — and leave a normal run (5–17 min) time to start.
  it("the watchdog fires 1–4h after the trigger, before the slot rolls over", () => {
    const gapMin =
      hourOf(WATCHDOG_CRON) * 60 +
      minuteOf(WATCHDOG_CRON) -
      (hourOf(TRIGGER_CRON) * 60 + minuteOf(TRIGGER_CRON));
    expect(gapMin).toBeGreaterThanOrEqual(60);
    expect(gapMin).toBeLessThanOrEqual(240);
    expect(hourOf(WATCHDOG_CRON)).toBeLessThan(24);
  });

  it("names the repository it dispatches in wrangler.toml", () => {
    expect(WRANGLER).toMatch(/^GITHUB_REPO\s*=\s*"[\w.-]+\/[\w.-]+"/m);
  });

  it("the Actions backup guard and the worker agree on the slot", () => {
    for (const iso of [
      "2026-12-07T18:59:59Z",
      "2026-12-07T19:00:00Z",
      "2026-12-07T21:00:00Z",
      "2026-12-08T05:37:00Z",
    ]) {
      expect(guardSlotStart(Date.parse(iso))).toBe(slotStart(Date.parse(iso)));
    }
  });
});
