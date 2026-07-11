/**
 * Shared static safety gate for DeepSeek-learned `extract_logic` bodies.
 *
 * `date_format_rules.extract_logic` and `price_patterns.extract_logic` hold
 * JavaScript function *bodies* that the scraper executes on every run. These
 * bodies are authored by DeepSeek (see auto-fix.ts / price-auto-fix.ts) or
 * accepted via the admin panel — NOT hand-written by a trusted developer — so
 * they are semi-trusted and must pass this static reject-list BEFORE they are
 * persisted to the DB.
 *
 * This module is intentionally pure (no `node:vm`, no Node globals) so it is
 * safe to import from the Next.js edge runtime (the admin `confirm` route) as
 * well as the scraper. The runtime `node:vm` sandbox lives in the scraper's
 * lib/rule-safety.ts and is not part of this shared package.
 */

export const MAX_RULE_BODY_LENGTH = 4000;

// Host-escape / side-effect tokens. Deliberately does NOT include `while`/`for`
// — legitimate date parsers iterate, and the scraper's vm timeout guards
// runaway loops. Only host-escape tokens are rejected here.
const FORBIDDEN =
  /\b(process|require|module|exports|globalThis|global|eval|Function|constructor|__proto__|import|Buffer|fetch|XMLHttpRequest|setTimeout|setInterval|queueMicrotask)\b/;

/**
 * Static pre-persist gate. Returns false for bodies that are non-strings,
 * empty, over-long, or reference a host-escape token. Callers should skip the
 * DB write (and surface it) rather than throw.
 */
export function isRuleBodySafe(body: unknown): body is string {
  if (typeof body !== "string") return false;
  if (body.length === 0 || body.length > MAX_RULE_BODY_LENGTH) return false;
  return !FORBIDDEN.test(body);
}
