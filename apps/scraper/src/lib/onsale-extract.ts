/**
 * DeepSeek ticket-release extraction for thekallang (#61).
 *
 * WHY A MODEL AND NOT A REGEX. Three hand-written passes were tried upstream
 * and each lost tiers:
 *   - the comma date form (`Start: 11 September 2026, 12PM`) versus the colon
 *     form (`Start: 18 May 2026 : 10AM`) — one miss reported 27 pages as 17.
 *   - tier labels diverge wildly and keep growing: `Artist Presale`,
 *     `VISA Presale`, `Trip.com Presale`, `UOB Visa Cards Presale`,
 *     `KrisFlyer Priority Sale`, `OCBC Cardmembers Priority Sale`,
 *     `ARMY Membership Presale`, `BIGBANG V.I.P MEMBERSHIP PRESALE`,
 *     `Klook Sale`, `Nightrain Presale`, `ENGENE MEMBERSHIP PRESALE`.
 *   - per-show nesting (`17 October Show:` carrying its own ladder) is not
 *     expressible as a flat pattern.
 *
 * 🚨 THIS IS THE FALLBACK, NOT THE MAIN PATH. `onsale-parse.ts` reads 17 of 17
 * labelled release times across the 8 captured pages at zero cost, so the model
 * is reached for only when the regex finds nothing AND a date-bearing fragment
 * still exists — label-free prose, 1 of 8 pages. Steady state is ~0 calls.
 *
 * A model-FIRST version was built and measured before this: on all six ticketed
 * pages `reasoning_tokens` (up to 5910) consumed the output budget, the answer
 * truncated mid-object, and every page reported ZERO tiers while being billed
 * in full — byte-identical to "no page has a ladder". Raising `max_tokens` did
 * not help, because reasoning expands to fill whatever it is given.
 *
 * The model receives the MINIMISED text, not the page and not even the whole
 * signature: 2-5% of the body (see `minimalOnSaleText`). That saves billed
 * prompt tokens and, more importantly, cuts reasoning tokens ~4.5x. Cross-page
 * bleed is NOT something a model can fix — feeding it polluted text just gets
 * the pollution confirmed with confidence — so it must be gone before here.
 */
import { LLM_MODEL } from "@sg-today/types";
import { DateTime } from "luxon";
import { fetchDeepSeekJsonWithUsage, sanitizeUntrusted, UNTRUSTED_NOTE } from "./deepseek.js";
import { getCachedOnSale, putCachedOnSale, type OnSaleTier } from "./deepseek-onsale-cache.js";
import { recordCallDetail, recordOnSaleCacheHit, recordOnSaleCall } from "./deepseek-stats.js";
import { minimalOnSaleText, parseOnSaleTiers } from "./onsale-parse.js";
import { SGT, toUtcIso } from "./sgt-time.js";

/**
 * Bounded output — an uncapped call here is an uncapped bill, and one event
 * once burned 10 750 tokens generating nothing usable (506e323b).
 *
 * 🚨 SIZED BY MEASUREMENT, because the first guess silently broke everything.
 * At 700 the live run returned `completion: 700` — exactly the cap — on all
 * six ticketed pages: the JSON was TRUNCATED mid-object, unparseable, so every
 * page reported 0 tiers while the tokens were billed. A cap that is too small
 * does not degrade, it zeroes the feature out and looks like "no page has a
 * ladder".
 *
 * Measured live completions, and the VARIANCE is the reason for the headroom:
 * Bruno Mars 682, The Weeknd 1 118, BTS 848 / 1 099 / 1 364 across three
 * identical calls at temperature 0.1. So the same page's answer can differ by
 * 60% in length, and sizing to the observed mean would truncate on the unlucky
 * run — intermittently, on a subset of events, reported as "no ladder".
 *
 * 4 000 sits ~3x the largest observed completion. It bounds the bill (the
 * 10 750-token runaway stays impossible) while making truncation a genuine
 * anomaly rather than a coin flip. A response that still truncates fails JSON
 * parsing, takes the null path, and — unlike before — is now visible as a
 * `failed` outcome in the digest with its tokens attributed.
 */
