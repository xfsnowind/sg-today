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
import { DateTime } from "luxon";
import { askDeepSeek, type DeepSeekCallSpec } from "../deepseek/deepseek-call.js";
import { sanitizeUntrusted, UNTRUSTED_NOTE } from "../deepseek/deepseek.js";
import {
  getCachedOnSale,
  putCachedOnSale,
  type CachedOnSale,
  type OnSaleTier,
  type PutCachedOnSaleInput,
} from "../deepseek/deepseek-onsale-cache.js";
import {
  recordCallDetail,
  recordOnSaleCacheHit,
  recordOnSaleCall,
} from "../deepseek/deepseek-stats.js";
import {
  minimalOnSaleText,
  onSaleInstantFromParts,
  parseOnSaleTiers,
  type OnSaleParts,
} from "./onsale-parse.js";
import { SGT } from "../dates/sgt-time.js";
import { recordStructureWarning } from "../health/structure-warnings.js";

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
 * `truncated` outcome in the digest with its tokens attributed.
 */
const ONSALE_MAX_TOKENS = 4000;

const SYSTEM_PROMPT =
  "You extract concert ticket-release schedules from Singapore venue listings. " +
  "Return JSON only, no markdown fences." +
  UNTRUSTED_NOTE;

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

/** The part of a page's release text that names dates, and whose page it is. */
interface OnSaleQuestion {
  source: string;
  title: string;
  text: string;
}

const ONSALE_SPEC: DeepSeekCallSpec<OnSaleQuestion, { tiers: OnSaleTier[]; confidence: number }> = {
  kind: "onsale",
  tag: "onsale",
  system: SYSTEM_PROMPT,
  prompt: ({ text, title }) => buildPrompt(text, title),
  maxTokens: ONSALE_MAX_TOKENS,
  thinking: "on",
  count: ({ source }) => recordOnSaleCall(source),
  parse: ({ parsed, usage, attempts, timedOut }) => {
    if (process.env.ONSALE_DEBUG) {
      console.log(
        "[onsale-debug]",
        JSON.stringify({ parsed, usage, attempts, timedOut }).slice(0, 1200),
      );
    }
    const obj = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    if (!obj || !Array.isArray(obj.tiers)) return null;

    const tiers: OnSaleTier[] = [];
    for (const t of obj.tiers) {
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
    return { tiers, confidence: typeof obj.confidence === "number" ? obj.confidence : 0 };
  },
  outcome: (answer, failure) => {
    if (failure === "truncated") return "truncated";
    if (!answer) return "failed";
    return answer.tiers.length > 0 ? "resolved" : "low-confidence";
  },
  // These rows say `timed_out: false` where the other kinds leave the field out.
  record: ({ source, title }) => ({ source, title, timed_out: false }),
};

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

/** A cache step failed: log it and put it in the digest, one line per step with a count. */
function reportCacheFailure(source: string, step: "read" | "write", err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  console.warn(`[onsale] deepseek_onsale_cache ${step} failed for ${source}, continuing:`, message);
  recordStructureWarning({
    source,
    selector: `on-sale answer cache ${step}`,
    detail:
      step === "read"
        ? "stored release times not read — a page that only DeepSeek can read gets none this run"
        : "release times not cached — a later run reads the page again, and may pay DeepSeek again",
    sample: message,
    kind: "database",
  });
}

/** Store an answer for the next run. This run has its release times either way. */
async function store(
  source: string,
  signature: string,
  answer: PutCachedOnSaleInput,
): Promise<void> {
  try {
    await putCachedOnSale(source, signature, answer);
  } catch (err) {
    reportCacheFailure(source, "write", err);
  }
}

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
 * A cache that fails costs no release time that the code can read (#708). It is
 * in the digest. While it cannot be read, DeepSeek is not asked: the answer may
 * be in it, and `planUpsert` keeps the release time that the row already has.
 */
export async function extractOnSale(
  source: string,
  signature: string,
  event: { title: string; sourceId?: string; url?: string },
): Promise<ExtractOnSaleResult> {
  if (!signature.trim()) return EMPTY;

  let cached: CachedOnSale | null = null;
  let isUnread = false;
  try {
    cached = await getCachedOnSale(source, signature);
  } catch (err) {
    isUnread = true;
    reportCacheFailure(source, "read", err);
  }
  if (cached) {
    // Only DeepSeek's answers saved a call. The cache also holds what the code
    // below reads for free, about nine rows in ten.
    if (parseOnSaleTiers(signature).length === 0 && minimalOnSaleText(signature)) {
      recordOnSaleCacheHit(source);
    }
    return { onSaleAt: cached.onSaleAt, tiers: cached.tiers, cached: true };
  }

  // 🚨 REGEX FIRST. This is where ~all real coverage comes from, at zero cost
  // and with no failure mode that can silently zero the feature out.
  const parsed_tiers = parseOnSaleTiers(signature);
  if (parsed_tiers.length > 0) {
    const onSaleAt = releaseInstant(parsed_tiers);
    await store(source, signature, {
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
    await store(source, signature, { onSaleAt: null, tiers: [], confidence: 100 });
    return EMPTY;
  }
  if (isUnread) return EMPTY;

  const question = { source, title: event.title, text: minimal };
  const { response: answer } = await askDeepSeek(ONSALE_SPEC, question).catch((err: unknown) => {
    // The call must be visible in the digest, not swallowed.
    recordCallDetail({
      source,
      kind: "onsale",
      title: event.title,
      outcome: "failed",
      attempts: 1,
      timed_out: false,
    });
    console.error(
      `[onsale] extraction failed for "${event.title}": ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    return { response: null };
  });

  // No usable answer. Billed (the tokens were spent) but NOT cached — a
  // cached failure is invisible for a year.
  if (!answer) return EMPTY;

  const { tiers, confidence } = answer;
  const onSaleAt = releaseInstant(tiers);

  // Cached even when `tiers` is empty and `onSaleAt` is null: a non-empty
  // signature means we DID read release wording, so "nothing upcoming in it"
  // is a real answer worth remembering (hard rule 2). Only an EMPTY signature
  // — handled at the top — is treated as a suspected read failure.
  await store(source, signature, { onSaleAt, tiers, confidence });

  return { onSaleAt, tiers, cached: false };
}
