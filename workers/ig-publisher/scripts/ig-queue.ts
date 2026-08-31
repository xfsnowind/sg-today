/**
 * Print the IG publish queue.
 *
 *   pnpm ig:queue
 *   pnpm ig:queue --detail          # + the caption and reel each slot will post
 *   pnpm ig:queue --detail tech     # just that theme (or a date, e.g. 2026-09-01)
 *   pnpm ig:queue --json            # raw /status, for piping
 *
 * Reads the worker's /status, which is the only way to see the queue at all —
 * it lives in Durable Object KV storage, which the Cloudflare dashboard,
 * `wrangler`, and the REST API all cannot read. See src/queue-view.ts.
 *
 * This is the IO shell; the rendering lives in src/queue-view.ts and is tested.
 */

import { renderQueue, type StatusPayload } from "../src/queue-view.js";

const DEFAULT_URL = "https://sgtoday-ig-publisher.xfsnowind.workers.dev";

async function main() {
  const token = process.env.SCHEDULE_TOKEN;
  if (!token) {
    console.error(
      "✗ SCHEDULE_TOKEN is not set.\n" +
        "  It lives in the repo-root .env; this script is run via pnpm so that\n" +
        "  --env-file picks it up. Running the file directly with tsx will not.",
    );
    process.exit(1);
  }

  const base = process.env.IG_PUBLISHER_URL ?? DEFAULT_URL;
  const url = `${base.replace(/\/$/, "")}/status`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000),
  }).catch((err: unknown) => {
    // Never let a transport failure look like an empty queue — that ambiguity is
    // the exact bug class this whole worker exists to fight.
    console.error(`✗ could not reach ${url}`);
    console.error(`  ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });

  if (res.status === 401) {
    console.error("✗ 401 unauthorized — SCHEDULE_TOKEN does not match the worker's secret.");
    process.exit(1);
  }
  if (!res.ok) {
    console.error(`✗ ${url} returned HTTP ${res.status}`);
    console.error(`  ${(await res.text()).slice(0, 400)}`);
    process.exit(1);
  }

  const body = await res.text();
  if (process.argv.includes("--json")) {
    console.log(body);
    return;
  }

  let status: StatusPayload;
  try {
    status = JSON.parse(body) as StatusPayload;
  } catch {
    console.error("✗ /status did not return JSON:");
    console.error(body.slice(0, 400));
    process.exit(1);
  }

  // `--detail` optionally takes a filter: `--detail tech`. Anything starting with
  // `-` is another flag, not the filter.
  const di = process.argv.indexOf("--detail");
  const detail = di >= 0;
  const next = detail ? process.argv[di + 1] : undefined;
  const only = next && !next.startsWith("-") ? next : undefined;

  console.log(renderQueue(status, Date.now(), { detail, only }));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
