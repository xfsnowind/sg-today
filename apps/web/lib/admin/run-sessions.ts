/**
 * How /admin/runs reads the scraper runs: the runs of one scrape as a session,
 * the runs of one source in it as a single run, and the labels of both.
 */
import type { ScraperRun } from "@sg-today/types";

export interface Session {
  /** `started_at` of its first run. The page address names a session by it. */
  key: string;
  startTime: string;
  endTime: string;
  runs: ScraperRun[];
  totalEvents: number;
  totalOk: number;
  totalMidnight: number;
  totalNeeds: number;
  hasFailedSource: boolean;
}

export interface MergedRun extends ScraperRun {
  runCount: number;
}

const time = (run: ScraperRun) => new Date(run.started_at).getTime();

const sum = (runs: ScraperRun[], count: (run: ScraperRun) => number) =>
  runs.reduce((total, run) => total + count(run), 0);

/** Newest first. A run that starts `gapMs` or more after the one before it opens a new session. */
export function groupSessions(runs: ScraperRun[], gapMs = 30 * 60_000): Session[] {
  const buckets: ScraperRun[][] = [];
  let previous = -Infinity;
  for (const run of [...runs].sort((a, b) => time(a) - time(b))) {
    if (time(run) - previous < gapMs) buckets.at(-1)!.push(run);
    else buckets.push([run]);
    previous = time(run);
  }

  return buckets
    .map((bucket) => ({
      key: bucket[0].started_at,
      startTime: bucket[0].started_at,
      endTime: bucket
        .map((run) => run.finished_at ?? run.started_at)
        .sort()
        .at(-1)!,
      runs: [...bucket].sort((a, b) => a.source.localeCompare(b.source)),
      totalEvents: sum(bucket, (run) => run.extraction_report?.total ?? run.events_found),
      totalOk: sum(bucket, (run) => run.extraction_report?.ok ?? 0),
      totalMidnight: sum(bucket, (run) => run.extraction_report?.midnight_utc ?? 0),
      totalNeeds: sum(bucket, (run) => run.extraction_report?.needs_review ?? 0),
      hasFailedSource: bucket.some((run) => run.status === "failed"),
    }))
    .reverse();
}

/** One run per source: the latest, with the event counts of all of them and the newest report. */
export function mergeRunsBySource(runs: ScraperRun[]): MergedRun[] {
  const bySource = new Map<string, ScraperRun[]>();
  for (const run of runs) {
    const group = bySource.get(run.source);
    if (group) group.push(run);
    else bySource.set(run.source, [run]);
  }

  return [...bySource.values()]
    .map((group) => {
      const newestFirst = [...group].sort((a, b) => time(b) - time(a));
      return {
        ...newestFirst[0],
        events_found: sum(group, (run) => run.events_found),
        events_created: sum(group, (run) => run.events_created),
        events_updated: sum(group, (run) => run.events_updated),
        extraction_report:
          newestFirst.find((run) => run.extraction_report)?.extraction_report ?? null,
        runCount: group.length,
      };
    })
    .sort((a, b) => a.source.localeCompare(b.source));
}

/** null for a run that has not finished. */
export function durationLabel(start: string, end: string | null): string | null {
  if (!end) return null;
  const secs = Math.round((new Date(end).getTime() - new Date(start).getTime()) / 1000);
  if (secs < 60) return `${secs}s`;
  return `${Math.floor(secs / 60)}m ${secs % 60}s`;
}

export function pct(n: number, total: number): string {
  if (total === 0) return "—";
  return `${Math.round((n / total) * 100)}%`;
}

// ── Singapore times ──────────────────────────────────────────────────────────

/** "13 Aug, 03:00 am" */
export function dayTimeLabel(iso: string): string {
  return new Date(iso).toLocaleString("en-SG", {
    timeZone: "Asia/Singapore",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** "Thu, 13 Aug" */
export function dayLabel(iso: string): string {
  return new Date(iso).toLocaleDateString("en-SG", {
    timeZone: "Asia/Singapore",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/** "03:00 am" */
export function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-SG", {
    timeZone: "Asia/Singapore",
    hour: "2-digit",
    minute: "2-digit",
  });
}
