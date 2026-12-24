import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { SCHEDULE_GROUPS, getScraperSchedules } from "../src/lib/run/scraper-schedule.js";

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
  // lib/run/run-daily.ts (see run-daily.test.ts).
  it("yaml exposes exactly one cron entry (scrape → dedup in a single job)", () => {
    expect(yamlCrons).toHaveLength(1);
  });

  // 2026-12-08: the daily trigger moved to the Cloudflare worker
  // workers/scraper-trigger (cronUtc, pinned by
  // tests/scraper-trigger/config-parity.test.ts). Actions had started the
  // 19:00 UTC schedule 5–20h late every day that week and dropped it on 12-03
  // and 12-08. The yaml keeps a schedule only as a guarded backup.
  it("the single cron in yaml is the backup, SCHEDULE_GROUPS.daily.backupCronUtc", () => {
    expect(yamlCrons).toEqual([SCHEDULE_GROUPS.daily.backupCronUtc]);
    expect(SCHEDULE_GROUPS.daily.backupCronUtc).not.toBe(SCHEDULE_GROUPS.daily.cronUtc);
  });

  // GitHub's docs: the start of every hour is the high-load time when
  // scheduled runs are delayed, and "some queued jobs may be dropped".
  it("the backup cron is off the top of the hour", () => {
    expect(Number(SCHEDULE_GROUPS.daily.backupCronUtc.split(" ")[0])).not.toBe(0);
  });

  // The backup's guard measures "today" from the primary slot, so a backup
  // delivered on time must land after the primary on the same UTC day.
  it("the backup cron's nominal time is after the primary trigger, same UTC day", () => {
    const minutes = (cron: string) => {
      const [m, h] = cron.split(" ").map(Number);
      return h! * 60 + m!;
    };
    expect(minutes(SCHEDULE_GROUPS.daily.backupCronUtc)).toBeGreaterThan(
      minutes(SCHEDULE_GROUPS.daily.cronUtc),
    );
  });

  // Without the guard, every normal day scrapes twice: once from the worker
  // at 03:00 SGT, again when Actions delivers the late backup trigger.
  describe("backup guard", () => {
    const job = (name: string) => {
      const start = yaml.indexOf(`\n  ${name}:\n`);
      expect(start).toBeGreaterThan(-1);
      const rest = yaml.slice(start + 1);
      const next = rest.slice(1).search(/\n {2}\w[\w-]*:\n/);
      return next === -1 ? rest : rest.slice(0, next + 1);
    };

    it("runs the guard script only for the scheduled trigger", () => {
      const guard = job("guard");
      expect(guard).toMatch(/if: \$\{\{ github\.event_name == 'schedule' \}\}/);
      expect(guard).toMatch(/node scripts\/scraper-run-guard\.mjs/);
      expect(guard).toMatch(/actions: read/);
      expect(guard).toMatch(/skip: \$\{\{ steps\.guard\.outputs\.skip \}\}/);
    });

    // `!cancelled()` so a skipped guard (every dispatch) or a FAILED guard
    // still scrapes: a duplicate run is harmless, a missing one is the bug.
    it("the scrape job waits for the guard and skips only on its explicit yes", () => {
      const scrape = job("scrape");
      expect(scrape).toMatch(/needs: guard/);
      expect(scrape).toMatch(
        /if: \$\{\{ !cancelled\(\) && needs\.guard\.outputs\.skip != 'true' \}\}/,
      );
    });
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

  // The step that rebuilds the site after a scrape. Every public page is a
  // build-time prerender (Cloudflare next-on-pages has no ISR), so this is the
  // only daily rebuild: without it fresh events, and "today" itself, reach the
  // site only at the next push.
  const rebuild = () => {
    const step = yaml.slice(yaml.indexOf("Rebuild the site with the fresh events"));
    return step.slice(0, step.indexOf("\n      - name:"));
  };
  const rebuildIf = () =>
    rebuild()
      .split("\n")
      .find((l) => l.trim().startsWith("if:")) ?? "";

  // Until 2026-12-05 the dispatch was gated on a SCRAPE_OK marker, and a
  // 00:05 SGT scheduled deploy covered the days the scrape failed (three in a
  // row, 2026-11-28..30) — two deploys a day. A failed scrape leaves the DB as
  // the previous runs wrote it, which is exactly what that scheduled deploy
  // published, and a rebuild still rolls "today" over. So the dispatch now runs
  // whatever the scrape's outcome, and deploy.yml has no schedule.
  it("rebuilds the site whether or not the scrape succeeded", () => {
    expect(rebuildIf()).not.toMatch(/scrape_ok/);
    expect(rebuildIf()).not.toMatch(/steps\.run\.(outcome|conclusion)/);
    // Nothing greps the old marker or writes the old step output.
    expect(yaml).not.toMatch(/grep[^\n]*SCRAPE_OK/);
    expect(yaml).not.toMatch(/scrape_ok=/);
    // A manual `--mode dedup` dispatch rarely changes the prerendered payload.
    expect(rebuildIf()).toMatch(/steps\.step\.outputs\.mode != 'dedup'/);
  });

  // `always()` would also dispatch after a cancelled job or a failed install,
  // where the run step never ran. The run step's continue-on-error keeps the
  // implicit success() true when only the scraper failed.
  it("does not dispatch after a cancelled job or a failed setup step", () => {
    expect(rebuildIf()).not.toMatch(/always\(\)|failure\(\)/);
    const run = yaml.slice(yaml.indexOf("- name: Run scraper"));
    expect(run.slice(0, run.indexOf("\n      - name:"))).toMatch(/continue-on-error: true/);
  });

  // The re-fail step exits 1, which skips every later step: the dispatch must
  // come before it or a failed scrape would leave the site on yesterday.
  it("dispatches before the step that re-fails the job", () => {
    const dispatchAt = yaml.indexOf("- name: Rebuild the site with the fresh events");
    const refailAt = yaml.indexOf("- name: Fail the job if the scraper step failed");
    expect(dispatchAt).toBeGreaterThan(yaml.indexOf("- name: Run scraper"));
    expect(refailAt).toBeGreaterThan(dispatchAt);
  });

  // continue-on-error alone would report success with a dead step.
  it("re-fails the job when the scraper step failed", () => {
    expect(yaml).toMatch(/continue-on-error: true/);
    expect(yaml).toMatch(/steps\.run\.outcome == 'failure'/);
  });

  // 2026-12-02: the redeploy POSTed to CLOUDFLARE_DEPLOY_HOOK, a secret that
  // was never set, so it printed "unset — skipping" on every run and no scrape
  // ever refreshed the site; the Cloudflare Git builds behind such a hook serve
  // 404s anyway. Production is built by deploy.yml, whose workflow_dispatch
  // always deploys — and a workflow_dispatch created with GITHUB_TOKEN is one of
  // the two events that DOES start a run.
  it("dispatches the Deploy workflow, not the unset Cloudflare hook", () => {
    expect(yaml).not.toMatch(/secrets\.CLOUDFLARE_DEPLOY_HOOK/);
    expect(rebuild()).toMatch(/gh workflow run deploy\.yml/);
    expect(rebuild()).toMatch(/GH_TOKEN: \$\{\{ github\.token \}\}/);
    expect(yaml).toMatch(/permissions:\n\s+contents: read\n\s+actions: write/);
  });

  // A dispatch that fails leaves the site a day stale — never silently.
  it("fails the job when the dispatch fails", () => {
    expect(rebuild()).toMatch(/::error::/);
    expect(rebuild()).toMatch(/exit 1/);
    // There is no scheduled deploy left to fall back on.
    expect(rebuild()).not.toMatch(/scheduled deploy|00:05/);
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

  it("runs every active scraper in one group daily at 03:00 SGT", () => {
    for (const s of rows.filter((r) => r.enabled)) {
      expect(s.group).toBe("scrape");
      expect(s.cron).toBe("0 3 * * *");
      expect(s.timezone).toBe("Asia/Singapore");
      expect(s.frequency).toMatch(/daily at 03:00/i);
    }
  });

  // The old "fast"/"slow" labels had inverted against reality (the 4-source
  // fast group measured 5-7 min vs the 13-source slow group's 2-3.5 min).
  // Assert they are gone so a partial revert can't reintroduce them.
  it("no longer exposes fast/slow groups", () => {
    expect(rows.some((s) => s.group === ("fast" as string))).toBe(false);
    expect(rows.some((s) => s.group === ("slow" as string))).toBe(false);
  });

  it("marks reddit as disabled with a reason", () => {
    const reddit = rows.find((s) => s.source === "reddit");
    expect(reddit).toBeDefined();
    expect(reddit?.enabled).toBe(false);
    expect(reddit?.disabledReason).toMatch(/low content quality/i);
  });

  it("each schedule has a human-readable label distinct from the source key", () => {
    for (const s of rows) {
      expect(s.label.length).toBeGreaterThan(0);
    }
    const labels = rows.map((s) => s.label);
    expect(new Set(labels).size).toBe(labels.length);
  });
});
