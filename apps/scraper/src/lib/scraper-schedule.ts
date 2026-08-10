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

export type ScraperGroup = "fast" | "slow" | "disabled";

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
export const SCHEDULE_GROUPS = {
  fast: {
    cronSgt: "0 2 * * *",
    cronUtc: "0 18 * * *",
    timezone: "Asia/Singapore",
    label: "Daily at 02:00 SGT",
  },
  slow: {
    cronSgt: "0 4 * * *",
    cronUtc: "0 20 * * *",
    timezone: "Asia/Singapore",
    label: "Daily at 04:00 SGT",
  },
  dedup: {
    cronSgt: "0 5 * * *",
    cronUtc: "0 21 * * *",
    timezone: "Asia/Singapore",
    label: "Daily at 05:00 SGT",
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

const fast = SCHEDULE_GROUPS.fast;
const slow = SCHEDULE_GROUPS.slow;

const FAST_DEFAULTS = {
  group: "fast" as const,
  cron: fast.cronSgt,
  timezone: fast.timezone,
  frequency: fast.label,
  enabled: true,
};

const SLOW_DEFAULTS = {
  group: "slow" as const,
  cron: slow.cronSgt,
  timezone: slow.timezone,
  frequency: slow.label,
  enabled: true,
};

const SCHEDULES: ScraperSchedule[] = [
  // Fast scrapers — lightweight paginated APIs, once a day at 02:00 SGT
  { source: "eventbrite", label: "Eventbrite", ...FAST_DEFAULTS },
  { source: "sistic", label: "SISTIC", ...FAST_DEFAULTS },
  { source: "onepa", label: "OnePA (PAssion)", ...FAST_DEFAULTS },

  // Slow scrapers — HTML-heavy or rate-limited, daily at 04:00 SGT
  { source: "visitsg", label: "VisitSingapore (STB)", ...SLOW_DEFAULTS },
  { source: "gbtb", label: "Gardens by the Bay", ...SLOW_DEFAULTS },
  { source: "natgallery", label: "National Gallery Singapore", ...SLOW_DEFAULTS },
  { source: "sentosa", label: "Sentosa", ...SLOW_DEFAULTS },
  { source: "nparks", label: "NParks", ...SLOW_DEFAULTS },
  { source: "sportshub", label: "Singapore Sports Hub", ...SLOW_DEFAULTS },
  { source: "esplanade", label: "Esplanade", ...SLOW_DEFAULTS },
  { source: "nlb", label: "National Library Board", ...SLOW_DEFAULTS },
  { source: "mandai", label: "Mandai Wildlife Reserve", ...SLOW_DEFAULTS },
  { source: "activesg", label: "ActiveSG", ...SLOW_DEFAULTS },
  { source: "meetup", label: "Meetup", ...SLOW_DEFAULTS },

  // Disabled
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
