/**
 * The anchor of a learned category rule: the piece of an event title that is
 * saved in `category_keywords`, so that the next event of the same kind gets its
 * category without a DeepSeek call.
 */
import type { CategoryId } from "@sg-today/types";
import { withoutPlace } from "../handlers/onepa-description.js";
import { anchorText, type CategoryKeywordRule } from "./categorize.js";

/**
 * Extract a generalizable keyword from an event title for the
 * `category_keywords` table, by stripping venue and parenthetical suffixes. The
 * goal: when DeepSeek corrects "Toastmasters Public Speaking Club @ Bishan CC"
 * to ["workshops"], the keyword "toastmasters public speaking club" matches the
 * same series at any other venue without a per-event correction.
 */
export function extractCategoryKeyword(title: string): string {
  return anchorText(
    title
      // "@ Venue" / " - Venue". Whitespace is REQUIRED around the separator,
      // otherwise a joint hyphenated word is cut mid-word: `\s*` truncated 573 of
      // 10,726 production anchors, "K-bridge Social Mix" -> "k" (which
      // isUsableCategoryKeyword then vetoes, so the event learned nothing at all)
      // and "Building Multi-Agent AI Systems" -> "building multi". `@` keeps
      // optional whitespace — it is never part of a word.
      .replace(/(?:\s*@\s*|\s+[—–-]\s+)[^()]*$/u, "")
      .replace(/\s*\([^)]*\)\s*$/u, ""), // "(May 2026)" / "(Beginner)"
  );
}

/**
 * Rows built from a DeepSeek correction. Skips 'others' / 'free' (former is
 * fallback noise; latter is a flag, not a category). One row per non-skip
 * category; empty when keyword extraction fails.
 */
interface BuiltKeywordRule extends CategoryKeywordRule {
  category: CategoryId;
  is_active: boolean;
  auto_generated: boolean;
  source_event_count: number;
}

const MONTH_OR_DAY =
  /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/;

/** Says that somebody holds the event and not what it is: "Global Ports Forum presents a course". */
const PRESENTS = /^(?:proudly )?(?:presents?|presented by)$/;

/**
 * Admission guard for a learned anchor. An anchor derived from a noise-only
 * title carries no category signal, and because a Step 0 hit skips the hardcoded
 * block entirely (see `categorize.ts`), such a rule REPLACES a classification
 * the hardcoded rules would have got right rather than merely adding a tag.
 *
 * The guard must be on the WRITE side: production's worst case was `"2026"` ->
 * `sports`, matching 3,247 events by title alone, and word-boundary matching
 * cannot help because `"2026"` IS a whole word.
 *
 * A year inside a longer anchor is fine (`"coldplay world tour 2026"`) — the
 * anchor still identifies the event. Length is counted in CODEPOINTS so CJK
 * clears an ASCII-shaped floor: `"音乐会"` is 3 real words' worth of signal.
 */
