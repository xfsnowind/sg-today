/**
 * The emails the watchdog sends when the day's scrape did not happen.
 *
 * WHY THIS WORKER EMAILS. The scrape's own digest is the only daily email, so a
 * day without a scrape is a day without any email — and an empty inbox reads as
 * nothing at all. On 2026-12-08 Actions never fired the 03:00 SGT schedule and
 * the owner found out at 13:37 by noticing the missing digest. An alert from
 * outside GitHub is the only thing that can report "nothing ran".
 *
 * Rendering is split from sending so the message can be asserted without a
 * network call.
 */
import type { WorkflowRun } from "./plan.js";

export interface Alert {
  subject: string;
  body: string;
}

const SGT_OFFSET_MS = 8 * 3600_000;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `Tue 8 Dec`, in SGT. Workers have no tz database, so offset by hand (SGT has no DST). */
function sgtDay(epochMs: number): string {
  const d = new Date(epochMs + SGT_OFFSET_MS);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** `Tue 8 Dec 03:00`, in SGT. */
function sgt(epochMs: number): string {
  const d = new Date(epochMs + SGT_OFFSET_MS);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${sgtDay(epochMs)} ${hh}:${mm}`;
}

const actionsUrl = (repo: string) => `https://github.com/${repo}/actions/workflows/scraper.yml`;

const RUN_BY_HAND = (repo: string) => [
  `Run it by hand: GitHub → Actions → Scraper → Run workflow (step: all)`,
  `  ${actionsUrl(repo)}`,
  `  or: gh workflow run scraper.yml -f step=all`,
];

const TOKEN_HINT = [
  `If the error is HTTP 401 / 403, the worker's GitHub token has expired or lost`,
  `its permission. Create a fine-grained token for this repository only, with`,
  `"Actions: Read and write", then:`,
  `  cd workers/scraper-trigger && pnpm exec wrangler secret put GITHUB_TOKEN`,
  `If it is HTTP 5xx, GitHub is having an incident: https://www.githubstatus.com`,
];

interface Base {
  repo: string;
  slot: number;
  now: number;
}

/** No run existed two hours after the slot. `dispatchError` null = the re-dispatch went through. */
export function renderMissedAlert(a: Base & { dispatchError: string | null }): Alert {
  const day = sgtDay(a.slot);
  if (a.dispatchError === null) {
    return {
      subject: `⚠️ SG Today scraper did not start for ${day} — re-dispatched`,
      body: [
        `The daily scrape for ${sgt(a.slot)} SGT had not started by ${sgt(a.now)} SGT:`,
        `GitHub Actions had no run for it, queued or otherwise.`,
        ``,
        `The watchdog has dispatched it now. Today's digest arrives when that run`,
        `finishes (usually 5–17 min), and the site rebuild follows it. Nothing to do`,
        `unless no digest arrives.`,
        ``,
        `The 03:00 dispatch failed or never created a run — its error, if any, is in`,
        `the worker's logs: Cloudflare dashboard → Workers → sgtoday-scraper-trigger → Logs.`,
        ``,
        `Runs: ${actionsUrl(a.repo)}`,
        `GitHub status: https://www.githubstatus.com`,
      ].join("\n"),
    };
  }
  return {
    subject: `🚨 SG Today scraper did not run for ${day} — re-dispatch FAILED`,
    body: [
      `The daily scrape for ${sgt(a.slot)} SGT has not run, and the watchdog could`,
      `not dispatch it at ${sgt(a.now)} SGT:`,
      ``,
      `  ${a.dispatchError}`,
      ``,
      `No source has been scraped today and no digest will be sent until someone`,
      `runs it. The Actions backup schedule may still fire later; do not count on it.`,
      ``,
      ...RUN_BY_HAND(a.repo),
      ``,
      ...TOKEN_HINT,
    ].join("\n"),
  };
}

const NOT_TRIGGERED = [
  `The trigger worker did not dispatch any of these: its 03:00 dispatch failed`,
  `or never ran, so only the Actions backup schedule started the day. Its error,`,
  `if any, is in Cloudflare dashboard → Workers → sgtoday-scraper-trigger → Logs.`,
];

const runLine = (r: WorkflowRun, now: number) =>
  `  ${r.htmlUrl}  ${r.event}, ${r.status}, ${((now - Date.parse(r.createdAt)) / 3600_000).toFixed(1)}h ago`;

/**
 * The day ran, but only through the Actions backup: the worker's own dispatch
 * is missing. Nothing is lost today; the point is that the worker is no longer
 * covering for Actions, and nothing else would say so.
 */
export function renderBackupOnlyAlert(a: Base & { runs: WorkflowRun[] }): Alert {
  return {
    subject: `⚠️ SG Today scraper trigger did not dispatch for ${sgtDay(a.slot)} — the Actions backup ran instead`,
    body: [
      `The daily scrape for ${sgt(a.slot)} SGT was started by the GitHub Actions backup`,
      `schedule, not by the trigger worker. As of ${sgt(a.now)} SGT:`,
      ``,
      ...a.runs.map((r) => runLine(r, a.now)),
      ``,
      `Today's scrape and digest are not affected. But until the worker is fixed the`,
      `daily scrape depends on Actions' own schedule again — the one that started 5–20h`,
      `late and was dropped twice in 2026-12.`,
      ``,
      ...NOT_TRIGGERED,
      ``,
      ...TOKEN_HINT,
    ].join("\n"),
  };
}

/** Runs exist but none has been given a runner. */
export function renderQueuedAlert(a: Base & { runs: WorkflowRun[]; triggered?: boolean }): Alert {
  const oldest = Math.min(...a.runs.map((r) => Date.parse(r.createdAt)));
  const hours = ((a.now - oldest) / 3600_000).toFixed(1);
  return {
    subject: `⚠️ SG Today scraper queued ${hours}h without starting — ${sgtDay(a.slot)}`,
    body: [
      `The daily scrape for ${sgt(a.slot)} SGT was dispatched but GitHub Actions has`,
      `not started it. As of ${sgt(a.now)} SGT:`,
      ``,
      ...a.runs.map(
        (r) =>
          `  ${r.htmlUrl}  ${r.status}, ${((a.now - Date.parse(r.createdAt)) / 3600_000).toFixed(1)}h`,
      ),
      ``,
      `It runs once Actions picks it up, and the digest follows. If it is still`,
      `queued hours from now, cancel it and run it by hand.`,
      ``,
      `GitHub status: https://www.githubstatus.com`,
      ...RUN_BY_HAND(a.repo),
      ...(a.triggered === false ? [``, ...NOT_TRIGGERED, ``, ...TOKEN_HINT] : []),
    ].join("\n"),
  };
}

/** The watchdog could not list runs, so it cannot tell whether the day ran. */
export function renderUnverifiedAlert(a: Base & { error: string }): Alert {
  return {
    subject: `🚨 SG Today scraper watchdog cannot reach GitHub — ${sgtDay(a.slot)} unchecked`,
    body: [
      `At ${sgt(a.now)} SGT the watchdog could not check whether the ${sgt(a.slot)} SGT`,
      `scrape ran:`,
      ``,
      `  ${a.error}`,
      ``,
      `It did not re-dispatch, because the 03:00 run may have worked. Check:`,
      `  ${actionsUrl(a.repo)}`,
      `If no run is there for today: gh workflow run scraper.yml -f step=all`,
      ``,
      ...TOKEN_HINT,
    ].join("\n"),
  };
}

export interface SendAlertEnv {
  RESEND_API_KEY?: string;
  ADMIN_EMAIL?: string;
  RESEND_FROM?: string;
  /** Injected in tests. Defaults to the global fetch. */
  fetch?: typeof fetch;
}

/** Send through Resend. Never throws: returns whether the email went out. */
export async function sendAlert(alert: Alert, env: SendAlertEnv): Promise<boolean> {
  if (!env.RESEND_API_KEY || !env.ADMIN_EMAIL) {
    // Loud on purpose: without these the watchdog can see a missed day and
    // tell nobody, which is the failure it exists to end.
    console.error(
      "[scraper-trigger] ⚠️  alert NOT sent — RESEND_API_KEY or ADMIN_EMAIL unset:",
      alert.subject,
    );
    return false;
  }
  // Called bare: Workers' fetch throws "Illegal invocation" with a `this`.
  const fetchImpl = env.fetch ?? fetch;
  try {
    const res = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
      },
      body: JSON.stringify({
        from: env.RESEND_FROM ?? "SG Today <onboarding@resend.dev>",
        to: env.ADMIN_EMAIL,
        subject: alert.subject,
        text: alert.body,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error(`[scraper-trigger] alert send failed: HTTP ${res.status}`, alert.subject);
      return false;
    }
    console.log(`[scraper-trigger] alert sent: ${alert.subject}`);
    return true;
  } catch (err) {
    console.error(
      `[scraper-trigger] alert send threw: ${err instanceof Error ? err.message : String(err)}`,
      alert.subject,
    );
    return false;
  }
}
