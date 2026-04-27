export type ScraperGroup = "fast" | "slow" | "disabled";

export interface ScraperSchedule {
  source: string;
  label: string;
  group: ScraperGroup;
  cron: string;
  timezone: string;
  frequency: string;
  enabled: boolean;
  disabledReason?: string;
}

const FAST_CRON = "0 0,12 * * *";
const SLOW_CRON = "0 3 * * *";
const TZ = "Asia/Singapore";
const FAST_LABEL = "Twice daily (00:00 / 12:00 SGT)";
const SLOW_LABEL = "Daily at 03:00 SGT";

const SCHEDULES: ScraperSchedule[] = [
  // Fast scrapers — lightweight paginated APIs, every 6 hours
  {
    source: "eventbrite",
    label: "Eventbrite",
    group: "fast",
    cron: FAST_CRON,
    timezone: TZ,
    frequency: FAST_LABEL,
    enabled: true,
  },
  {
    source: "sistic",
    label: "SISTIC",
    group: "fast",
    cron: FAST_CRON,
    timezone: TZ,
    frequency: FAST_LABEL,
    enabled: true,
  },
  {
    source: "onepa",
    label: "OnePA (PAssion)",
    group: "fast",
    cron: FAST_CRON,
    timezone: TZ,
    frequency: FAST_LABEL,
    enabled: true,
  },

  // Slow scrapers — HTML-heavy or rate-limited, daily at 03:00 SGT
  {
    source: "visitsg",
    label: "VisitSingapore (STB)",
    group: "slow",
    cron: SLOW_CRON,
    timezone: TZ,
    frequency: SLOW_LABEL,
    enabled: true,
  },
  {
    source: "gbtb",
    label: "Gardens by the Bay",
    group: "slow",
    cron: SLOW_CRON,
    timezone: TZ,
    frequency: SLOW_LABEL,
    enabled: true,
  },
  {
    source: "natgallery",
    label: "National Gallery Singapore",
    group: "slow",
    cron: SLOW_CRON,
    timezone: TZ,
    frequency: SLOW_LABEL,
    enabled: true,
  },
  {
    source: "sentosa",
    label: "Sentosa",
    group: "slow",
    cron: SLOW_CRON,
    timezone: TZ,
    frequency: SLOW_LABEL,
    enabled: true,
  },
  {
    source: "nparks",
    label: "NParks",
    group: "slow",
    cron: SLOW_CRON,
    timezone: TZ,
    frequency: SLOW_LABEL,
    enabled: true,
  },
  {
    source: "sportshub",
    label: "Singapore Sports Hub",
    group: "slow",
    cron: SLOW_CRON,
    timezone: TZ,
    frequency: SLOW_LABEL,
    enabled: true,
  },
  {
    source: "esplanade",
    label: "Esplanade",
    group: "slow",
    cron: SLOW_CRON,
    timezone: TZ,
    frequency: SLOW_LABEL,
    enabled: true,
  },
  {
    source: "nlb",
    label: "National Library Board",
    group: "slow",
    cron: SLOW_CRON,
    timezone: TZ,
    frequency: SLOW_LABEL,
    enabled: true,
  },
  {
    source: "mandai",
    label: "Mandai Wildlife Reserve",
    group: "slow",
    cron: SLOW_CRON,
    timezone: TZ,
    frequency: SLOW_LABEL,
    enabled: true,
  },
  {
    source: "activesg",
    label: "ActiveSG",
    group: "slow",
    cron: SLOW_CRON,
    timezone: TZ,
    frequency: SLOW_LABEL,
    enabled: true,
  },
  {
    source: "meetup",
    label: "Meetup",
    group: "slow",
    cron: SLOW_CRON,
    timezone: TZ,
    frequency: SLOW_LABEL,
    enabled: true,
  },

  // Disabled
  {
    source: "reddit",
    label: "Reddit (r/singapore)",
    group: "disabled",
    cron: "",
    timezone: TZ,
    frequency: "Disabled",
    enabled: false,
    disabledReason: "Temporarily disabled — low content quality",
  },
];

export function getScraperSchedules(): ScraperSchedule[] {
  return SCHEDULES;
}
