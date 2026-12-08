/**
 * The two GitHub REST calls the worker makes. Both THROW on anything but
 * success: the caller decides what a failure means, and an error that turned
 * into "no runs" or a quiet return would be the silent day all over again.
 */
import type { WorkflowRun } from "./plan.js";

export const SCRAPER_WORKFLOW = "scraper.yml";
/** GitHub rejects API requests without a User-Agent. */
export const GITHUB_USER_AGENT = "sgtoday-scraper-trigger";

export interface GitHubOptions {
  /** Fine-grained PAT, this repository only, "Actions: Read and write". */
  token: string;
  /** owner/name */
  repo: string;
  fetch: typeof fetch;
}

function base(opts: GitHubOptions): string {
  if (!opts.token) throw new Error("GITHUB_TOKEN unset — `wrangler secret put GITHUB_TOKEN`");
  if (!opts.repo) throw new Error("GITHUB_REPO unset — see workers/scraper-trigger/wrangler.toml");
  return `https://api.github.com/repos/${opts.repo}/actions/workflows/${SCRAPER_WORKFLOW}`;
}

function headers(token: string): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": GITHUB_USER_AGENT,
  };
}

async function failure(what: string, res: Response): Promise<Error> {
  let detail = "";
  try {
    const text = await res.text();
    try {
      detail = (JSON.parse(text) as { message?: string }).message ?? text;
    } catch {
      detail = text;
    }
  } catch {
    // The status alone still says what happened.
  }
  return new Error(`${what}: HTTP ${res.status}${detail ? ` ${detail.slice(0, 200)}` : ""}`);
}

interface ApiRun {
  id: number;
  event: string;
  status: string;
  conclusion: string | null;
  created_at: string;
  html_url: string;
}

/** Runs of scraper.yml created at or after `sinceIso`, any trigger, any state. */
export async function listRunsSince(opts: GitHubOptions, sinceIso: string): Promise<WorkflowRun[]> {
  const url = `${base(opts)}/runs?${new URLSearchParams({ created: `>=${sinceIso}`, per_page: "100" })}`;
  // Called bare: Workers' fetch throws "Illegal invocation" with a `this`.
  const fetchImpl = opts.fetch;
  const res = await fetchImpl(url, {
    headers: headers(opts.token),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw await failure("list runs", res);
  const body = (await res.json()) as { workflow_runs?: ApiRun[] };
  if (!Array.isArray(body.workflow_runs)) {
    throw new Error("list runs: response has no workflow_runs array");
  }
  return body.workflow_runs.map((r) => ({
    id: r.id,
    event: r.event,
    status: r.status,
    conclusion: r.conclusion,
    createdAt: r.created_at,
    htmlUrl: r.html_url,
  }));
}

/** workflow_dispatch scraper.yml on main, `step: all` — the same run the old schedule made. */
export async function dispatchScrape(opts: GitHubOptions): Promise<void> {
  const url = `${base(opts)}/dispatches`;
  const fetchImpl = opts.fetch;
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { ...headers(opts.token), "Content-Type": "application/json" },
    body: JSON.stringify({ ref: "main", inputs: { step: "all" } }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw await failure("dispatch", res);
}
