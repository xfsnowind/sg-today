// Single source of truth for scraper cron cadence.
//
// Consumed by:
//   - apps/scraper/src/index.ts          (long-running `--cron` mode)
//   - apps/web/lib/scraper-schedule.ts   (re-export → /admin/scrapers)
//   - apps/scraper/tests/scraper-schedule.test.ts (yaml parity test)
//
// `.github/workflows/scraper.yml` runs in UTC; this module stores the SGT
// crontab for `node-cron` (which honours the `timezone` option) plus the
// UTC equivalent for parity-checking the workflow file. If you change one,
// change the other and update the yaml — the parity test will fail
// otherwise.

export type ScraperGroup = "scrape" | "disabled";

export interface ScheduleGroupSpec {
  /** Crontab in Asia/Singapore — fed to node-cron with `timezone: "Asia/Singapore"`. */
  readonly cronSgt: string;
  /** UTC equivalent — must match `.github/workflows/scraper.yml`. */
  readonly cronUtc: string;
  readonly timezone: "Asia/Singapore";
  /** Human-readable label shown in /admin/scrapers. */
  readonly label: string;
}

// 2026-08-10: shifted fast 00:00→02:00 and slow 03:00→04:00 SGT. dedup moved
// 04:00→05:00 to stay AFTER slow — it collapses duplicates across sources, so
// every source must already be in the DB. (Sharing a crontab with slow would
// also have broken the workflow's dispatch `case`, which keys off the cron
// string, and silently stopped dedup from ever running.)
//
// 2026-08-15: the fast (02:00) and slow (04:00) groups merged into one `scrape`
// group, then the pair was shifted an hour earlier to 03:00 / 04:00 SGT.
// Rationale for the merge itself lives in `lib/orchestrator.ts`'s module
// header; the constraints to preserve here are:
//   - `scrape` and `dedup` must never share a crontab. The workflow's dispatch
//     `case` keys off the cron string, so a shared slot matches only the first
//     branch and the other step silently stops running.
//   - `dedup` must stay AFTER `scrape` — it collapses duplicates across
//     sources, so every source has to be in the DB first. The one-hour gap is
//     comfortable: a full scrape measures ~8-11 min.
//   - Both slots must stay clear of SGT midnight. `/admin/runs` clusters rows
//     into sessions by a 30-minute `started_at` gap and pages by DAY, so a
//     session straddling midnight would render as two wrong half-sessions.
export const SCHEDULE_GROUPS = {
  scrape: {
    cronSgt: "0 3 * * *",
    cronUtc: "0 19 * * *",
    timezone: "Asia/Singapore",
    label: "Daily at 03:00 SGT",
  },
  dedup: {
    cronSgt: "0 4 * * *",
    cronUtc: "0 20 * * *",
    timezone: "Asia/Singapore",
    label: "Daily at 04:00 SGT",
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

const scrape = SCHEDULE_GROUPS.scrape;

const SCRAPE_DEFAULTS = {
  group: "scrape" as const,
  cron: scrape.cronSgt,
  timezone: scrape.timezone,
  frequency: scrape.label,
  enabled: true,
};

// Every enabled row here MUST correspond to an entry in
// `lib/orchestrator.ts:ALL_SOURCES` — this list is the operator-facing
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
