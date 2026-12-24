/**
 * Normalised-title fallback key for the DeepSeek category cache.
 *
 * WHY: `deepseek_category_cache` is keyed `(source, source_id)`, which is the
 * right key when an event has a stable identity. Two sources violate that:
 *
 *   - eventbrite re-publishes the same listing daily with a NEW event id
 *     ("Function Room Rental Singapore (KOKOMO…)", "Waterfront Living …
 *     Showflat Appointment"), so the key could never hit and we re-paid for
 *     the same answer on every scrape.
 *   - onepa stamps the session date into the title, which is why 97.8% of its
 *     titles are unique; "WVRN Karaoke IG (29 Jun 2026)" and "… (9 Jul 2026)"
 *     are the same weekly programme and get the same answer, but never shared
 *     a cache row.
 *
 * Measured on production (2026-08-24): normalising titles collapses 50
 * eventbrite and 187 onepa events into reusable groups.
 *
 * SAFETY — why reusing an answer across a group is sound. `events.category`
 * does disagree within some groups (karaoke rows carry both `sports` and
 * `music`), but that is the hardcoded classifier being inconsistent, which is
 * precisely what this cache exists to override. The question that matters is
 * whether DEEPSEEK's answer is stable per group, and mostly it is: of 101 titles
 * with more than one stored answer (copy of 2026-12-23), 12 disagree, 1 of them
 * between two answers from after 2026-08-24.
 *
 * An answer for an event without a description is a guess (#790). The title alone
 * may not say what the event is, and the guess is shared like any other answer:
 * a karaoke session became `sports`, and so did the nine after it.
 *
 * This is a FALLBACK, never a replacement: the exact `(source, source_id)`
 * lookup runs first and wins, so an event with a stable id keeps its own
 * per-event answer and admin-confirmed rows are unaffected.
 */

/** Month names + common abbreviations, for stripping stamped dates. */
const MONTH = "jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec";

/**
 * Minimum alphanumeric characters that must survive normalisation.
 *
 * A short residue is too generic to share an answer safely: "Run" would key
 * every fun-run in the corpus onto one row. 6 is deliberately conservative —
 * a title that reduces below it simply falls back to the exact key path and
 * pays for its own answer, which is the pre-existing behaviour rather than a
 * regression.
 */
const MIN_KEY_CHARS = 6;

/**
 * The words of a key: Latin letters and digits, or letters of another script
 * with their marks (Tamil vowels). Without the second kind, every
 * "… | Read Chinese" of the National Library had one key and one answer (#785).
 * An accented Latin letter is in neither: "café" is stored as "caf", and a key
 * that changes shape finds no stored row.
 */
const WORDS = /[a-z0-9]+|(?:(?![\p{Script=Latin}\p{Script=Inherited}])[\p{L}\p{M}])+/gu;

/**
 * Reduce a title to a reuse key, or null when too little survives.
 *
 * Strips, in order: bracketed/parenthesised asides (where the date stamps
 * live), numeric dates, `<day> <month>` and `<month> <day>` pairs, 4-digit
 * years, then everything that is not in `WORDS`.
 *
 * Note a bare month WORD is deliberately not stripped on its own — only when
 * adjacent to a day number — so "Mayfair Gardens" keeps its name.
 */
export function categoryTitleKey(title: string | null | undefined): string | null {
  if (!title) return null;

  const key = title
    .toLowerCase()
    // Bracketed asides carry the stamped dates: "[ 25-08-2026 ]", "(29 Jun 2026)".
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    // Numeric dates: 1/7/2026, 25-08-2026.
    .replace(/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g, " ")
    // "29 Jun" / "Jun 29" — a month only counts as a date next to a day number.
    .replace(new RegExp(`\\b\\d{1,2}\\s+(?:${MONTH})[a-z]*\\b`, "g"), " ")
    .replace(new RegExp(`\\b(?:${MONTH})[a-z]*\\s+\\d{1,2}\\b`, "g"), " ")
    // Standalone years.
    .replace(/\b20\d{2}\b/g, " ")
    .match(WORDS)
    ?.join(" ");

  if (!key) return null;
  // Count real signal, not separators.
  if (key.replace(/\s+/g, "").length < MIN_KEY_CHARS) return null;
  return key;
}
