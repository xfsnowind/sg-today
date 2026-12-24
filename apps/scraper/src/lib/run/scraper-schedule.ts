// Single source of truth for scraper cron cadence.
//
// Consumed by:
//   - apps/scraper/src/index.ts          (long-running `--cron` mode)
//   - apps/web/lib/admin/scraper-schedule.ts   (re-export → /admin/scrapers)
//   - apps/scraper/tests/scraper-schedule.test.ts (yaml parity test)
//
// Production is started by the Cloudflare worker `workers/scraper-trigger`,
// whose cron is `cronUtc` (its wrangler.toml, pinned by
// tests/scraper-trigger/config-parity.test.ts). `.github/workflows/scraper.yml`
// keeps `backupCronUtc` as a guarded backup (tests/scraper-schedule.test.ts).
// This module also stores the SGT crontab for `node-cron` (which honours the
// `timezone` option). Change one, change all three — the parity tests fail
// otherwise.

export type ScraperGroup = "scrape" | "disabled";

export interface ScheduleGroupSpec {
  /** Crontab in Asia/Singapore — fed to node-cron with `timezone: "Asia/Singapore"`. */
  readonly cronSgt: string;
  /** UTC equivalent — the primary trigger, `workers/scraper-trigger/wrangler.toml`. */
  readonly cronUtc: string;
  /**
   * The Actions schedule in `.github/workflows/scraper.yml`: a BACKUP that
   * skips itself when the worker's run exists (scripts/scraper-run-guard.mjs).
   * Off the top of the hour, the time GitHub's docs say schedules are delayed
   * or dropped.
   */
  readonly backupCronUtc: string;
  readonly timezone: "Asia/Singapore";
  /** Human-readable label shown in /admin/scrapers. */
  readonly label: string;
}

// History: fast (02:00) + slow (04:00) merged into one `scrape` group
// 2026-08-15; dedup's 04:00 slot merged in 2026-08-28 after Actions delayed the
// scrape trigger 7h26m and then dropped the dedup trigger. Ordering now lives
// in `lib/run/run-daily.ts`, not in the cron gap. 2026-12-08: the trigger moved
// from Actions' schedule to a Cloudflare cron — that week Actions started the
// 19:00 UTC schedule 5–20h late daily and dropped it on 12-03 and 12-08 (no
// scrape, no digest, no alert).
//
// Constraints: the slot must stay clear of SGT midnight (/admin/runs clusters
// sessions by a 30-min gap and pages by DAY, so a straddling session renders as
// two wrong halves), and cadence stays once-daily — meetup's ToS §5.4 posture
// (docs/legal-compliance-audit.md) depends on it, so split meetup out rather
// than raising this.
export const SCHEDULE_GROUPS = {
  daily: {
    cronSgt: "0 3 * * *",
    cronUtc: "0 19 * * *",
    backupCronUtc: "41 19 * * *",
    timezone: "Asia/Singapore",
    label: "Daily at 03:00 SGT",
  },
} as const satisfies Record<string, ScheduleGroupSpec>;

export interface ScraperSchedule {
  source: string;
  label: string;
  group: ScraperGroup;
  /** SGT crontab (empty string when disabled). */
  cron: string;
  timezone: string;
  frequency: string;
  enabled: boolean;
  disabledReason?: string;
}

const daily = SCHEDULE_GROUPS.daily;

const SCRAPE_DEFAULTS = {
  group: "scrape" as const,
  cron: daily.cronSgt,
  timezone: daily.timezone,
  frequency: daily.label,
  enabled: true,
};

