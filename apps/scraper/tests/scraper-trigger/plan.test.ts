import { describe, it, expect } from "vitest";
import {
  planTick,
  slotStart,
  tickKind,
  QUEUED_TOO_LONG_MS,
  TRIGGER_CRON,
  WATCHDOG_CRON,
  type WorkflowRun,
} from "../../../../workers/scraper-trigger/src/plan.js";

// 2026-12-08: GitHub Actions never fired the 19:00 UTC schedule (an Actions
// incident 19:29–20:09 UTC), so no source was scraped, no digest went out, and
// nothing said so — the owner noticed at 13:37 SGT because the inbox was empty.
// The week before, the same trigger had started 5–20h late every day and was
// dropped outright on 12-03. The trigger now comes from a Cloudflare cron that
// dispatches the workflow, and a second tick two hours later checks it ran.

const at = (iso: string) => Date.parse(iso);

function run(over: Partial<WorkflowRun> = {}): WorkflowRun {
  return {
    id: 47800000001,
    event: "workflow_dispatch",
    status: "completed",
    conclusion: "success",
    createdAt: "2026-12-07T19:00:04Z",
    htmlUrl: "https://github.com/owner/repo/actions/runs/47800000001",
    ...over,
  };
}

describe("slotStart — the 03:00 SGT slot a moment belongs to", () => {
  it("is that UTC day's 19:00 once 19:00 UTC has passed", () => {
    expect(slotStart(at("2026-12-07T21:00:00Z"))).toBe(at("2026-12-07T19:00:00Z"));
  });

  it("is the previous UTC day's 19:00 before 19:00 UTC (13:37 SGT on 12-08)", () => {
    expect(slotStart(at("2026-12-08T05:37:00Z"))).toBe(at("2026-12-07T19:00:00Z"));
  });

  it("includes the slot instant itself", () => {
    expect(slotStart(at("2026-12-07T19:00:00Z"))).toBe(at("2026-12-07T19:00:00Z"));
  });

  it("crosses a month boundary", () => {
    expect(slotStart(at("2026-12-01T03:00:00Z"))).toBe(at("2026-11-30T19:00:00Z"));
  });
});

describe("tickKind", () => {
  it("maps the two wrangler crons", () => {
    expect(tickKind(TRIGGER_CRON)).toBe("trigger");
    expect(tickKind(WATCHDOG_CRON)).toBe("watchdog");
  });

  it("returns null for a cron it does not own", () => {
    expect(tickKind("*/5 * * * *")).toBeNull();
  });
});

describe("planTick — trigger tick (03:00 SGT)", () => {
  const now = at("2026-12-07T19:00:01Z");

  it("dispatches when nothing has run since the slot", () => {
    expect(planTick("trigger", [], now)).toMatchObject({ dispatch: true, alert: null });
  });

  it.each([
    ["queued", null],
    ["in_progress", null],
    ["completed", "success"],
    ["completed", "failure"],
  ])(
    "does not dispatch again when a run (%s/%s) already exists since the slot",
    (status, conclusion) => {
      const runs = [run({ status, conclusion, createdAt: "2026-12-07T19:00:00Z" })];
      expect(planTick("trigger", runs, now)).toMatchObject({ dispatch: false, alert: null });
    },
  );

  it("ignores runs from before the slot even if the API returns them", () => {
    const yesterday = run({ createdAt: "2026-12-07T01:03:04Z" });
    expect(planTick("trigger", [yesterday], now)).toMatchObject({ dispatch: true });
  });
});