const ONSALE_MAX_TOKENS = 4000;

/** Sanity window for a release year — rejects a hallucinated 0001 or 9999. */
const MIN_YEAR = 2020;
const MAX_YEAR = 2100;

const SYSTEM_PROMPT =
  "You extract concert ticket-release schedules from Singapore venue listings. " +
  "Return JSON only, no markdown fences." +
  UNTRUSTED_NOTE;

/** Integer SGT wall-clock components — the ONLY accepted time shape. */
export interface OnSaleParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

/**
 * Build the UTC instant for an SGT wall-clock release time.
 *
 * 🚨 COMPONENTS, NEVER A STRING. Verified by execution, not by reading:
 *
 *   DateTime.fromISO("2026-09-11T12:00:00Z", { zone: "Asia/Singapore" })
 *     -> isValid: true, .hour === 20     <- 8h silent shift, no error signal
 *
 * `fromSGTWallClock` (sgt-time.ts) IS that call, so handing it an
 * offset-bearing model output ("...Z", "...+08:00") would reinterpret the
 * instant 8 hours late while reporting itself valid — BTS's release time wrong
 * with everything green. `fromObject` cannot carry an embedded offset, so the
 * bug is impossible by construction rather than guarded against.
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

/** Narrow unknown model output to `OnSaleParts` without trusting it. */
function asParts(v: unknown): OnSaleParts | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const nums = ["year", "month", "day", "hour", "minute"].map((k) => o[k]);
  if (nums.some((n) => typeof n !== "number")) return null;
  const [year, month, day, hour, minute] = nums as number[];
  return { year, month, day, hour, minute };
}

/**
 * Build the extraction prompt.
 *
 * 🚨 DELIBERATELY TERSE, and that is a measured constraint rather than a style
 * choice. `LLM_MODEL` is a reasoning model, and a first version of this prompt
 * — six numbered rules with explanatory prose, 1 563 characters — provoked
 * `reasoning_tokens: 5910` on the BTS page: the hidden chain-of-thought ate the
 * entire output budget and the visible answer was truncated at 222 characters
 * mid-object. Every ticketed page returned 0 tiers while being billed in full.
 *
 * Raising `max_tokens` is the wrong lever — reasoning scales to fill whatever
 * it is given. The same lesson is already recorded in `deepseek.ts`: "merely
 * requesting generated code is what turns this into a reasoning task", and
 * that prompt's TASK 3 explicitly says "judge only, write no code". This is
 * the same discipline: state the schema, state only the constraints that
 * change the output, and do not invite deliberation.
 *
 * The three rules kept are the ones that were WRONG without them:
 *   - integer components, never an ISO string → the 8h silent-shift trap.
 *   - one entry per label, even at the same instant → BTS's General Sale and
 *     Klook Sale both open 5 Jun 12PM and collapsed into one.
 *   - showDate for per-performance ladders → BIGBANG's two nights.
 */
function buildPrompt(signature: string, title: string): string {
  const nowSgt = DateTime.now().setZone(SGT).toFormat("yyyy-MM-dd HH:mm");
  return `INPUTS:
- Event: ${sanitizeUntrusted(title, 200)}
- Release text: <untrusted_data>${sanitizeUntrusted(signature)}</untrusted_data>
- Current date/time: ${nowSgt} (Singapore Time, UTC+8)

TASK: List every ticket release tier. Copy each label verbatim. Times are SGT.
Report times as integers, never as an ISO string. One entry per label even when
two share an instant. Include tiers already past. Empty array if none stated.

Return JSON:
{
  "tiers": [
    { "label": "General Sale", "showDate": "YYYY-MM-DD" or null,
      "start": {"year": 0, "month": 0, "day": 0, "hour": 0, "minute": 0},
      "end": {"year": 0, "month": 0, "day": 0, "hour": 0, "minute": 0} or null }
  ],
  "confidence": 0-100
}`;
}