// Every enabled row here MUST correspond to an entry in
// `lib/run/orchestrator.ts:ALL_SOURCES` — this list is the operator-facing
// inventory on /admin/scrapers, and the two had silently drifted (luma /
// heritage-museum / heritage-fest were scraped but unlisted, so the page
// reported 14 sources where 17 were running). A test pins them together.
const SCHEDULES: ScraperSchedule[] = [
  // Paginated APIs / hydration blobs
  { source: "eventbrite", label: "Eventbrite", ...SCRAPE_DEFAULTS },
  { source: "sistic", label: "SISTIC", ...SCRAPE_DEFAULTS },
  { source: "onepa", label: "OnePA (PAssion)", ...SCRAPE_DEFAULTS },
  { source: "luma", label: "Luma", ...SCRAPE_DEFAULTS },

  // HTML-heavy or rate-limited
  { source: "visitsg", label: "VisitSingapore (STB)", ...SCRAPE_DEFAULTS },
  { source: "gbtb", label: "Gardens by the Bay", ...SCRAPE_DEFAULTS },
  { source: "natgallery", label: "National Gallery Singapore", ...SCRAPE_DEFAULTS },
  { source: "sentosa", label: "Sentosa", ...SCRAPE_DEFAULTS },
  { source: "nparks", label: "NParks", ...SCRAPE_DEFAULTS },
  { source: "sportshub", label: "Singapore Sports Hub", ...SCRAPE_DEFAULTS },
  { source: "esplanade", label: "Esplanade", ...SCRAPE_DEFAULTS },
  { source: "nlb", label: "National Library Board", ...SCRAPE_DEFAULTS },
  { source: "mandai", label: "Mandai Wildlife Reserve", ...SCRAPE_DEFAULTS },
  { source: "activesg", label: "ActiveSG", ...SCRAPE_DEFAULTS },
  // Meetup: ToS §5.4 forbids commercial scraping and robots.txt blocks /gql*
  // (docs/legal-compliance-audit.md). It is kept enabled but deliberately at
  // ONCE-DAILY cadence to hold volume and visibility low. Before raising this
  // group's frequency, split meetup back out into its own slower slot rather
  // than letting it inherit the new cadence.
  { source: "meetup", label: "Meetup", ...SCRAPE_DEFAULTS },

  // Disabled
  // heritage.sg's CloudFront returns HTTP 403 to datacenter ASNs. Verified
  // 2026-08-24 from the Azure `eastus` GitHub runner and an unrelated cloud
  // proxy; the same parsers return 13 and 127 events from a Singapore IP, and
  // robots.txt allows all. So the block is IP-based, not a parser break and not
  // a ToS refusal — nothing in this repo can fix it, and it stayed dry for 43
  // consecutive days while occupying the digest's ACTION REQUIRED line daily.
  //
  // Disabled rather than deleted, and deliberately NOT added to
  // KNOWN_EMPTY_SOURCES: silencing a live source that still 403s is what that
  // set's guard test exists to prevent. Disabling stops the request entirely,
  // so there is no failure left to report. `sources/heritage.ts` and its tests
  // are kept intact — re-enable both rows here the day an SG egress path
  // (residential proxy / self-hosted SG runner) exists.
  {
    source: "heritage-museum",
    label: "Heritage (NHB Museums)",
    group: "disabled",
    cron: "",
    timezone: "Asia/Singapore",
    frequency: "Disabled",
    enabled: false,
    disabledReason: "heritage.sg CloudFront 403s datacenter IPs — needs an SG egress path",
  },
  {
    source: "heritage-fest",
    label: "Singapore HeritageFest",
    group: "disabled",
    cron: "",
    timezone: "Asia/Singapore",
    frequency: "Disabled",
    enabled: false,
    disabledReason: "heritage.sg CloudFront 403s datacenter IPs — needs an SG egress path",
  },
  {
    source: "reddit",
    label: "Reddit (r/singapore)",
    group: "disabled",
    cron: "",
    timezone: "Asia/Singapore",
    frequency: "Disabled",
    enabled: false,
    disabledReason: "Temporarily disabled — low content quality",
  },
];

export function getScraperSchedules(): ScraperSchedule[] {
  return SCHEDULES;
}
