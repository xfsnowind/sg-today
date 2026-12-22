import { describe, it, expect } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { unstable_readConfig } from "wrangler";

// Read the way `wrangler deploy` reads it, so a key under the wrong table or a
// misspelt one fails here instead of deploying as a no-op.
const config = unstable_readConfig({
  config: resolve(dirname(fileURLToPath(import.meta.url)), "../wrangler.toml"),
});

// The account's Workers Logs allowance is 0.5 GB a day on the Free plan, and
// this Worker is the only one that gets real traffic: every image on the site
// is one invocation. Each invocation log is ~5 kB of request metadata, so on
// 2026-12-22 107k image requests (mostly local E2E) filled the allowance and
// Cloudflare dropped the rest of the day's logs. The lines worth keeping are
// the Worker's own console.log calls: upstream errors, blocked hosts, decode
// failures, "cf.image not applied".
describe("image-proxy observability", () => {
  // `logs.enabled` is set explicitly: wrangler uploads the logs table as
  // written, so a block holding only invocation_logs must not read as logs off.
  it("keeps the Worker's own log lines", () => {
    expect(config.observability?.enabled).toBe(true);
    expect(config.observability?.logs?.enabled).toBe(true);
  });

  it("drops the per-request invocation log", () => {
    expect(config.observability?.logs?.invocation_logs).toBe(false);
  });

  // Sampling would cut the error lines along with the noise: a failure seen in
  // 1 of 20 requests is a failure nobody reads.
  it("does not sample the log lines away", () => {
    expect(config.observability?.head_sampling_rate ?? 1).toBe(1);
    expect(config.observability?.logs?.head_sampling_rate ?? 1).toBe(1);
  });
});
