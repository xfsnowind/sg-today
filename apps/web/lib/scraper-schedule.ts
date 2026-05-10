// Re-export from the central source of truth in apps/scraper/src/lib/.
//
// Editing the cron strings or adding/removing sources here is a no-op —
// change `apps/scraper/src/lib/scraper-schedule.ts` and the
// `.github/workflows/scraper.yml` cron values together. The yaml parity
// test in apps/scraper/tests/scraper-schedule.test.ts will fail if they
// drift apart.
export {
  getScraperSchedules,
  SCHEDULE_GROUPS,
  type ScraperSchedule,
  type ScraperGroup,
  type ScheduleGroupSpec,
} from "../../scraper/src/lib/scraper-schedule";
