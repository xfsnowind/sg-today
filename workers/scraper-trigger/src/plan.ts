/**
 * When to dispatch the daily scrape, and when a missing one is worth an email.
 *
 * Pure: everything here takes the clock and GitHub's run list as arguments, so
 * the decisions are tested without a network (apps/scraper/tests/scraper-trigger).
 */

/** 03:00 SGT. Must equal SCHEDULE_GROUPS.daily.cronUtc (config-parity test). */
export const TRIGGER_CRON = "0 19 * * *";
/** 05:00 SGT: two hours for the dispatched run to start; a normal one takes 5–17 min. */
export const WATCHDOG_CRON = "0 21 * * *";

/** A run still waiting for a runner this long after creation is stuck, not slow. */
export const QUEUED_TOO_LONG_MS = 30 * 60_000;

export type TickKind = "trigger" | "watchdog";

export interface WorkflowRun {
  id: number;
  event: string;
  /** queued | waiting | requested | pending | in_progress | completed */
  status: string;
  conclusion: string | null;
  createdAt: string;
  htmlUrl: string;
}

/**
 * `backupOnly`: the day ran, but only through the Actions backup schedule, so
 * the trigger's own 03:00 dispatch is missing (a dead token, or a cron that
 * did not fire). Without it the worker could be dead for weeks behind a
 * backup that happens to work, until the next Actions delay finds no cover.
 */
export type AlertKind = "missed" | "queued" | "backupOnly";

export interface Plan {
  dispatch: boolean;
  alert: AlertKind | null;
  /** Runs created since the slot — what the decision was based on. */
  runs: WorkflowRun[];
  /**
   * One of them was dispatched (by this worker, or by hand). Watchdog only.
   * A hand-run dispatch hides a broken trigger for that day; that is accepted.
   */
  triggered?: boolean;
  reason: string;
}

export function tickKind(cron: string): TickKind | null {
  if (cron === TRIGGER_CRON) return "trigger";
  if (cron === WATCHDOG_CRON) return "watchdog";
  return null;
}

const [SLOT_MINUTE, SLOT_HOUR] = TRIGGER_CRON.split(" ").map(Number) as [number, number];

/**
 * Start of the daily slot `now` belongs to: the latest 19:00 UTC (03:00 SGT)
 * at or before it. scripts/scraper-run-guard.mjs computes the same instant for
 * the Actions backup schedule (config-parity test).
 */
export function slotStart(now: number): number {
  const d = new Date(now);
  const today = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate(),
    SLOT_HOUR,
    SLOT_MINUTE,
  );
  return today <= now ? today : today - 86_400_000;
}

const STARTED = new Set(["in_progress", "completed"]);

export function planTick(kind: TickKind, allRuns: WorkflowRun[], now: number): Plan {
  // The API is asked for runs since the slot; filter again so a caller (or an
  // API that ignores `created`) cannot make yesterday's run count for today.
  const slot = slotStart(now);
  const runs = allRuns.filter((r) => Date.parse(r.createdAt) >= slot);

  if (runs.length === 0) {
    return kind === "trigger"
      ? { dispatch: true, alert: null, runs, reason: "no run since the slot — dispatching" }
      : {
          dispatch: true,
          alert: "missed",
          runs,
          reason: "no run since the slot two hours on — re-dispatching",
        };
  }

  // A run exists, in whatever state. The trigger never adds a second one, and
  // the watchdog does not chase a failed run: run-daily still sends the digest
  // when a scrape throws, and GitHub mails the dispatching user about a failure.
  if (kind === "trigger") {
    return { dispatch: false, alert: null, runs, reason: `already running: ${runs[0]!.id}` };
  }

  const triggered = runs.some((r) => r.event === "workflow_dispatch");
  const started = runs.some((r) => STARTED.has(r.status));
  const oldest = Math.min(...runs.map((r) => Date.parse(r.createdAt)));
  // Nothing running at all outranks a missing dispatch; the queued alert says
  // the second fact too (renderQueuedAlert's `triggered`).
  if (!started && now - oldest > QUEUED_TOO_LONG_MS) {
    return {
      dispatch: false,
      alert: "queued",
      runs,
      triggered,
      reason: `queued ${Math.round((now - oldest) / 60_000)} min without starting`,
    };
  }
  if (!triggered) {
    return {
      dispatch: false,
      alert: "backupOnly",
      runs,
      triggered,
      reason: "only the Actions backup ran — the trigger's dispatch is missing",
    };
  }
  if (started) {
    return { dispatch: false, alert: null, runs, triggered, reason: "a run has started" };
  }
  return {
    dispatch: false,
    alert: null,
    runs,
    triggered,
    reason: "queued, still within the threshold",
  };
}