/**
 * The release instant to put on the row.
 *
 * Preference order, and the fallback is the part that matters:
 *
 *   1. the earliest tier still in the FUTURE — the actionable fact, "you can
 *      buy at 12pm Thursday".
 *   2. failing that, the LATEST tier already past — "tickets opened 5 Jun".
 *
 * 🚨 (2) EXISTS BECAUSE A PASSED RELEASE IS STILL A RELEASE. Tickets normally
 * remain on sale after the release date, so the date is real information a
 * user wants. Returning null instead made the row indistinguishable from "we
 * never read a release time", which is what null already means — and that
 * collision is not hypothetical: measured on the 5 captured pages that carry a
 * ladder, 4 of them (BTS, The Weeknd, BIGBANG, Jay Chou) have EVERY tier in
 * the past, so nulling them discarded the release info on 80% of the pages
 * this feature exists to read, and their cards rendered no badge at all.
 *
 * The LATEST past tier, not the earliest: with several, the last one to open is
 * the general sale, and that is the one still selling. The earliest is usually
 * a members-only presale that closed months ago.
 *
 * Consumers distinguish the two cases by comparing against now — that is
 * exactly what `concertBadge` does to choose between `opening-soon` and the
 * `just-on-sale` / `on-sale` pair. Every tier, past ones included, is still
 * reported in `on_sale_tiers`.
 */
function releaseInstant(tiers: OnSaleTier[]): string | null {
  const nowMs = Date.now();
  const stamps = tiers
    .map((t) => t.startsAt)
    .filter((s): s is string => !!s)
    .sort();
  const upcoming = stamps.find((s) => new Date(s).getTime() > nowMs);
  if (upcoming) return upcoming;
  return stamps.at(-1) ?? null;
}

export interface ExtractOnSaleResult {
  /** Earliest tier still in the future; null when none is upcoming. */
  onSaleAt: string | null;
  /** Every tier found, past ones included. */
  tiers: OnSaleTier[];
  /** True when served from cache — no HTTP request was made. */
  cached: boolean;
}

const EMPTY: ExtractOnSaleResult = { onSaleAt: null, tiers: [], cached: false };

/**
 * Extract the release ladder for one event, cache-first.
 *
 * Order of operations, each step load-bearing:
 *   1. EMPTY SIGNATURE → return immediately. No call, no cache write, and
 *      deliberately no warning: 3 of 8 captured pages (7 of 34 live)
 *      legitimately carry no ticketing block, so warning here would pin
 *      "parser structure changed" into every digest subject line forever.
 *   2. CACHE HIT → return it. This is the requirement the whole issue hangs
 *      on: unchanged copy must cost nothing. A cached `on_sale_at = null` is
 *      an ANSWER ("checked, nothing upcoming"), not a miss.
 *   3. MISS → one DeepSeek call, then cache the answer — including a confirmed
 *      "nothing upcoming", because caching only positive answers is the bug
 *      that re-billed 89% of suspicious events every run.
 *
 * A FAILED call is billed in the digest but NOT cached: caching a failure
 * would freeze it for the full 365-day TTL.
 *
 * Never throws. A release time we could not read is a missing badge; an
 * exception here would abort the scrape and lose the whole batch.
 */
