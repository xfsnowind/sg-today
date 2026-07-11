/**
 * Best-effort in-memory sliding-window rate limiter for the public POST
 * endpoints (contact / feedback / report-event), keyed by client IP.
 *
 * IMPORTANT — deployment note: on Cloudflare Pages (edge runtime) each isolate
 * has its own memory, so this is a FIRST line of defense against naive scripted
 * floods (which tend to cluster on one colo/isolate for a short window), not a
 * hard cross-isolate guarantee. For a durable global limit, back these routes
 * with a Cloudflare WAF rate-limiting rule (dashboard) or a KV / Durable Object
 * counter. This module keeps the app self-protecting with zero extra infra.
 */

const buckets = new Map<string, number[]>();
// Defensive cap so a flood of distinct IPs cannot grow the map without bound.
const MAX_KEYS = 10_000;

/** Extract the caller IP, preferring Cloudflare's header, then XFF. */
export function clientIp(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}

/**
 * Returns true if the call is ALLOWED (under the limit), false if it should be
 * rejected with 429. `limit` calls are permitted per `windowMs` per key.
 */
export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  if (buckets.size > MAX_KEYS) buckets.clear();
  const recent = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    buckets.set(key, recent);
    return false;
  }
  recent.push(now);
  buckets.set(key, recent);
  return true;
}

/** Test-only: reset the internal state between cases. */
export function __resetRateLimit(): void {
  buckets.clear();
}
