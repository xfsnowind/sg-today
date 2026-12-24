// Re-export from the central source of truth in apps/scraper/src/lib/.
//
// Editing the cron strings or adding/removing sources here is a no-op —
// change `apps/scraper/src/lib/run/scraper-schedule.ts`, the trigger worker's
// `workers/scraper-trigger/wrangler.toml` and the backup cron in
// `.github/workflows/scraper.yml` together. The parity tests in
// apps/scraper/tests/scraper-schedule.test.ts and
// tests/scraper-trigger/config-parity.test.ts fail if they drift apart.
export {
  getScraperSchedules,
  SCHEDULE_GROUPS,
  type ScraperSchedule,
  type ScraperGroup,
  type ScheduleGroupSpec,
} from "../../../scraper/src/lib/run/scraper-schedule";
