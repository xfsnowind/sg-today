/**
 * Persisting a rotated Instagram access token.
 *
 * THE CONSTRAINT: a Worker cannot rewrite its own secret. `env` bindings are
 * static — changing `IG_ACCESS_TOKEN` requires a redeploy, which an unattended
 * weekly refresh obviously cannot do.
 *
 * So `IG_ACCESS_TOKEN` is the SEED, and refreshed tokens live in the Durable
 * Object's own storage. That storage already exists for the schedule, so this
 * needs no new KV namespace, no extra binding, and adds no latency to the
 * publish path.
 *
 * Reading the store FIRST is what makes rotation take effect. Preferring the
 * secret would silently keep using a token drifting toward expiry while the
 * refreshes piled up unused — the failure would look like the refresh working
 * fine right up until publishing broke.
 */

/** Refresh cadence in days. */
export const REFRESH_AFTER_DAYS = 7;

/** Meta rejects a refresh on a token younger than this. */
const MIN_AGE_DAYS = 1;

const DAY_MS = 86_400_000;

export interface StoredToken {
  accessToken: string;
  /** When this token was obtained, epoch ms. */
  refreshedAt: number;
  /** When it stops working, epoch ms. */
  expiresAt: number;
}

/**
 * Which token to use now. The stored one wins when present and well-formed;
 * a missing or corrupt entry falls back to the seed so a lost store degrades to
 * "works until the seed's own 60 days run out" rather than an outage.
 */
export function pickToken(seed: string, stored: StoredToken | null): string {
  if (stored && typeof stored.accessToken === "string" && stored.accessToken.length > 0) {
    return stored.accessToken;
  }
  return seed;
}

/**
 * Whether to attempt a refresh.
 *
 * Three boundaries, each for a different reason:
 *   - younger than 24h → Meta refuses the refresh outright
 *   - already expired → there is no API path back; it needs the dashboard flow
 *     by hand, so retrying only hides that
 *   - nothing stored → the seed's age is unknown, so assume it needs attention
 *
 * Weekly against a 60-day life leaves ~8 attempts before anything is lost,
 * which matters because the window is one-sided.
 */
export function needsRefresh(stored: StoredToken | null, now: number): boolean {
  if (!stored || typeof stored.refreshedAt !== "number") return true;
  if (typeof stored.expiresAt === "number" && stored.expiresAt <= now) return false;
  const ageDays = (now - stored.refreshedAt) / DAY_MS;
  if (ageDays < MIN_AGE_DAYS) return false;
  return ageDays >= REFRESH_AFTER_DAYS;
}

/** Days until a stored token expires; null when unknown. */
export function daysUntilExpiry(stored: StoredToken | null, now: number): number | null {
  if (!stored || typeof stored.expiresAt !== "number") return null;
  return Math.round((stored.expiresAt - now) / DAY_MS);
}
