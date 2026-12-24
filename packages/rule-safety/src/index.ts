/**
 * Shared static safety gate for DeepSeek-learned `extract_logic` bodies.
 *
 * `date_format_rules.extract_logic` and `price_patterns.extract_logic` hold JS
 * function *bodies* the scraper executes every run. They are authored by
 * DeepSeek (auto-fix.ts / price-auto-fix.ts) or accepted via the admin panel —
 * NOT by a trusted developer — so they are semi-trusted and must pass this
 * static reject-list BEFORE being persisted.
 *
 * Intentionally pure (no `node:vm`, no Node globals) so the Next.js edge runtime
 * (admin `confirm` route) can import it as well as the scraper. The runtime
 * `node:vm` sandbox lives in the scraper's lib/rules/rule-safety.ts, not here.
 */

export const MAX_RULE_BODY_LENGTH = 4000;

// Host-escape / side-effect tokens. Deliberately does NOT include `while`/`for`
// — legitimate date parsers iterate, and the scraper's vm timeout guards
// runaway loops. Only host-escape tokens are rejected here.
//
// `Promise`/`async`/`await` are rejected (round-4 M1): the node:vm `timeout`
// bounds only SYNCHRONOUS execution, so a body returning a Promise whose
// continuation loops (`return Promise.resolve().then(()=>{while(true){}})`)
// returns in ~1ms — passing the timeout — then pins the HOST event loop with no
// timeout at the next await. A synchronous date/price parser never needs them;
// runExtractSandboxed also rejects a thenable RETURN value as a backstop.
const FORBIDDEN =
  /\b(process|require|module|exports|globalThis|global|eval|Function|constructor|__proto__|import|Buffer|fetch|XMLHttpRequest|setTimeout|setInterval|queueMicrotask|Promise|async|await)\b/;

