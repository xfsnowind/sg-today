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
//
// `Promise`/`async`/`await` are rejected (round-4 M1): the node:vm `timeout`
// only bounds SYNCHRONOUS execution, so a body that returns a Promise whose
// continuation loops (`return Promise.resolve().then(()=>{while(true){}})`)
// returns in ~1ms — passing the timeout — and then pins the HOST event loop
// with no timeout at the next await. A synchronous date/price parser never
// needs them, and runExtractSandboxed also rejects a thenable RETURN value as
// a runtime backstop.
const FORBIDDEN =
  /\b(process|require|module|exports|globalThis|global|eval|Function|constructor|__proto__|import|Buffer|fetch|XMLHttpRequest|setTimeout|setInterval|queueMicrotask|Promise|async|await)\b/;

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

// String-from-codepoint / decode primitives. The bracket-string rule catches a
// key spelled with a quote (`["con"+"structor"]`), but NOT a key rebuilt from
// numeric codepoints, e.g. `String.fromCharCode(99,111,...)` → "constructor",
// then indexed via a variable (`obj[k][k]`) with no quote in the brackets. That
// round-3 bypass reached Function and read host process.env under the browser
// preview's new Function. Reject the reassembly primitives themselves; a
// legitimate date/price parser never needs to build identifiers from codepoints
// or decode percent-escapes. (Deliberately NOT `\bString\b` — real parsers use
// String(x); only the .fromCharCode/.fromCodePoint sinks are dangerous.)
const REASSEMBLY_PRIMITIVES =
  /\b(fromCharCode|fromCodePoint|atob|unescape|decodeURI|decodeURIComponent)\b/;

/**
 * Static pre-persist gate. Returns false for bodies that are non-strings,
 * empty, over-long, reference a host-escape token, use string-literal computed
 * member access (constructor-reassembly bypass), or use codepoint/decode
 * primitives to rebuild a forbidden identifier. Callers should skip the DB
 * write (and surface it) rather than throw.
 *
 * This static reject-list is defense-in-depth and cannot be complete against a
 * Turing-complete body — the real isolation is the scraper's node:vm sandbox
 * (runExtractSandboxed). The admin browser preview stays a known follow-up for
 * full iframe/Worker isolation.
 */
export function isRuleBodySafe(body: unknown): body is string {
  if (typeof body !== "string") return false;
  if (body.length === 0 || body.length > MAX_RULE_BODY_LENGTH) return false;
  if (FORBIDDEN.test(body)) return false;
  if (REASSEMBLY_PRIMITIVES.test(body)) return false;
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
  //    The inner alternation covers [+*] AND {n,} (open-ended). A fixed width
  //    {n} is linear; a variable RANGE {n,m} is handled by rule 5/6 below
  //    (round-5 SEC-1) so it is NOT included here. The outer quantifier stays
  //    [*+{] because an unbounded inner amplifies under ANY outer repetition
  //    (even a bounded {10}).
  /\([^()]*(?:[+*]|\{\d+,\})[^()]*\)\s*[*+{]/,
  // 2. Alternation-under-quantifier with overlapping branches — (a|a)*, (a|ab)+,
  //    (\d+|\d+)* — the classic exponential-backtracking shape the nested-quantifier
  //    rule misses because the inner branches carry no quantifier themselves.
  /\([^()]*\|[^()]*\)\s*[*+{]/,
  // 3. Adjacent identical starred atoms — a*a*, .*.*, \d*\d* — which can match
  //    the same input two ways and blow up when followed by a failing tail.
  /(\\?.)\*\1\*/,
  // 4. Nested-group amplification (round-4 H2). Rule 1's `[^()]*` span cannot
  //    cross an inner paren, so wrapping the inner quantifier in an extra group
  //    defeated it: ((a+))+, (((a+)))+, ((\d+))*, (?:(a+))+ all slipped through
  //    (node-confirmed .test() hung >20s). This rule anchors on the structural
  //    signal instead: an UNBOUNDED quantifier ([+*] or open-ended {n,}),
  //    followed by one-or-more group closes `)`, then an OUTER quantifier
  //    [*+{]. Because it matches from the inner quantifier to the closing
  //    paren(s) it tolerates any depth of nesting. `[^(]*` between the inner
  //    quantifier and the `)` keeps it from crossing into a sibling group, so
  //    legitimate patterns whose quantified group is NOT re-quantified (e.g.
  //    `\d+(x)+`, `(\d{4})+`, `\d{1,2}:\d{2}\s*(AM|PM)`) stay safe.
  /(?:[+*]|\{\d+,\})[^(]*\)+\s*[*+{]/,
  // 5. Variable-RANGE brace that IS the group's tail, under an UNBOUNDED outer
  //    quantifier (round-5 SEC-1, refined round-6 SEC-2). `(\d{2,4})+` lets the
  //    group match the same digit run many ways → catastrophic backtracking
  //    (node-confirmed (\d{2,4})+$ ~0.5s@40 chars → ~20s@55). The refinement:
  //    the range brace must sit IMMEDIATELY before the group close `)` — that
  //    "range is the whole tail" shape is what overlaps. A range followed by a
  //    MANDATORY separator/atom before the close (`(\d{1,2}[:.]\d{2})+`,
  //    `(\w{2,3}\s)+`) is anchored and linear, so it must NOT be flagged (the
  //    round-6 over-block fix). Outer must be unbounded (`[*+]`/`{n,}`); a
  //    bounded outer like `(\d{1,2}/){2}` stays allowed. `\{\d+,\d+\}` requires
  //    BOTH bounds so it never matches a fixed `{n}`. NOTE: a catastrophic
  //    pattern that hides the range behind an inner group (`(\d{2,4}(?:x)?)+`)
  //    slips this heuristic — the scraper's execute path bounds it instead via
  //    the vm-timeout `safeRegexTest` (apps/scraper/src/lib/rule-safety.ts), so
  //    heuristic completeness is no longer load-bearing for the scraper.
  /\([^()]*\{\d+,\d+\}\)\s*(?:[*+]|\{\d+,\})/,
  // 6. Nested variant of rule 5 — a range brace that is the tail of nested
  //    groups, e.g. ((\d{2,4}))+, mirroring how rule 4 covers rule 1's nesting
  //    blind spot. Same "immediately before the close(s)" refinement so a
  //    separator-anchored range inside nesting is not over-blocked.
  /\{\d+,\d+\}\)+\s*(?:[*+]|\{\d+,\})/,
];

/**
 * Static gate for a DeepSeek-learned `regex_pattern` before it is compiled and
 * run against untrusted scraped text. Rejects non-strings, empty/over-long
 * patterns, and the catastrophic-backtracking families above. This is a cheap
 * static PRE-FILTER applied on BOTH persist and execute; because a heuristic
 * cannot be complete, the scraper's execute path ALSO wraps `.test()` in a
 * `node:vm` timeout (`safeRegexTest` in apps/scraper/src/lib/rule-safety.ts, the
 * real bound). The edge/browser admin preview can't use `node:vm`, so this gate
 * is its only regex protection there (full iframe/Worker isolation is a tracked
 * follow-up).
 */
export function isRegexPatternSafe(pattern: unknown): pattern is string {
  if (typeof pattern !== "string") return false;
  if (pattern.length === 0 || pattern.length > MAX_REGEX_PATTERN_LENGTH) return false;
  return !REDOS_PATTERNS.some((re) => re.test(pattern));
}