export function isUsableCategoryKeyword(keyword: string): boolean {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return false;

  const alnum = kw.replace(/[^\p{L}\p{N}]/gu, "");
  if (!alnum) return false;

  // Pure numbers carry no category signal.
  if (/^\d+(st|nd|rd|th)?$/.test(alnum)) return false;

  // A bare month/weekday, optionally carrying a year.
  const noYear = kw
    .replace(/['’]?\d{2,4}\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (MONTH_OR_DAY.test(noYear)) return false;

  // Learned from one club night, "presents" made port management courses `music` (#895).
  if (PRESENTS.test(kw.replace(/[^\p{L} ]/gu, "").trim())) return false;

  // A 2-3 character Chinese anchor is a real word, unlike a 2-3 letter ASCII
  // acronym ("co", "m3", "wec", ... all seen in production).
  if (/[^\p{ASCII}]/u.test(alnum)) return [...alnum].length >= 2;

  return alnum.length >= 4;
}

/**
 * Longest mechanical anchor we accept as-is. At or below this, the anchor is
 * already specific enough to reuse and asking DeepSeek to shorten it would buy
 * nothing — see `needsAnchorSuggestion`.
 */
export const ANCHOR_WORD_LIMIT = 3;

/**
 * Does this event need DeepSeek to propose a reusable anchor, or is the
 * mechanical one already short enough?
 *
 * Measured over 581 suspicious production events: 27.7% land at <=3 words. Such
 * an event keeps its mechanical anchor (processBatch ignores a model anchor for
 * it), and a batch made only of such events omits the anchor task
 * (`chunkCategoryBatches`).
 */
export function needsAnchorSuggestion(title: string): boolean {
  const words = extractCategoryKeyword(title).split(/\s+/).filter(Boolean).length;
  return words > ANCHOR_WORD_LIMIT;
}

/**
 * Pick the anchor to learn from: the model's suggestion when it genuinely occurs
 * in the title, otherwise the mechanical `extractCategoryKeyword` fallback.
 *
 * The substring check is the load-bearing part. A learned anchor is only useful
 * if it matches the text `categorizeEvent` will later be given, so a paraphrase
 * ("fitness class" for "Morning Exercise") produces a row that can never fire —
 * the same unreachable-by-construction failure as the inline date rules that
 * were trained on the DeepSeek prompt rather than the trigger text and matched 0
 * of 6. Verifying is cheap and makes model hallucination a non-issue.
 *
 * Both sides go through `anchorText`, which is also what `categorizeEvent` matches
 * the anchor against.
 */
export function chooseAnchor(title: string, modelAnchor?: string | null): string {
  const fallback = extractCategoryKeyword(title);
  if (!modelAnchor) return fallback;

  const anchor = anchorText(modelAnchor);
  if (!anchor) return fallback;

  return anchorText(title).includes(anchor) ? anchor : fallback;
}

/** The fields of an event that decide what is learned from it. */
interface AnchorEvent {
  title: string;
  source: string;
  description?: string | null;
}

/** The words of a name; an apostrophe stays inside its word ("st george's"). */
function wordsOf(text: string): string[] {
  return anchorText(text).match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? [];
}

/**
 * Does `word` spell the start of this name, each word in full or by its initial?
 * "bgrn" is "Blangah Garden RN", "bbz11" is "Bukit Batok Zone 11 RN".
 */
export function spells(word: string, [next, ...rest]: string[]): boolean {
  if (!word) return true;
  if (!next) return false;
  return (
    (word.startsWith(next) && spells(word.slice(next.length), rest)) ||
    (word[0] === next[0] && spells(word.slice(1), rest))
  );
}

/**
 * Does the anchor say only who runs the event? Most onePA titles open with the
 * organiser ("Zhenghua CC - Rummy O"), and a rule for it puts one event's
 * category on everything that club does (#796).
 *
 * The organiser is the name in brackets that ends each onePA description. On a 📍
 * line these can hold a room instead ("Zhenghua CC MPH (Level 2)"): the venue
 * already names the club then (`onepa.ts`), and the whole line is read.
 *
 * A title can also name an organiser that the description does not have, in a
 * label: "[Limbang - SMP] Yoga", held by Stagmont Park RN. An anchor cut inside
 * that label is never the activity.
 *
 * In the other sources a place name can be the event itself (a ticket for a
 * museum), and a label the name of a series.
 */
function namesOnlyOrganiser(anchor: string, ev: AnchorEvent): boolean {
  if (ev.source !== "onepa") return false;
  if (/^\[[^\]]*$/.test(anchor)) return true;

  const description = withoutPlace(ev);
  const brackets = /\(([^()]+)\)\s*$/.exec(description)?.[1] ?? "";
  const holdRoom = description.startsWith("📍") && !/\b(?:CC|RN|RC|NC)$/.test(brackets);
  const organiser = wordsOf(holdRoom ? description : brackets);
  return wordsOf(anchor).every((word) =>
    organiser.some((_, i) => spells(word, organiser.slice(i))),
  );
}

/**
 * The anchor of this event when `buildKeywordRules` refuses it as the name of the
 * organiser, for the log.
 */
export function refusedOrganiser(ev: AnchorEvent, modelAnchor?: string | null): string | null {
  const keyword = chooseAnchor(ev.title, modelAnchor);
  return isUsableCategoryKeyword(keyword) && namesOnlyOrganiser(keyword, ev) ? keyword : null;
}

export function buildKeywordRules(
  ev: AnchorEvent,
  categories: (CategoryId | "free")[],
  /** Anchor suggested by DeepSeek in the same call as the classification. */
  modelAnchor?: string | null,
): BuiltKeywordRule[] {
  const keyword = chooseAnchor(ev.title, modelAnchor);
  // Withhold the reusable rule when the anchor carries no category signal. The
  // DeepSeek correction to events.category still stands — only the rule drops.
  if (!isUsableCategoryKeyword(keyword) || namesOnlyOrganiser(keyword, ev)) return [];
  // An answer that also says "others" is not sure of the rest (#467): "Board
  // Games for Seniors" came back as family + others once and as others 11 times.
  // The event keeps its answer; a rule would put it on every later title.
  if (categories.includes("others")) return [];
  const useful = categories.filter((c) => c !== "free");
  return useful.map((category) => ({
    keyword,
    category,
    source: ev.source,
    match_scope: "both",
    priority: 5,
    is_active: true,
    auto_generated: true,
    source_event_count: 1,
  }));
}