// The `\b` list above catches `.constructor` and plain `["constructor"]` (the
// word appears intact), but NOT a token reassembled by concatenation —
// `["con"+"structor"]` reaches Function via the object prototype, bypassing the
// blacklist entirely. Legitimate extractors index by number or identifier
// (`m[1]`, `arr[i]`) and never need a STRING-LITERAL computed member access, so
// reject any bracket access containing a quote: blocks `obj["anything"]` and,
// crucially, the split-token bypass. Defense-in-depth for the browser preview
// path (no node:vm); the scraper still runs learned bodies inside node:vm.
const BRACKET_STRING_ACCESS = /\[[^\]]*["'`]/;

// String-from-codepoint / decode primitives. The bracket-string rule catches a
// quoted key, but NOT one rebuilt from numeric codepoints —
// `String.fromCharCode(99,111,...)` → "constructor", then indexed via a variable
// (`obj[k][k]`) with no quote in the brackets. That round-3 bypass reached
// Function and read host process.env under the browser preview's new Function.
// Reject the reassembly primitives themselves; a legitimate parser never builds
// identifiers from codepoints or decodes percent-escapes. (Deliberately NOT
// `\bString\b` — real parsers use String(x); only the .fromCharCode /
// .fromCodePoint sinks are dangerous.)
const REASSEMBLY_PRIMITIVES =
  /\b(fromCharCode|fromCodePoint|atob|unescape|decodeURI|decodeURIComponent)\b/;

// JavaScript reads `\u0063onst` as `const`, and a string literal also decodes
// `\x63`. The token lists also read the names as the engine does. The bracket rule
// keeps the text as written: `[\u0022\u201c]` is a character class of quotes.
const ESCAPED_CHAR = /\\u\{([0-9a-f]+)\}|\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi;
const MAX_CODE_POINT = 0x10ffff;

function decodeEscapes(body: string): string {
  return body.replace(ESCAPED_CHAR, (escape: string, ...hex: string[]) => {
    const codePoint = parseInt(hex[0] ?? hex[1] ?? hex[2]!, 16);
    return codePoint <= MAX_CODE_POINT ? String.fromCodePoint(codePoint) : escape;
  });
}

/**
 * Static pre-persist gate against the bypasses documented above. Callers should
 * skip the DB write (and surface it) rather than throw.
 *
 * Defense-in-depth only — a static reject-list cannot be complete against a
 * Turing-complete body. The real isolation is the scraper's node:vm sandbox
 * (runExtractSandboxed) and, in the admin pages, the opaque-origin Worker of
 * apps/web/lib/admin/rule-sandbox.ts.
 */
export function isRuleBodySafe(body: unknown): body is string {
  if (typeof body !== "string") return false;
  if (body.length === 0 || body.length > MAX_RULE_BODY_LENGTH) return false;
  for (const text of [body, decodeEscapes(body)]) {
    if (FORBIDDEN.test(text)) return false;
    if (REASSEMBLY_PRIMITIVES.test(text)) return false;
  }
  return !BRACKET_STRING_ACCESS.test(body);
}

export const MAX_REGEX_PATTERN_LENGTH = 400;

// Catastrophic-backtracking heuristics. A perfect ReDoS detector is undecidable,
// but these reject the common evil-regex families that actually hang
// `regex.test()` on adversarial input. Learned regexes are simple format
// detectors (e.g. `\d{1,2}:\d{2}\s*(AM|PM)`), so none of these shapes is
// legitimate for a learned rule.
const REDOS_PATTERNS: RegExp[] = [
  // 1. Nested quantifier: a quantified group whose body also holds an UNBOUNDED
  //    quantifier — (a+)+, (a*)*, (\d+\s*)+, (.*,)*, (a+){10}, and the
  //    open-ended brace form (a{1,})+ / (\d{2,})*. Inner alternation covers
  //    [+*] AND {n,}. A fixed {n} is linear; a variable RANGE {n,m} is left to
  //    rules 5/6 (round-5 SEC-1). Outer stays [*+{] because an unbounded inner
  //    amplifies under ANY outer repetition, even a bounded {10}.
  /\([^()]*(?:[+*]|\{\d+,\})[^()]*\)\s*[*+{]/,
  // 2. Alternation-under-quantifier with overlapping branches — (a|a)*, (a|ab)+,
  //    (\d+|\d+)*. Classic exponential shape rule 1 misses, since the inner
  //    branches carry no quantifier themselves.
  /\([^()]*\|[^()]*\)\s*[*+{]/,
  // 3. Adjacent identical starred atoms — a*a*, .*.*, \d*\d* — match the same
  //    input two ways and blow up when followed by a failing tail.
  /(\\?.)\*\1\*/,
  // 4. Nested-group amplification (round-4 H2). Rule 1's `[^()]*` span can't
  //    cross an inner paren, so an extra wrapping group defeated it: ((a+))+,
  //    (((a+)))+, ((\d+))*, (?:(a+))+ all slipped through (node-confirmed
  //    .test() hung >20s). This anchors on the structural signal instead:
  //    UNBOUNDED quantifier ([+*] or {n,}) → one-or-more group closes `)` →
  //    OUTER quantifier [*+{]; matching through the closing paren(s) tolerates
  //    any nesting depth. `[^(]*` stops it crossing into a sibling group, so
  //    patterns whose quantified group is NOT re-quantified (`\d+(x)+`,
  //    `(\d{4})+`, `\d{1,2}:\d{2}\s*(AM|PM)`) stay safe.
  /(?:[+*]|\{\d+,\})[^(]*\)+\s*[*+{]/,
  // 5. Variable-RANGE brace that IS the group's tail, under an UNBOUNDED outer
  //    quantifier (round-5 SEC-1, refined round-6 SEC-2). `(\d{2,4})+` lets the
  //    group match one digit run many ways → catastrophic backtracking
  //    (node-confirmed (\d{2,4})+$ ~0.5s@40 chars → ~20s@55). The range must sit
  //    IMMEDIATELY before the close `)` — that "range is the whole tail" shape is
  //    what overlaps. A range followed by a MANDATORY separator/atom
  //    (`(\d{1,2}[:.]\d{2})+`, `(\w{2,3}\s)+`) is anchored and linear and must
  //    NOT be flagged (the round-6 over-block fix). Outer must be unbounded
  //    (`[*+]`/`{n,}`); a bounded outer like `(\d{1,2}/){2}` stays allowed.
  //    `\{\d+,\d+\}` requires BOTH bounds so a fixed `{n}` never matches. NOTE:
  //    a pattern hiding the range behind an inner group (`(\d{2,4}(?:x)?)+`)
  //    slips this heuristic — the scraper's execute path bounds it via the
  //    vm-timeout `safeRegexTest` (apps/scraper/src/lib/rules/rule-safety.ts), so
  //    heuristic completeness is no longer load-bearing for the scraper.
  /\([^()]*\{\d+,\d+\}\)\s*(?:[*+]|\{\d+,\})/,
  // 6. Nested variant of rule 5 — a range brace tailing nested groups, e.g.
  //    ((\d{2,4}))+, mirroring how rule 4 covers rule 1's nesting blind spot.
  //    Same "immediately before the close(s)" refinement so a
  //    separator-anchored range inside nesting is not over-blocked.
  /\{\d+,\d+\}\)+\s*(?:[*+]|\{\d+,\})/,
];

/**
 * Static gate for a DeepSeek-learned `regex_pattern` before it is compiled and
 * run against untrusted scraped text: rejects the catastrophic-backtracking
 * families above. A cheap PRE-FILTER applied on BOTH persist and execute; since
 * a heuristic cannot be complete, the scraper's execute path ALSO wraps `.test()`
 * in a `node:vm` timeout (`safeRegexTest` in apps/scraper/src/lib/rules/rule-safety.ts
 * — the real bound). The edge/browser admin preview can't use `node:vm`, so this
 * gate is its only regex protection there (full iframe/Worker isolation is a
 * tracked follow-up).
 */
export function isRegexPatternSafe(pattern: unknown): pattern is string {
  if (typeof pattern !== "string") return false;
  if (pattern.length === 0 || pattern.length > MAX_REGEX_PATTERN_LENGTH) return false;
  return !REDOS_PATTERNS.some((re) => re.test(pattern));
}
