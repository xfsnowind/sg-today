/**
 * Ticket-release parsing for thekallang, WITHOUT a model (#61).
 *
 * 🚨 THIS IS THE MAIN PATH, and it replaces a DeepSeek-first design that the
 * data disproved. Three claims justified reaching for a model; none survived
 * contact with the 8 captured pages:
 *
 *   - "the comma date form breaks every pattern" — `[:,]` covers both
 *     `3 Jun 2026 : 12PM` and `11 August 2026, 12PM`.
 *   - "tier labels diverge wildly" — true, and it does not matter, which is a
 *     different thing from being easy. The TIME is anchored on `Start:` /
 *     `End:` and parses exactly; the label is decoration, read best-effort
 *     (see `labelBefore` — locating it precisely turned out to be the fiddly
 *     part, and deliberately is not chased). 15 of 17 get a real name, 2 get
 *     a neutral one, and no instant depends on any of it.
 *   - "per-show nesting is not expressible" — BIGBANG's four markers are laid
 *     out LINEARLY beneath their show headings, so reading them in order gets
 *     all four.
 *
 * Measured: 17 of 17 labelled release times across the 8 fixtures, zero API
 * cost. The model-first version hit its output ceiling on all six ticketed
 * pages — `reasoning_tokens` up to 5910 consumed the whole budget, answers
 * truncated mid-object — and reported ZERO tiers while being billed in full,
 * which is byte-identical to "no page has a ladder". A regex cannot fail that
 * way.
 *
 * DeepSeek remains as a fallback for label-free prose (1 of 8 pages). See
 * `onsale-extract.ts`.
 */
import { DateTime } from "luxon";
import type { OnSaleTier } from "../deepseek/deepseek-onsale-cache.js";
import { SGT, toUtcIso } from "../dates/sgt-time.js";

/** Sanity window for a release year — rejects a hallucinated 0001 or 9999. */
const MIN_YEAR = 2020;
const MAX_YEAR = 2100;

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const MONTH_ALT =
  "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t)?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";

/**
 * A labelled release marker.
 *
 * `[:,]?` — upstream separates the date from the time with a colon on some
 * pages (`3 Jun 2026 : 12PM`) and a comma on others (`11 August 2026, 12PM`).
 * Both are live and both must parse; treating one as the format is what made
 * an earlier pass report 27 pages as 17.
 *
 * The minute group is optional (`12PM` and `11:59PM` both occur), and the
 * am/pm marker is required — a bare `12` in this text is a ticket count or a
 * price far more often than an hour.
 */
const LABELLED = new RegExp(
  String.raw`\b(Start|End)\b\s*:?\s*(\d{1,2})\s+(${MONTH_ALT})\s+(\d{4})\s*[:,]?\s*(\d{1,2})(?:[:.](\d{2}))?\s*(AM|PM)\b`,
  "gi",
);

/** Convert a 12-hour clock reading to a 24-hour hour. */
function to24h(hour12: number, meridiem: string): number | null {
  if (hour12 < 1 || hour12 > 12) return null;
  const pm = meridiem.toUpperCase() === "PM";
  if (hour12 === 12) return pm ? 12 : 0;
  return pm ? hour12 + 12 : hour12;
}

/** Integer SGT wall-clock components — the ONLY accepted time shape. */
export interface OnSaleParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

/**
 * Build the UTC instant for an SGT wall-clock release time, read by the regex
 * here or by the model in `onsale-extract.ts`.
 *
 * 🚨 COMPONENTS, NEVER A STRING — verified by execution, not by reading:
 *
 *   DateTime.fromISO("2026-09-11T12:00:00Z", { zone: "Asia/Singapore" })
 *     -> isValid: true, .hour === 20     <- 8h silent shift, no error signal
 *
 * `fromSGTWallClock` IS that call, so routing a parsed date, or a model answer
 * that carries an offset ("...Z", "...+08:00"), through a string would
 * reinterpret the instant 8 hours late while reporting itself valid — BTS's
 * release time wrong with everything green. `fromObject` cannot carry an
 * embedded offset, so the bug is impossible by construction.
 *
 * Range-checked before construction, and `isValid` checked after: the `!` inside
 * `toUtcIso` is only safe on a checked DateTime, and this also rejects
 * 31 February rather than rolling it into March.
 */
