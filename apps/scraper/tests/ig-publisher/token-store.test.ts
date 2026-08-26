/**
 * Where the refreshed token lives.
 *
 * A Worker CANNOT rewrite its own secret — `env` bindings are static and
 * changing one needs a redeploy. So the refreshed token has to be stored
 * somewhere the worker can write, and the DO's own storage is the obvious place:
 * it already exists for the schedule, so this adds no new binding, no KV
 * namespace, and no extra latency on the publish path.
 *
 * `IG_ACCESS_TOKEN` (the secret) therefore becomes the SEED. Once a refresh has
 * happened the stored token is newer and wins. Preferring the store is what makes
 * the rotation actually take effect — reading the secret first would silently
 * keep using a token that is drifting towards expiry.
 */
import { describe, expect, it } from "vitest";
import {
  pickToken,
  needsRefresh,
  REFRESH_AFTER_DAYS,
  type StoredToken,
} from "../../../../workers/ig-publisher/src/token-store.js";

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

describe("pickToken", () => {
  it("uses the secret when nothing has been stored yet", () => {
    expect(pickToken("seed", null)).toBe("seed");
  });

  it("prefers the stored token once a refresh has happened", () => {
    const stored: StoredToken = {
      accessToken: "refreshed",
      refreshedAt: NOW,
      expiresAt: NOW + 60 * DAY,
    };
    expect(pickToken("seed", stored)).toBe("refreshed");
  });

  it("falls back to the secret if the stored entry is malformed", () => {
    // Losing the store must not take the publisher down — the seed still works
    // until its own 60 days run out.
    expect(pickToken("seed", { accessToken: "" } as StoredToken)).toBe("seed");
  });
});

describe("needsRefresh", () => {
  const stored = (ageDays: number): StoredToken => ({
    accessToken: "t",
    refreshedAt: NOW - ageDays * DAY,
    expiresAt: NOW - ageDays * DAY + 60 * DAY,
  });

  it("refreshes nothing younger than 24h — Meta rejects that", () => {
    expect(needsRefresh(stored(0.5), NOW)).toBe(false);
  });

  it("refreshes once the token is older than the weekly cadence", () => {
    expect(needsRefresh(stored(REFRESH_AFTER_DAYS + 1), NOW)).toBe(true);
  });

  it("does not refresh a token still inside the cadence window", () => {
    expect(needsRefresh(stored(REFRESH_AFTER_DAYS - 1), NOW)).toBe(false);
  });

  it("refreshes when nothing is stored — the seed's age is unknown", () => {
    // The seed could have been minted weeks ago; assume it needs attention.
    expect(needsRefresh(null, NOW)).toBe(true);
  });

  it("gives up on an already-expired token rather than retrying forever", () => {
    // Past expiry there is no API path back — it needs the dashboard flow by
    // hand, so the worker should say so instead of burning attempts.
    const dead: StoredToken = {
      accessToken: "t",
      refreshedAt: NOW - 90 * DAY,
      expiresAt: NOW - DAY,
    };
    expect(needsRefresh(dead, NOW)).toBe(false);
  });

  it("leaves ~8 chances before expiry", () => {
    // The window is one-sided: miss it and recovery is manual. Weekly attempts
    // against a 60-day life is the margin that makes that acceptable.
    expect(60 / REFRESH_AFTER_DAYS).toBeGreaterThanOrEqual(8);
  });
});