describe("planTick — watchdog tick (05:00 SGT)", () => {
  const now = at("2026-12-07T21:00:00Z");

  it("re-dispatches AND alerts when no run exists — the 2026-12-08 shape", () => {
    expect(planTick("watchdog", [], now)).toMatchObject({ dispatch: true, alert: "missed" });
  });

  it("is quiet while a run is in progress", () => {
    const runs = [run({ status: "in_progress", conclusion: null })];
    expect(planTick("watchdog", runs, now)).toMatchObject({ dispatch: false, alert: null });
  });

  // A failed run is not this worker's to report: run-daily still sends the
  // digest when a scrape throws, and GitHub mails the dispatching user about a
  // failed run. Re-dispatching a deterministic failure would only double it.
  it.each(["success", "failure", "cancelled"])(
    "is quiet once a run has completed (%s)",
    (conclusion) => {
      expect(planTick("watchdog", [run({ conclusion })], now)).toMatchObject({
        dispatch: false,
        alert: null,
      });
    },
  );

  it("alerts without re-dispatching when the only run has sat queued too long", () => {
    const queued = run({
      status: "queued",
      conclusion: null,
      createdAt: new Date(now - QUEUED_TOO_LONG_MS - 1).toISOString(),
    });
    expect(planTick("watchdog", [queued], now)).toMatchObject({ dispatch: false, alert: "queued" });
  });

  it("stays quiet while a queued run is younger than the threshold", () => {
    const queued = run({
      status: "queued",
      conclusion: null,
      createdAt: new Date(now - QUEUED_TOO_LONG_MS + 60_000).toISOString(),
    });
    expect(planTick("watchdog", [queued], now)).toMatchObject({ dispatch: false, alert: null });
  });

  it("treats every not-yet-started GitHub status as queued", () => {
    for (const status of ["queued", "waiting", "requested", "pending"]) {
      const stuck = run({ status, conclusion: null, createdAt: "2026-12-07T19:00:04Z" });
      expect(planTick("watchdog", [stuck], now).alert).toBe("queued");
    }
  });

  it("one started run among queued ones is healthy", () => {
    const runs = [
      run({ id: 1, status: "queued", conclusion: null }),
      run({ id: 2, status: "in_progress", conclusion: null }),
    ];
    expect(planTick("watchdog", runs, now)).toMatchObject({ dispatch: false, alert: null });
  });

  // 2026-12-08 review: a dead token (or a cron that never fired) fails the
  // 03:00 dispatch, the 03:41 Actions backup then runs the scrape, and a
  // watchdog that only asks "did anything run?" stays quiet — so the worker
  // could be dead for weeks, and the next Actions delay would find no cover.
  describe("the trigger's own dispatch is missing", () => {
    const backup = run({ id: 2, event: "schedule", createdAt: "2026-12-07T19:41:30Z" });

    it("alerts, without dispatching, when only the Actions backup ran", () => {
      expect(planTick("watchdog", [backup], now)).toMatchObject({
        dispatch: false,
        alert: "backupOnly",
        triggered: false,
      });
    });

    it("alerts on a backup run that is still within the queued threshold too", () => {
      const late = run({
        event: "schedule",
        status: "queued",
        conclusion: null,
        createdAt: new Date(now - QUEUED_TOO_LONG_MS + 60_000).toISOString(),
      });
      expect(planTick("watchdog", [late], now)).toMatchObject({
        dispatch: false,
        alert: "backupOnly",
      });
    });

    it("is quiet when the dispatch ran and the backup skipped itself beside it", () => {
      const runs = [backup, run({ id: 1 })];
      expect(planTick("watchdog", runs, now)).toMatchObject({ alert: null, triggered: true });
    });

    // Nothing running at all outranks a missing dispatch; the queued alert
    // carries the second fact (see renderQueuedAlert).
    it("reports a stuck backup run as queued, flagged untriggered", () => {
      const stuck = run({ event: "schedule", status: "queued", conclusion: null });
      expect(planTick("watchdog", [stuck], now)).toMatchObject({
        alert: "queued",
        triggered: false,
      });
    });
  });

  it("re-dispatches when the only run is yesterday's", () => {
    const yesterday = run({ createdAt: "2026-12-07T01:03:04Z" });
    expect(planTick("watchdog", [yesterday], now)).toMatchObject({
      dispatch: true,
      alert: "missed",
    });
  });
});