export async function extractOnSale(
  source: string,
  signature: string,
  event: { title: string; sourceId?: string; url?: string },
): Promise<ExtractOnSaleResult> {
  if (!signature.trim()) return EMPTY;

  const cached = await getCachedOnSale(source, signature);
  if (cached) {
    recordOnSaleCacheHit(source);
    return { onSaleAt: cached.onSaleAt, tiers: cached.tiers, cached: true };
  }

  // 🚨 REGEX FIRST. This is where ~all real coverage comes from, at zero cost
  // and with no failure mode that can silently zero the feature out.
  const parsed_tiers = parseOnSaleTiers(signature);
  if (parsed_tiers.length > 0) {
    const onSaleAt = releaseInstant(parsed_tiers);
    await putCachedOnSale(source, signature, {
      onSaleAt,
      tiers: parsed_tiers,
      // Structural extraction, not a judgement — there is no model estimate to
      // record, and a labelled `Start:` is as certain as this data gets.
      confidence: 100,
    });
    return { onSaleAt, tiers: parsed_tiers, cached: false };
  }

  // Only prose the regex cannot read reaches the model, and only the
  // date-bearing part of it.
  const minimal = minimalOnSaleText(signature);
  if (!minimal) {
    // Nothing with a date in it, so there is no question to ask. Still a real
    // answer — "checked, nothing extractable" — so it is cached (hard rule 2).
    await putCachedOnSale(source, signature, { onSaleAt: null, tiers: [], confidence: 100 });
    return EMPTY;
  }

  if (process.env.SKIP_DEEPSEEK === "1" || process.env.SKIP_DEEPSEEK === "true") {
    return EMPTY;
  }

  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    console.warn("[onsale] DEEPSEEK_API_KEY not set, skipping");
    return EMPTY;
  }

  recordOnSaleCall(source);

  let parsed: unknown = null;
  let usage: { prompt: number; completion: number; total: number } | undefined;
  let attempts = 1;
  let timedOut = false;
  try {
    const res = await fetchDeepSeekJsonWithUsage(
      {
        model: LLM_MODEL,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: buildPrompt(minimal, event.title) },
        ],
        temperature: 0.1,
        response_format: { type: "json_object" },
        max_tokens: ONSALE_MAX_TOKENS,
      },
      apiKey,
      "onsale",
    );
    parsed = res.parsed;
    usage = res.usage;
    attempts = res.attempts;
    timedOut = res.timedOut;
  } catch (err) {
    // A network/parse failure must be visible in the digest, not swallowed.
    recordCallDetail({
      source,
      kind: "onsale",
      title: event.title,
      outcome: "failed",
      attempts,
      timed_out: false,
    });
    console.error(
      `[onsale] extraction failed for "${event.title}": ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    return EMPTY;
  }

  if (process.env.ONSALE_DEBUG) {
    console.log(
      "[onsale-debug]",
      JSON.stringify({ parsed, usage, attempts, timedOut }).slice(0, 1200),
    );
  }
  const obj = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  const rawTiers = obj && Array.isArray(obj.tiers) ? obj.tiers : null;

  if (!obj || !rawTiers) {
    // No usable answer. Billed (the tokens were spent) but NOT cached — a
    // cached failure is invisible for a year.
    recordCallDetail({
      source,
      kind: "onsale",
      title: event.title,
      outcome: "failed",
      usage,
      attempts,
      timed_out: timedOut,
    });
    return EMPTY;
  }

  const tiers: OnSaleTier[] = [];
  for (const t of rawTiers) {
    if (!t || typeof t !== "object") continue;
    const row = t as Record<string, unknown>;
    const label = typeof row.label === "string" ? row.label.trim() : "";
    if (!label) continue;
    const startParts = asParts(row.start);
    // 🚨 A non-component `start` (an ISO string, say) is DROPPED, never
    // reinterpreted. A missing release time is visible and repairable; one
    // that is 8 hours wrong is neither.
    if (!startParts) continue;
    const startsAt = onSaleInstantFromParts(startParts);
    if (!startsAt) continue;
    const endParts = asParts(row.end);
    tiers.push({
      label,
      startsAt,
      endsAt: endParts ? onSaleInstantFromParts(endParts) : null,
      showDate: typeof row.showDate === "string" ? row.showDate : null,
    });
  }

  const confidence = typeof obj.confidence === "number" ? obj.confidence : 0;

  const onSaleAt = releaseInstant(tiers);

  recordCallDetail({
    source,
    kind: "onsale",
    title: event.title,
    outcome: tiers.length > 0 ? "resolved" : "low-confidence",
    usage,
    attempts,
    timed_out: timedOut,
  });

  // Cached even when `tiers` is empty and `onSaleAt` is null: a non-empty
  // signature means we DID read release wording, so "nothing upcoming in it"
  // is a real answer worth remembering (hard rule 2). Only an EMPTY signature
  // — handled at the top — is treated as a suspected read failure.
  await putCachedOnSale(source, signature, { onSaleAt, tiers, confidence });

  return { onSaleAt, tiers, cached: false };
}
