/**
 * One cron tick: ask GitHub what ran, act on planTick's answer, report.
 *
 * Every dependency is injected so the failure paths — GitHub refusing,
 * unreachable, Resend down — are tested without a network.
 */
import { planTick, slotStart, type TickKind, type WorkflowRun } from "./plan.js";
import {
  renderBackupOnlyAlert,
  renderMissedAlert,
  renderQueuedAlert,
  renderUnverifiedAlert,
  type Alert,
} from "./alert.js";

export interface TickDeps {
  repo: string;
  now: () => number;
  listRuns: (sinceIso: string) => Promise<WorkflowRun[]>;
  dispatch: () => Promise<void>;
  sendAlert: (alert: Alert) => Promise<boolean>;
}

export interface TickOutcome {
  kind: TickKind;
  slot: string;
  runs: number | null;
  dispatched: boolean;
  dispatchError?: string;
  listError?: string;
  alert: "missed" | "queued" | "backupOnly" | "unverified" | null;
  alertSent?: boolean;
  reason: string;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export async function runTick(kind: TickKind, deps: TickDeps): Promise<TickOutcome> {
  const now = deps.now();
  const slot = slotStart(now);
  const slotIso = new Date(slot).toISOString();
  const out: TickOutcome = {
    kind,
    slot: slotIso,
    runs: null,
    dispatched: false,
    alert: null,
    reason: "",
  };

  let runs: WorkflowRun[] | null = null;
  try {
    runs = await deps.listRuns(slotIso);
    out.runs = runs.length;
  } catch (err) {
    out.listError = message(err);
    console.error(`[scraper-trigger] ${kind}: cannot list runs — ${out.listError}`);
  }

  if (runs === null) {
    if (kind === "trigger") {
      // A missed day costs more than a duplicate run (upserts are idempotent on
      // (source, source_id), and the Actions backup skips itself when it sees
      // this one). A bad token fails the dispatch too, and the watchdog emails:
      // "missed" if nothing ran, "backupOnly" if the Actions backup covered it.
      out.reason = "could not list runs — dispatching anyway";
      await tryDispatch(deps, out);
      return out;
    }
    // Not knowing is not healthy, and dispatching blind could double a run that
    // finished fine at 03:00. Say so and let a human look.
    out.reason = "could not list runs — cannot tell whether today ran";
    out.alert = "unverified";
    out.alertSent = await deps.sendAlert(
      renderUnverifiedAlert({ repo: deps.repo, slot, now, error: out.listError! }),
    );
    return out;
  }

  const plan = planTick(kind, runs, now);
  out.reason = plan.reason;
  if (plan.dispatch) await tryDispatch(deps, out);

  if (plan.alert === "missed") {
    out.alert = "missed";
    out.alertSent = await deps.sendAlert(
      renderMissedAlert({
        repo: deps.repo,
        slot,
        now,
        dispatchError: out.dispatchError ?? null,
      }),
    );
  } else if (plan.alert === "queued") {
    out.alert = "queued";
    out.alertSent = await deps.sendAlert(
      renderQueuedAlert({
        repo: deps.repo,
        slot,
        now,
        runs: plan.runs,
        triggered: plan.triggered,
      }),
    );
  } else if (plan.alert === "backupOnly") {
    out.alert = "backupOnly";
    out.alertSent = await deps.sendAlert(
      renderBackupOnlyAlert({ repo: deps.repo, slot, now, runs: plan.runs }),
    );
  }
  return out;
}

async function tryDispatch(deps: TickDeps, out: TickOutcome): Promise<void> {
  try {
    await deps.dispatch();
    out.dispatched = true;
    console.log(`[scraper-trigger] ${out.kind}: dispatched scraper.yml for slot ${out.slot}`);
  } catch (err) {
    out.dispatchError = message(err);
    // The trigger tick does not email: the watchdog two hours later sees either
    // no run (it retries and emails the outcome) or only the Actions backup's
    // run (it emails "backupOnly"). Either way one email names the problem.
    console.error(`[scraper-trigger] ${out.kind}: DISPATCH FAILED — ${out.dispatchError}`);
  }
}