export function onSaleInstantFromParts(t: OnSaleParts): string | null {
  if (!Number.isInteger(t.year) || t.year < MIN_YEAR || t.year > MAX_YEAR) return null;
  if (!Number.isInteger(t.month) || t.month < 1 || t.month > 12) return null;
  if (!Number.isInteger(t.day) || t.day < 1 || t.day > 31) return null;
  if (!Number.isInteger(t.hour) || t.hour < 0 || t.hour > 23) return null;
  if (!Number.isInteger(t.minute) || t.minute < 0 || t.minute > 59) return null;
  const dt = DateTime.fromObject(t, { zone: SGT });
  return dt.isValid ? toUtcIso(dt) : null;
}

/**
 * A per-show sub-heading, e.g. `17 October Show`.
 *
 * 🚨 A CONCERT CAN RUN SEVERAL NIGHTS WITH A LADDER EACH. BIGBANG plays 17 and
 * 18 October and its page is two-dimensional — tier × show:
 *
 *   BIGBANG V.I.P MEMBERSHIP PRESALE
 *     17 October Show   Start: 11 August 2026, 12PM
 *     18 October Show   Start: 1 September 2026, 4PM
 *   General Sale
 *     17 October Show   Start: 13 August 2026, 10AM
 *     18 October Show   Start: 3 September 2026, 4PM
 *
 * All four instants parsed before this existed, but every `showDate` was null,
 * so "when do tickets for the 18th open?" was unanswerable.
 *
 * No year on the heading, so it is inferred from the release date that
 * follows: tickets never go on sale AFTER the show, so a show month earlier
 * than the release month means the next year.
 */
const SHOW_HEADING = new RegExp(String.raw`\b(\d{1,2})\s+(${MONTH_ALT})\s+Show\b`, "gi");

interface ShowHeading {
  index: number;
  day: number;
  month: number;
}

/** Read every per-show sub-heading in document order. */
function readShowHeadings(text: string): ShowHeading[] {
  const out: ShowHeading[] = [];
  for (const m of text.matchAll(SHOW_HEADING)) {
    const month = MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (!month) continue;
    out.push({ index: m.index ?? 0, day: Number(m[1]), month });
  }
  return out;
}

/**
 * The show night a marker at `index` belongs to — POSITIONAL, because that is
 * exactly how the page is laid out. Guessing by proximity would be a heuristic
 * where the document already states the answer.
 *
 * Returns null when the page has no sub-headings at all, which means "this
 * ladder is not per-show" and never "we failed to read it". Only 1 of the 8
 * captured pages uses them, so inventing a value for the rest would be
 * fabrication.
 */
function showDateFor(
  headings: ShowHeading[],
  index: number,
  releaseIso: string | null,
): string | null {
  if (headings.length === 0) return null;
  let owner: ShowHeading | null = null;
  for (const h of headings) {
    if (h.index < index) owner = h;
    else break;
  }
  if (!owner || !releaseIso) return null;

  const release = new Date(releaseIso);
  const releaseYear = release.getUTCFullYear();
  // Tickets never open after the show, so an earlier month is next year.
  const year = owner.month < release.getUTCMonth() + 1 ? releaseYear + 1 : releaseYear;
  const dt = DateTime.fromObject({ year, month: owner.month, day: owner.day }, { zone: SGT });
  return dt.isValid ? dt.toFormat("yyyy-MM-dd") : null;
}

interface Marker {
  kind: "start" | "end";
  at: string;
  index: number;
  matchLength: number;
}

