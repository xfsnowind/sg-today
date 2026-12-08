/**
 * SG Today — daily scraper trigger + watchdog.
 *
 * Two Cloudflare cron ticks (wrangler.toml): 03:00 SGT dispatches
 * .github/workflows/scraper.yml, 05:00 SGT checks that it ran and emails when
 * it did not. The logic is in plan.ts / tick.ts; this file only wires the
 * Worker runtime to it.
 */
import { tickKind } from "./plan.js";
import { runTick } from "./tick.js";
import { dispatchScrape, listRunsSince, type GitHubOptions } from "./github.js";
import { sendAlert } from "./alert.js";

export interface Env {
  /** Fine-grained PAT, this repository only, "Actions: Read and write". */
  GITHUB_TOKEN: string;
  /** owner/name, from wrangler.toml [vars]. */
  GITHUB_REPO: string;
  RESEND_API_KEY?: string;
  ADMIN_EMAIL?: string;
  RESEND_FROM?: string;
}

export default {
  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    const kind = tickKind(event.cron);
    if (!kind) {
      throw new Error(
        `[scraper-trigger] unknown cron "${event.cron}" — wrangler.toml and src/plan.ts disagree`,
      );
    }

    const gh: GitHubOptions = {
      token: env.GITHUB_TOKEN,
      repo: env.GITHUB_REPO,
      fetch: (input, init) => fetch(input, init),
    };
    const out = await runTick(kind, {
      repo: env.GITHUB_REPO,
      now: () => Date.now(),
      listRuns: (since) => listRunsSince(gh, since),
      dispatch: () => dispatchScrape(gh),
      sendAlert: (alert) => sendAlert(alert, env),
    });
    console.log(`[scraper-trigger] ${JSON.stringify(out)}`);

    // Throw so the invocation shows as an error in the Workers dashboard: a
    // tick that failed must not look like one that succeeded.
    const problem =
      out.dispatchError ?? out.listError ?? (out.alertSent === false ? "alert not sent" : null);
    if (problem) throw new Error(`[scraper-trigger] ${kind} tick: ${problem}`);
  },

  async fetch(req: Request): Promise<Response> {
    if (new URL(req.url).pathname === "/health") return new Response("ok");
    return new Response("not found", { status: 404 });
  },
};
