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

// The `\b` word-boundary list above catches `.constructor` and even the plain
// `["constructor"]` string (the whole word appears intact). It does NOT catch
// a token reassembled by string concatenation, e.g. `["con"+"structor"]`, which
// reaches Function via the object prototype and bypasses the blacklist entirely.
// Legitimate date/price extractors index arrays/matches by number or identifier
// (`m[1]`, `arr[i]`) — they never need a STRING-LITERAL computed member access.
// So reject any bracket member access that contains a quote character: this
// blocks `obj["anything"]` and, crucially, the split-token `["con"+"structor"]`
// bypass. This is defense-in-depth for the browser preview path (which has no
// node:vm sandbox); the scraper still executes learned bodies inside node:vm.
const BRACKET_STRING_ACCESS = /\[[^\]]*["'`]/;

/**
 * Static pre-persist gate. Returns false for bodies that are non-strings,
 * empty, over-long, reference a host-escape token, or use string-literal
 * computed member access (constructor-reassembly bypass). Callers should skip
 * the DB write (and surface it) rather than throw.
 */
export function isRuleBodySafe(body: unknown): body is string {
  if (typeof body !== "string") return false;
  if (body.length === 0 || body.length > MAX_RULE_BODY_LENGTH) return false;
  if (FORBIDDEN.test(body)) return false;
  return !BRACKET_STRING_ACCESS.test(body);
}

export const MAX_REGEX_PATTERN_LENGTH = 400;

// Catastrophic-backtracking heuristics. A perfect ReDoS detector is undecidable,
// but these reject the common evil-regex families that actually hang
// `regex.test()` on adversarial input. Learned regexes are simple format
// detectors (e.g. `\d{1,2}:\d{2}\s*(AM|PM)`), so none of these shapes is
// legitimate for a learned rule.
const REDOS_PATTERNS: RegExp[] = [
  // 1. Nested quantifier: a quantified group whose body also contains an
  //    UNBOUNDED quantifier, then quantified again — (a+)+, (a*)*, (\d+\s*)+,
  //    (.*,)*, (a+){10}, and the open-ended brace form (a{1,})+ / (\d{2,})*.
  //    The inner alternation covers [+*] AND {n,} (open-ended); bounded inner
  //    widths ({n}, {n,m}) are linear and deliberately NOT matched here so
  //    legitimate patterns like (\d{4})+ / (\d{2,4})+ still pass. The outer
  //    quantifier stays [*+{] (any repetition of the group amplifies).
  /\([^()]*(?:[+*]|\{\d+,\})[^()]*\)\s*[*+{]/,
  // 2. Alternation-under-quantifier with overlapping branches — (a|a)*, (a|ab)+,
  //    (\d+|\d+)* — the classic exponential-backtracking shape the nested-quantifier
  //    rule misses because the inner branches carry no quantifier themselves.
  /\([^()]*\|[^()]*\)\s*[*+{]/,
  // 3. Adjacent identical starred atoms — a*a*, .*.*, \d*\d* — which can match
  //    the same input two ways and blow up when followed by a failing tail.
  /(\\?.)\*\1\*/,
];

/**
 * Static gate for a DeepSeek-learned `regex_pattern` before it is compiled and
 * run against untrusted scraped text. Rejects non-strings, empty/over-long
 * patterns, and the catastrophic-backtracking families above. The regex runs on
 * the scraper's main thread with no timeout, so a bad pattern could otherwise
 * pin the process on a crafted page. Applied on BOTH persist and execute.
 */
export function isRegexPatternSafe(pattern: unknown): pattern is string {
  if (typeof pattern !== "string") return false;
  if (pattern.length === 0 || pattern.length > MAX_REGEX_PATTERN_LENGTH) return false;
  return !REDOS_PATTERNS.some((re) => re.test(pattern));
}