/** Read every labelled marker in document order. */
function readMarkers(text: string): Marker[] {
  const out: Marker[] = [];
  for (const m of text.matchAll(LABELLED)) {
    const month = MONTHS[m[3].slice(0, 3).toLowerCase()];
    if (!month) continue;
    const hour = to24h(Number(m[5]), m[7]);
    if (hour === null) continue;
    const at = onSaleInstantFromParts({
      year: Number(m[4]),
      month,
      day: Number(m[2]),
      hour,
      minute: Number(m[6] ?? 0),
    });
    if (!at) continue;
    out.push({
      kind: m[1].toLowerCase() === "start" ? "start" : "end",
      at,
      index: m.index ?? 0,
      matchLength: m[0].length,
    });
  }
  return out;
}

/**
 * The tier name for the marker at `index`, best-effort.
 *
 * 🚨 DELIBERATELY BEST-EFFORT, and the scope limit is the point. The FEATURE
 * needs the release INSTANT — `on_sale_at` drives the badge and the alert. The
 * label is decoration shown beside it, so a wrong label is cosmetic while a
 * wrong instant is a user missing a ticket sale.
 *
 * That matters because the label genuinely is hard to locate, in a way the
 * time is not. `onsaleSignature` splits on `Start:` / `End:`, and upstream
 * renders the heading BEFORE the times, so a fragment reads:
 *
 *   "End: 3 Jun 2026 : 10PM Live Nation Presale Register for a FREE..."
 *    ^ previous tier's close      ^ NEXT tier's heading, mid-fragment
 *
 * Three attempts at exactness each failed differently: text-before-the-marker
 * gave "" (the ` | ` separator sits there), previous-fragment-tail gave
 * "PM VISA Presale", and an unbounded name match reached back into page
 * chrome ("Language Korean ARMY Membership Presale"). Chasing the last few
 * percent kept trading one wrong label for another.
 *
 * So: take a capitalised phrase ending in a release word when one is clearly
 * there, and fall back to a neutral label otherwise. Never emit a slice of
 * running prose — a visibly generic label is better than a plausible-looking
 * wrong one.
 */
const TIER_NAME =
  /\b((?:[A-Z][A-Za-z0-9.&'’+-]*|VIP|V\.I\.P|OCBC|VISA|UOB)(?:[\s-](?:[A-Z][A-Za-z0-9.&'’+-]*|of|the)){0,3}?[\s-](?:Presale|Pre-sale|Sale|Ballot|Onsale|On-sale))\b/g;

/**
 * Page chrome that can precede a heading but is never part of a tier name.
 *
 * Two shapes, both seen live: the word STARTS the candidate ("Register for a
 * FREE membership...") or it is a metadata run the name got glued onto
 * ("Promoter Horizon Production KrisFlyer Priority Sale" — the promoter name
 * is not part of the tier). Stripping a leading run is safer than rejecting
 * the candidate, which would lose the real name with it.
 */
const NOT_A_TIER = /^(?:Language|Promoter|Helpline|Register|Fans?|Limited|Only|Check|Visit)\b/i;

/**
 * Longest real tier name upstream publishes is `BIGBANG V.I.P MEMBERSHIP
 * PRESALE` / `OCBC Cardmembers Priority Sale` — 3 words plus the release word.
 * Anything longer has picked up neighbouring text, so the LAST 4 words are
 * kept: the release word anchors the right-hand end, and the noise is always
 * on the left ("Promoter Horizon Production KrisFlyer Priority Sale").
 *
 * A word cap rather than another prefix pattern, deliberately. Two prefix
 * attempts each fixed one page and broke another, because the chrome varies
 * ("Language Korean ...", "Promoter Horizon Production ..."). A cap cannot
 * regress: it bounds the wrongness instead of trying to enumerate it.
 */
const MAX_LABEL_WORDS = 4;

