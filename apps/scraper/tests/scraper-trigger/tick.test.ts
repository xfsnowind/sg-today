import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { runTick, type TickDeps } from "../../../../workers/scraper-trigger/src/tick.js";
import type { WorkflowRun } from "../../../../workers/scraper-trigger/src/plan.js";
import type { Alert } from "../../../../workers/scraper-trigger/src/alert.js";

// The orchestration around planTick: what each tick does when GitHub answers,
// refuses, or is unreachable. The one rule throughout is the CLAUDE.md one — a
// day without a scrape must never be silent.

const REPO = "owner/repo";
const TRIGGER_NOW = Date.parse("2026-12-07T19:00:02Z");
const WATCHDOG_NOW = Date.parse("2026-12-07T21:00:02Z");

const inProgress: WorkflowRun = {
  id: 47800000001,
  event: "workflow_dispatch",
  status: "in_progress",
  conclusion: null,
  createdAt: "2026-12-07T19:00:04Z",
  htmlUrl: "https://github.com/owner/repo/actions/runs/47800000001",
};

function deps(now: number, over: Partial<TickDeps> = {}) {
  const sent: Alert[] = [];
  const d: TickDeps = {
    repo: REPO,
    now: () => now,
    listRuns: vi.fn(async () => [] as WorkflowRun[]),
    dispatch: vi.fn(async () => {}),
    sendAlert: vi.fn(async (a: Alert) => {
      sent.push(a);
      return true;
    }),
    ...over,
  };
  return { d, sent };
}

let errorSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("runTick — trigger", () => {
  it("asks GitHub for runs since the 03:00 SGT slot and dispatches when there are none", async () => {
    const { d, sent } = deps(TRIGGER_NOW);
    const out = await runTick("trigger", d);
    expect(d.listRuns).toHaveBeenCalledWith("2026-12-07T19:00:00.000Z");
    expect(d.dispatch).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([]);
    expect(out).toMatchObject({ kind: "trigger", dispatched: true, alert: null });
  });

  it("does not dispatch a second run when one already exists", async () => {
    const { d, sent } = deps(TRIGGER_NOW, { listRuns: vi.fn(async () => [inProgress]) });
    const out = await runTick("trigger", d);
    expect(d.dispatch).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    expect(out.dispatched).toBe(false);
  });

  // The watchdog tick two hours later sees the missing run and emails then,
  // with whatever its own retry did — one email per bad day, not two.
  it("logs a failed dispatch loudly but leaves the email to the watchdog tick", async () => {
    const { d, sent } = deps(TRIGGER_NOW, {
      dispatch: vi.fn(async () => {
        throw new Error("dispatch: HTTP 503");
      }),
    });
    const out = await runTick("trigger", d);
    expect(sent).toEqual([]);
    expect(out).toMatchObject({ dispatched: false, dispatchError: "dispatch: HTTP 503" });
    expect(errorSpy).toHaveBeenCalled();
  });

  // A missed day costs more than a duplicate run: upserts are idempotent on
  // (source, source_id), and the Actions backup schedule skips itself when it
  // sees this run.
  it("still dispatches when it cannot list runs", async () => {
    const { d } = deps(TRIGGER_NOW, {
      listRuns: vi.fn(async () => {
        throw new Error("list runs: HTTP 502");
      }),
    });
    const out = await runTick("trigger", d);
    expect(d.dispatch).toHaveBeenCalledTimes(1);
    expect(out).toMatchObject({ dispatched: true, listError: "list runs: HTTP 502" });
    expect(errorSpy).toHaveBeenCalled();
  });
});

describe("runTick — watchdog", () => {
  it("re-dispatches and emails when the day has no run", async () => {
    const { d, sent } = deps(WATCHDOG_NOW);
    const out = await runTick("watchdog", d);
    expect(d.dispatch).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toMatch(/re-dispatched/i);
    expect(out).toMatchObject({ dispatched: true, alert: "missed", alertSent: true });
  });

  it("says the re-dispatch FAILED, with the error, when it does", async () => {
    const { d, sent } = deps(WATCHDOG_NOW, {
      dispatch: vi.fn(async () => {
        throw new Error("dispatch: HTTP 401 Bad credentials");
      }),
    });
    const out = await runTick("watchdog", d);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toMatch(/FAILED/);
    expect(sent[0]!.body).toContain("HTTP 401 Bad credentials");
    expect(out).toMatchObject({ dispatched: false, alert: "missed" });
  });

  // Not knowing is not the same as healthy — and dispatching blind at 05:00
  // could double a run that finished fine at 03:00.
  it("emails without dispatching when it cannot reach GitHub", async () => {
    const { d, sent } = deps(WATCHDOG_NOW, {
      listRuns: vi.fn(async () => {
        throw new Error("list runs: HTTP 401 Bad credentials");
      }),
    });
    const out = await runTick("watchdog", d);
    expect(d.dispatch).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toContain("HTTP 401 Bad credentials");
    expect(out).toMatchObject({ alert: "unverified" });
  });

  it("emails without dispatching when the run has sat queued for two hours", async () => {
    const queued = { ...inProgress, status: "queued" };
    const { d, sent } = deps(WATCHDOG_NOW, { listRuns: vi.fn(async () => [queued]) });
    const out = await runTick("watchdog", d);
    expect(d.dispatch).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toContain(queued.htmlUrl);
    expect(out.alert).toBe("queued");
  });

  it("emails, without dispatching, when only the Actions backup ran", async () => {
    const backup = { ...inProgress, id: 2, event: "schedule", createdAt: "2026-12-07T19:41:30Z" };
    const { d, sent } = deps(WATCHDOG_NOW, { listRuns: vi.fn(async () => [backup]) });
    const out = await runTick("watchdog", d);
    expect(d.dispatch).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toMatch(/trigger did not dispatch/);
    expect(sent[0]!.body).toContain(backup.htmlUrl);
    expect(out).toMatchObject({ alert: "backupOnly", alertSent: true });
  });

  it("says in the queued email that the trigger did not dispatch, when it did not", async () => {
    const stuck = { ...inProgress, event: "schedule", status: "queued" };
    const { d, sent } = deps(WATCHDOG_NOW, { listRuns: vi.fn(async () => [stuck]) });
    await runTick("watchdog", d);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toMatch(/trigger worker did not dispatch/);
  });

  it("does nothing on a healthy day", async () => {
    const { d, sent } = deps(WATCHDOG_NOW, { listRuns: vi.fn(async () => [inProgress]) });
    const out = await runTick("watchdog", d);
    expect(d.dispatch).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    expect(out).toMatchObject({ dispatched: false, alert: null });
  });

  it("reports an alert that could not be sent", async () => {
    const { d } = deps(WATCHDOG_NOW, { sendAlert: vi.fn(async () => false) });
    const out = await runTick("watchdog", d);
    expect(out).toMatchObject({ alert: "missed", alertSent: false });
  });
});