function labelBefore(text: string, index: number): string {
  const window = text.slice(Math.max(0, index - 200), index);
  let best: string | null = null;
  for (const m of window.matchAll(TIER_NAME)) {
    const candidate = m[1].replace(/\s+/g, " ").trim();
    if (NOT_A_TIER.test(candidate)) continue;
    best = candidate;
  }
  if (!best) return "Ticket release";
  const words = best.split(/\s+/);
  return words.slice(-MAX_LABEL_WORDS).join(" ");
}

/**
 * Parse every labelled release tier out of an on-sale signature.
 *
 * Pairing rule: an `End:` belongs to the nearest PRECEDING `Start:`. Upstream
 * writes each tier as `Start:` then optionally `End:`, so document order is
 * the grouping — no heuristics needed, and a tier with no stated close simply
 * carries `endsAt: null`.
 *
 * Two tiers opening at the same instant stay two tiers. BTS's General Sale and
 * Klook Sale both open 5 Jun 12PM, and an earlier dedup-by-instant attempt
 * silently merged them.
 */
export function parseOnSaleTiers(signature: string): OnSaleTier[] {
  if (!signature) return [];
  const markers = readMarkers(signature);
  const headings = readShowHeadings(signature);
  const tiers: OnSaleTier[] = [];
  for (const m of markers) {
    if (m.kind === "start") {
      tiers.push({
        label: labelBefore(signature, m.index),
        startsAt: m.at,
        endsAt: null,
        showDate: showDateFor(headings, m.index, m.at),
      });
    } else if (tiers.length > 0 && tiers[tiers.length - 1].endsAt === null) {
      tiers[tiers.length - 1].endsAt = m.at;
    }
  }
  return tiers;
}

/**
 * A date-and-time mention with a little context on either side.
 *
 * Deliberately looser than `LABELLED`: this feeds the DeepSeek fallback, whose
 * whole reason for existing is prose that carries NO `Start:` label
 * ("general onsale happens on Monday, September 14 at 10am"). The year is
 * optional here for the same reason — prose often omits it.
 */
const MENTION = new RegExp(
  String.raw`[^|]{0,80}?\b(?:\d{1,2}\s+(?:${MONTH_ALT})|(?:${MONTH_ALT})\s+\d{1,2})(?:\s+\d{4})?` +
    // Prose puts filler between the date and the clock: "September 11 from
    // 12pm", "Monday, 27 March from 12PM". A pattern demanding adjacency
    // matched neither, so Bruno Mars and Anirudh produced an EMPTY fallback
    // input — the fallback would have been asked about nothing at all.
    String.raw`(?:\s*[:,]?\s*|\s+(?:from|at|onwards)\s+)\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)\b[^|]{0,30}`,
  "gi",
);

/**
 * Shrink the text handed to the fallback to the smallest string that can still
 * answer the question.
 *
 * 🚨 THIS SAVES TOKENS TWICE OVER, and the second effect is the larger one.
 * Prompt tokens are billed directly, but signature noise was also measured to
 * inflate REASONING tokens 4.5x — the same four BTS tiers cost
 * `reasoning: 4146` from a 1 217-character signature and `931` from a
 * 633-character one. At the output ceiling that difference was the whole
 * feature: reasoning consumed the budget and the answer truncated to nothing.
 *
 * Measured compression against the full page text:
 *   BTS 8 484 -> 451,  Weeknd 9 964 -> 338,  BIGBANG 8 572 -> 354,
 *   Bruno Mars 13 134 -> 172,  Jay Chou 8 745 -> 278,  Anirudh 6 998 -> 97.
 * That is 2-5% of the body.
 *
 * Deduplicated because upstream states some ladders twice (prose and labelled
 * form), and paying for the same sentence twice buys nothing.
 */
export function minimalOnSaleText(signature: string): string {
  if (!signature) return "";
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of signature.match(MENTION) ?? []) {
    const frag = raw.replace(/\s+/g, " ").trim();
    if (!frag || seen.has(frag)) continue;
    seen.add(frag);
    out.push(frag);
  }
  return out.join(" | ");
}
