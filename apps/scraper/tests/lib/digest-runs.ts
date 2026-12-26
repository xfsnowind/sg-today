import type { ScrapeDigest } from "../../src/lib/digest/report.js";
import type { DeepSeekStats } from "../../src/lib/deepseek/deepseek-stats.js";
import { EVENTBRITE_SWEEP_BUDGET_SELECTOR } from "../../src/lib/health/structure-warnings.js";
import type { DigestRun } from "./render-digest.js";

/**
 * The runs whose email `email-golden.test.ts` pins. Together they reach every
 * branch of the digest, so a change in any line of the email changes a golden.
 * Every event, url and error in them is invented.
 */

type Health = NonNullable<ScrapeDigest["health"]>;
type FetchFailures = NonNullable<Health["fetchFailures"]>;
type StructureWarnings = NonNullable<Health["structureWarnings"]>;

// ── How long a signal has run ─────────────────────────────────────────────

const running = (days: number, atLeast = false) => ({ days, atLeast, isNew: false });
const fresh = { days: 1, atLeast: false, isNew: true };
/** Reported by an earlier run of the same day. */
const againToday = running(1);
const recurrence = { earlierDays: 17, lastDay: "2026-12-13", windowDays: 30 };

/** What every daily run reports when nothing is wrong: activesg is a deliberate stub. */
const QUIET: Partial<Health> = {
  expectedEmptySources: ["activesg"],
  warningHistory: { firstRun: false, cleared: [] },
  eventbriteCleanup: { deleted: 4, checked: 132, cancelled: 1, failures: [] },
};

// ── DeepSeek ──────────────────────────────────────────────────────────────

/** A run that asked DeepSeek nothing. */
const NO_CALLS: DeepSeekStats = {
  date_calls_by_source: {},
  occurrence_calls_by_source: {},
  learn_calls_by_source: {},
  date_cache_hits_by_source: {},
  category_batches: 0,
  category_events: 0,
  category_cache_hits_by_source: {},
  category_cache_title_hits_by_source: {},
  price_calls_by_source: {},
  onsale_calls_by_source: {},
  onsale_cache_hits_by_source: {},
  total_api_calls: 0,
};

/** Every kind of call and every way one can end. */
const EVERY_CALL: DeepSeekStats = {
  ...NO_CALLS,
  date_calls_by_source: { gbtb: 1, sistic: 3 },
  occurrence_calls_by_source: { gbtb: 1 },
  learn_calls_by_source: { sistic: 2 },
  price_calls_by_source: { nparks: 1, meetup: 2 },
  onsale_calls_by_source: { sportshub: 1 },
  date_cache_hits_by_source: { gbtb: 2, sistic: 11 },
  category_cache_hits_by_source: { meetup: 11, luma: 40 },
  onsale_cache_hits_by_source: { sportshub: 6, sistic: 2 },
  // luma's hits all came from its own rows, so it has no entry here.
  category_cache_title_hits_by_source: { gbtb: 1, meetup: 4 },
  category_batches: 2,
  category_events: 4,
  total_api_calls: 13,
  total_http_requests: 19,
  timed_out_calls: 2,
  timed_out_http_requests: 5,
  total_tokens: { prompt: 9_800, completion: 27_116, total: 36_916, reasoning: 20_044 },
  token_usage_by_source: {
    gbtb: {
      date: { calls: 1, prompt: 500, completion: 112, total: 612 },
      occurrence: { calls: 1, prompt: 1_000, completion: 204, total: 1_204 },
    },
    "category-batch": { category: { calls: 2, prompt: 6_300, completion: 26_000, total: 32_300 } },
    sistic: { date: { calls: 12, prompt: 2_000, completion: 800, total: 2_800 } },
  },
  calls: [
    {
      source: "gbtb",
      kind: "date",
      title: "Orchid Lantern Walk",
      outcome: "resolved",
      usage: { prompt: 500, completion: 112, total: 612 },
      attempts: 1,
    },
    {
      source: "sistic",
      kind: "date",
      title: "The Extremely Long Winded Tale of a Very Small Theatre by the River",
      outcome: "low-confidence",
      usage: { prompt: 900, completion: 300, total: 1_200 },
      attempts: 3,
    },
    {
      source: "sistic",
      kind: "date",
      title: "Two Ceilings",
      outcome: "truncated",
      usage: { prompt: 1_100, completion: 500, total: 1_600 },
      attempts: 2,
      escalated: true,
    },
    // Every attempt timed out: billed, and nothing came back.
    {
      source: "sistic",
      kind: "date",
      title: "Silent Night",
      outcome: "failed",
      attempts: 3,
      timed_out: true,
    },
    { source: "sistic", kind: "learn", title: "Silent Night", outcome: "resolved" },
    { source: "gbtb", kind: "occurrence", title: "Weekend Tram", outcome: "resolved" },
    { source: "sportshub", kind: "onsale", title: "Mars Live", outcome: "resolved" },
    // Billed, says resolved, and no section below names it.
    { source: "nparks", kind: "price", title: "Mangrove Kayak", outcome: "resolved" },
    {
      source: "a-source-name-past-the-cap",
      kind: "price",
      title: "Quiz",
      outcome: "resolved",
      attempts: 2,
      escalated: true,
    },
    {
      source: "category-batch",
      kind: "category",
      title: "3 events",
      outcome: "resolved",
      usage: { prompt: 4_000, completion: 20_000, total: 24_000 },
      anchor_lane: true,
      retried_without_anchor: true,
      batch_titles: ["Board Games", "Ramen Night", "Night Run"],
      batch_sources: ["meetup", "a-source-name-past-the-cap", ""],
      batch_source_ids: ["mt-1", undefined, "ev-3"],
    },
    {
      source: "category-batch",
      kind: "category",
      title: "1 event",
      outcome: "failed",
      usage: { prompt: 2_300, completion: 6_000, total: 8_300 },
      batch_titles: ["Open Studio"],
    },
  ],
  learn_outcomes: [
    { source: "sistic", title: "Silent Night", saved: true, pattern_name: "sistic_day_month" },
    { source: "sistic", title: "Two Ceilings", saved: true },
    { source: "gbtb", title: "Weekend Tram", saved: false, reason: "unsafe-body" },
    { source: "gbtb", title: "Fern Talk", saved: false },
  ],
};

/** The smallest DeepSeek section: one of each, so every plural is a singular. */
const ONE_CALL: DeepSeekStats = {
  ...NO_CALLS,
  price_calls_by_source: { nparks: 1 },
  category_batches: 1,
  category_events: 1,
  total_api_calls: 2,
  total_http_requests: 4,
  timed_out_calls: 1,
  timed_out_http_requests: 1,
  // The provider sent no usage for this one, and the total says 0.
  total_tokens: { prompt: 0, completion: 0, total: 0 },
  token_usage_by_source: { nparks: { price: { calls: 1, prompt: 0, completion: 0, total: 0 } } },
  calls: [
    {
      source: "nparks",
      kind: "price",
      title: "Seed Swap",
      outcome: "low-confidence",
      attempts: 2,
      escalated: true,
    },
  ],
};

/**
 * A `tmp/deepseek-stats.json` an older version wrote: it has the counters its
 * version knew and nothing else, so fields the type calls required are missing.
 */
const OLD_SNAPSHOT = {
  price_calls_by_source: {},
  category_batches: 0,
  category_events: 0,
  category_cache_hits_by_source: { luma: 2 },
  total_api_calls: 1,
  total_http_requests: 5,
  timed_out_calls: 1,
  total_tokens: { prompt: 40, completion: 2, total: 42 },
} as unknown as DeepSeekStats;

// ── Health ────────────────────────────────────────────────────────────────

const urls = (path: string, n: number, from = 1) =>
  Array.from({ length: n }, (_, i) => `https://example.org/${path}/${from + i}`);

/** Every way a fetch can fail, each with another history. */
const FETCH_FAILURES: FetchFailures = [
  // refused: more urls than the details list, two of them new
  {
    source: "eventbrite",
    status: 403,
    count: 9,
    urls: urls("refused", 5),
    urlCount: 8,
    history: {
      ...running(2),
      newUrls: ["https://example.org/refused/7", "https://example.org/refused/8"],
      newUrlCount: 2,
      goneUrlCount: 1,
    },
  },
  {
    source: "onepa",
    status: 429,
    url: "https://example.org/token",
    history: { ...fresh, recurrence },
  },
  // the same source fails in two ways
  { source: "onepa", status: 502, count: 1, history: { ...running(3), recurrence } },
  {
    source: "sentosa",
    status: 503,
    count: 2,
    urls: urls("sentosa", 1),
    history: running(90, true),
  },
  { source: "mandai", error: "TimeoutError: no answer in 15 s", count: 3, urls: urls("m", 2) },
  { source: "nlb" },
  // most pages of a sweep answered 404
  {
    source: "natgallery",
    status: 404,
    count: 12,
    urls: urls("moved", 5),
    urlCount: 11,
    moved: { checked: 14 },
    history: { ...running(4), newUrlCount: 0, goneUrlCount: 0 },
  },
  { source: "gbtb", status: 404, count: 6, moved: { checked: 9 } },
  { source: "visitsg", status: 404, moved: { checked: 8 }, history: fresh },
  // too few to be a block
  {
    source: "sistic",
    error: "ECONNRESET",
    count: 2,
    urls: urls("scattered", 2),
    urlCount: 2,
    scattered: { checked: 120 },
    history: againToday,
  },
  { source: "meetup", status: 500, count: 4, scattered: { checked: 200 } },
  { source: "gbtb", scattered: { checked: 60 } },
  // dead links
  {
    source: "esplanade",
    status: 404,
    count: 3,
    urls: urls("gone", 3),
    urlCount: 3,
    history: {
      ...running(6),
      newUrls: ["https://example.org/gone/3"],
      newUrlCount: 1,
      goneUrlCount: 0,
    },
  },
  { source: "sportshub", status: 404, urls: urls("one", 1), history: running(2) },
  { source: "luma", status: 404, count: 2, history: fresh },
  { source: "thekallang", status: 404 },
];

const UPSTREAM = "upstream" as const;

/** Every kind of structure warning. */
const STRUCTURE_WARNINGS: StructureWarnings = [
  {
    source: "sportshub",
    selector: "calendar row date text",
    detail: "no date parsed from the calendar row",
    sample: "10 April\n   2027, 8pm",
    count: 13,
    history: running(6),
  },
  // Markup is no reason to quote in a one-line summary, and blanks say nothing.
  {
    source: "gbtb",
    selector: ".detail-panel",
    detail: "no detail panel",
    sample: '<p class="detail-label">Opening hours</p>',
    url: "https://example.org/gbtb/1",
    history: fresh,
  },
  { source: "gbtb", selector: ".price", detail: "no price row", sample: "   " },
  {
    source: "sentosa",
    selector: "date line",
    detail: "date line changed",
    sample: `From ${"the first weekend after the school holidays, ".repeat(3)}`,
  },
  {
    source: "dedup-read",
    selector: "events select (status)",
    detail: "could not read the stored rows",
    sample: "canceling statement due to statement timeout",
    count: 2,
    kind: "database",
    history: running(2),
  },
  { source: "sentosa", selector: "upsert", detail: "write failed", kind: "database" },
  {
    source: "sistic",
    selector: "listing page",
    detail: "page 3 of the listing",
    url: "https://example.org/listing?page=3",
    kind: "listing-404",
  },
  { source: "meetup", selector: "listing page", detail: "the listing", kind: "listing-404" },
  {
    source: "sportshub",
    selector: "rows without dates",
    detail: "2 stored rows the listing still names have no date",
    sample: "Harbour Regatta; Night Cycle",
    kind: "unwritten",
    history: running(11),
  },
  {
    source: "visitsg",
    selector: "cards",
    detail: "1 card has no readable date",
    kind: "unwritten",
  },
  ...["Skylark (Rivertown Arena)", "Low Tide (Various Venues, Atlantis)"].map((sample, i) => ({
    source: "sistic",
    selector: "shows outside Singapore",
    detail: `abroad-${i + 1} is outside Singapore, so it is not on the site`,
    subject: `abroad-${i + 1}`,
    sample,
    kind: "overseas" as const,
    history: i === 0 ? running(14) : fresh,
  })),
  {
    source: "onepa",
    selector: "skipped",
    detail: "the abandoned-row check was skipped (partial read)",
    skippedCheck: "abandoned rows",
  },
  {
    source: "esplanade",
    selector: "detail-page cap",
    detail: "detail-page cap reached (1200)",
    truncation: "budget",
    history: { ...fresh, recurrence },
  },
  ...["popular", "tech", "arts"].map((page, i) => ({
    source: "luma",
    selector: `${page} __NEXT_DATA__`,
    detail: `${page} page holds only its first 25 events`,
    url: `https://example.org/luma/${page}`,
    truncation: UPSTREAM,
    history: i === 2 ? fresh : running(7 + i, true),
  })),
  { source: "meetup", selector: "results", detail: "50 results at most", truncation: UPSTREAM },
];

const ruleFailure = (source: string, patternName: string, count: number, history?: object) => ({
  kind: "date" as const,
  source,
  patternName,
  error: `boom in ${patternName}`,
  count,
  ...(history && { history: history as typeof fresh }),
});

/** Learned rules that threw: one, more than the details list, and a price rule. */
const RULE_FAILURES: NonNullable<Health["ruleFailures"]> = [
  ruleFailure("sistic", "sistic_range", 1, running(3)),
  ...["a", "b", "c", "d", "e", "f", "g"].map((name, i) =>
    ruleFailure(
      "nparks",
      `nparks_${name}`,
      i + 1,
      i === 0 ? running(5) : i === 1 ? fresh : undefined,
    ),
  ),
  ruleFailure("gbtb", "gbtb_new", 2, fresh),
  ruleFailure("gbtb", "gbtb_back", 1),
  { kind: "price", source: "meetup", patternName: "per_person", error: "x is undefined", count: 4 },
];

const RULE_READ_FAILURES: NonNullable<Health["ruleReadFailures"]> = [
  { kind: "date", source: "sistic", error: "statement timeout", count: 2, history: running(2) },
  { kind: "price", source: "meetup", error: "fetch failed", count: 1 },
  { kind: "category", source: "all sources", error: "fetch failed", count: 3, history: fresh },
];

const CLEANUP_FAILURES: NonNullable<Health["eventbriteCleanup"]>["failures"] = [
  { step: "purge", error: "permission denied", count: 1, history: running(2) },
  { step: "sweep-read", error: "fetch failed", count: 1 },
  { step: "cancel", error: "fetch failed", count: 3 },
  { step: "cancel", error: "statement timeout", count: 1 },
];

/** Every signal there is, in one run. */
const EVERY_SIGNAL: Partial<Health> = {
  failedSources: ["heritage", "reddit"],
  // The streak: past the threshold, on it, below it, one day, none stored.
  // The reason: refused, moved, its listing is missing, or missing and unreadable, none.
  zeroFoundSources: [
    "esplanade",
    "gbtb",
    "natgallery",
    "onepa",
    "sistic",
    "mandai",
    "luma",
    "nlb",
    "meetup",
  ],
  zeroStreaks: { esplanade: 56, gbtb: 3, natgallery: 2, onepa: 5, sistic: 1, mandai: 4, luma: 1 },
  occurrenceFallbackHits: 7,
  expectedEmptySources: ["activesg", "heritage-fest"],
  fetchFailures: FETCH_FAILURES,
  structureWarnings: [
    ...STRUCTURE_WARNINGS,
    { source: "sistic", selector: "second listing", detail: "no cards in the second listing" },
  ],
  warningHistory: {
    firstRun: false,
    cleared: ["esplanade: HTTP 404", "nlb: no price row"],
  },
  ruleFailures: RULE_FAILURES,
  ruleReadFailures: RULE_READ_FAILURES,
  eventbriteCleanup: { deleted: 1, checked: 500, cancelled: 0, failures: CLEANUP_FAILURES },
};

const only = (keep: (w: StructureWarnings[number]) => boolean) => STRUCTURE_WARNINGS.filter(keep);
const SWEEP_CAP: StructureWarnings[number] = {
  source: "eventbrite",
  selector: EVENTBRITE_SWEEP_BUDGET_SELECTOR,
  detail: "404 sweep checked 500 of 731 active rows",
  truncation: "budget",
};

/** What the headline can name, most urgent first. */
const HEADLINE_CAUSES: Array<[cause: string, signals: Partial<Health>]> = [
  ["a source failed", { failedSources: ["heritage"] }],
  ["a source is dry", { zeroFoundSources: ["esplanade", "gbtb"], zeroStreaks: { esplanade: 9 } }],
  [
    "fetches need action",
    { fetchFailures: FETCH_FAILURES.filter((f) => f.status !== 404 || f.moved) },
  ],
  ["a listing page is missing", { structureWarnings: only((w) => w.kind === "listing-404") }],
  [
    "a parser broke",
    { structureWarnings: only((w) => !w.kind && !w.truncation && !w.skippedCheck) },
  ],
  ["a database step failed", { structureWarnings: only((w) => w.kind === "database") }],
  ["our fetch budget cut a listing", { structureWarnings: only((w) => w.truncation === "budget") }],
  ["rules of two kinds unread", { ruleReadFailures: RULE_READ_FAILURES }],
  ["rules of one kind unread", { ruleReadFailures: RULE_READ_FAILURES.slice(0, 1) }],
  ["day counts unread", { zeroStreaksReadFailure: { error: "statement timeout" } }],
  [
    "the Eventbrite cleanup failed",
    {
      eventbriteCleanup: { deleted: null, checked: null, cancelled: 0, failures: CLEANUP_FAILURES },
    },
  ],
  ["rules of two kinds threw", { ruleFailures: RULE_FAILURES }],
  ["rules of one kind threw", { ruleFailures: RULE_FAILURES.slice(0, 2) }],
  ["a source has no events", { zeroFoundSources: ["gbtb", "nlb"], zeroStreaks: { gbtb: 2 } }],
  ["the 404 sweep hit its cap", { structureWarnings: [SWEEP_CAP] }],
  ["a few fetches failed", { fetchFailures: FETCH_FAILURES.filter((f) => f.scattered) }],
  ["the source caps its listing", { structureWarnings: only((w) => w.truncation === UPSTREAM) }],
  ["dead links", { fetchFailures: FETCH_FAILURES.filter((f) => f.status === 404 && !f.moved) }],
  ["one dead link", { fetchFailures: [{ source: "thekallang", status: 404 }] }],
  [
    "nothing with a headline",
    {
      occurrenceFallbackHits: 1,
      structureWarnings: only(
        (w) => !!w.skippedCheck || w.kind === "unwritten" || w.kind === "overseas",
      ),
    },
  ],
];

/** Each cause on its own, then with every cause that ranks below it. */
export const HEADLINE_RUNS: Array<[run: string, health: Partial<Health>]> = HEADLINE_CAUSES.flatMap(
  ([cause, signals], rank) => [
    [`${cause}, and nothing else`, signals],
    [`${cause}, and all that ranks below`, allOf(HEADLINE_CAUSES.slice(rank))],
  ],
);

function allOf(causes: typeof HEADLINE_CAUSES): Partial<Health> {
  const all: Partial<Health> = {};
  for (const [, { fetchFailures = [], structureWarnings = [], ...rest }] of causes) {
    Object.assign(all, { ...rest, ...all });
    all.fetchFailures = [...(all.fetchFailures ?? []), ...fetchFailures];
    all.structureWarnings = [...(all.structureWarnings ?? []), ...structureWarnings];
  }
  return all;
}

// ── Whole runs ────────────────────────────────────────────────────────────

const HEALTHY_WITH_CALLS: DigestRun["digest"] = {
  totalProcessed: 1_482,
  date: {
    autoResolved: [
      {
        title: "Orchid Lantern Walk",
        source: "gbtb",
        time: "2027-01-08T19:30:00+08:00",
        ruleSaved: true,
      },
      // From the cache, so in UTC: midnight in Singapore.
      {
        title: "Silent Night",
        source: "sistic",
        time: "2027-02-20T16:00:00+00:00",
        ruleSaved: false,
      },
      { title: "Tide Pool Tour", source: "nparks", time: "next full moon", ruleSaved: false },
    ],
    needsReview: [
      {
        title: "Fern Talk",
        source: "gbtb",
        rawText:
          "every other Sunday until the ferns are gone, or until the hall closes for the year",
        confidence: 55,
      },
      { title: "Open Hour", source: "onepa", rawText: "tbc", confidence: 0 },
    ],
    rulesSaved: 1,
    activeRuleCount: 41,
    activeSourceCount: 9,
  },
  category: {
    fixed: [
      {
        title: "Board Games",
        source: "meetup",
        oldCategory: ["others"],
        newCategory: ["community", "family"],
      },
      { title: "Ramen Night", source: "luma", oldCategory: [], newCategory: ["food"] },
    ],
    rulesSaved: 2,
  },
  price: {
    fixed: [
      {
        title: "Night Run",
        source: "meetup",
        oldPrice: { min: null, max: null, isFree: true },
        newPrice: { min: 12, max: 12, currency: "SGD" },
      },
      {
        title: "Pottery",
        source: "onepa",
        oldPrice: { min: null, max: 40, isFree: false },
        newPrice: { min: 35.5, max: 40, currency: "SGD" },
      },
      {
        title: "Gala",
        source: "sistic",
        oldPrice: { min: 80, max: null, isFree: false },
        newPrice: { min: 80, max: 380, currency: "USD" },
      },
    ],
    rulesSaved: 0,
  },
  deepseek: EVERY_CALL,
};

/** Text a listing can hold that the email's own markup and layout also use. */
const HOSTILE = [
  `<b style="color:#cf222e">42</b> & "Friends" <img src=x onerror=alert(1)>`,
  `He said "no" (twice) → resolved [music] -> [arts] 1,204 tok`,
  "🎷🇸🇬 Jazz 爵士 \ud83c and \udf77 half an emoji",
  "Tab\there, TOTAL 12, in 5 / out 6, 3 calls 9, cache hits (saved): 7",
];

/** A line break in a value, and after it a line that looks like the digest's own. */
const BROKEN = [
  "Two\nlines",
  "Blank\n\n  indented (gbtb)",
  "Bullet\n- item",
  "Heading\nRule learning: 1 of 1 saved",
  "Rules\n──── Date ────\n──── Category ────\n──── DeepSeek ────\n──── Price ────\n──── More ────",
  "Banner\n====\nSG Today Scraper Report\n⛔ stop\n✅ go\nDetails (the evidence\n⚠️ mind\nNeeds review: 0",
];
const NAMES = [...HOSTILE, ...BROKEN];

const HOSTILE_NAMES: DigestRun["digest"] = {
  totalProcessed: 3,
  date: {
    autoResolved: NAMES.map((title) => ({
      title,
      source: "gbtb",
      time: "2027-01-08T00:00:00+08:00",
      ruleSaved: false,
    })),
    needsReview: NAMES.map((rawText) => ({
      title: "Raw",
      source: "s&<p>",
      rawText,
      confidence: 1,
    })),
    rulesSaved: 0,
    activeRuleReadError: "<!DOCTYPE html>\n\n<title>502</title>",
  },
  category: {
    fixed: NAMES.map((title) => ({
      title,
      source: "luma",
      oldCategory: ["<i>"],
      newCategory: ["arts"],
    })),
    rulesSaved: 0,
  },
  price: {
    fixed: NAMES.map((title) => ({
      title,
      source: "luma",
      oldPrice: { min: 1, max: 2, isFree: false },
      newPrice: { min: 1, max: 3, currency: "<$>" },
    })),
    rulesSaved: 0,
  },
  deepseek: {
    ...NO_CALLS,
    total_api_calls: NAMES.length,
    date_calls_by_source: { "<gbtb>": 1 },
    calls: NAMES.map((title) => ({
      source: "<gbtb>",
      kind: "date" as const,
      title: `${title} once more`,
      outcome: "resolved" as const,
      batch_titles: [title],
      batch_source_ids: ["<id>"],
    })),
    learn_outcomes: NAMES.map((title) => ({
      source: "gbtb",
      title,
      saved: true,
      pattern_name: "<x>",
    })),
  },
  ruleSaveFailures: NAMES.map((patternName) => ({
    source: "luma",
    patternName,
    field: "category" as const,
    errorMessage: "duplicate <key>",
    errorDetails: patternName,
  })),
  health: {
    failedSources: [],
    zeroFoundSources: [],
    occurrenceFallbackHits: 0,
    structureWarnings: NAMES.map((sample) => ({
      source: "gbtb",
      selector: "a > b",
      detail: `"${sample.slice(0, 12)}" is new`,
      sample,
    })),
    fetchFailures: [{ source: "luma", error: NAMES.join(" | ") }],
  },
  upcomingReleases: NAMES.map((title) => ({
    title,
    source: "s&p",
    on_sale_at: "2026-12-24T10:00:00+08:00",
    on_sale_tiers: [{ label: title, startsAt: "2026-12-24T10:00:00+08:00" }],
  })),
};

const LONG = 60;

/** Pages of rows: the digest cuts no list except the urls and the rules of the details. */
const LONG_LISTS: DigestRun["digest"] = {
  totalProcessed: 1_234_567,
  date: {
    autoResolved: Array.from({ length: LONG }, (_, i) => ({
      title: `Session ${i + 1}`,
      source: i % 3 ? "onepa" : "nlb",
      time: "2027-03-01T10:00:00+08:00",
      ruleSaved: i % 7 === 0,
    })),
    needsReview: [],
    rulesSaved: 22,
  },
  deepseek: {
    ...NO_CALLS,
    total_api_calls: LONG,
    date_calls_by_source: { onepa: LONG },
    calls: Array.from({ length: LONG }, (_, i) => ({
      source: "onepa",
      kind: "date" as const,
      title: `Session ${i + 1} ${"of the long course ".repeat(i % 4)}`,
      outcome: "resolved" as const,
      usage: { prompt: 100 * i, completion: i, total: 101 * i },
    })),
  },
  health: {
    failedSources: [],
    zeroFoundSources: [],
    occurrenceFallbackHits: 0,
    fetchFailures: [
      {
        source: "nlb",
        status: 500,
        count: 400,
        urls: urls("nlb", 5),
        urlCount: 380,
        history: running(2),
      },
    ],
    ruleFailures: Array.from({ length: 40 }, (_, i) =>
      ruleFailure("onepa", `rule_${i + 1}`, 1, running(3)),
    ),
  },
};

/** Each run by the name of its golden files. */
export const RUNS: Record<string, DigestRun> = {
  healthy: { digest: { health: QUIET } },
  "zero-streak": {
    digest: {
      health: {
        ...QUIET,
        // esplanade is past ZERO_STREAK_ALERT_DAYS (3) and escalates the subject;
        // mandai's first dry day only watches.
        zeroFoundSources: ["esplanade", "mandai"],
        zeroStreaks: { esplanade: 56, mandai: 1 },
      },
    },
  },
  "fetch-failure": {
    digest: {
      health: {
        ...QUIET,
        fetchFailures: [
          {
            source: "heritage-museum",
            status: 403,
            count: 2,
            urls: ["https://www.heritage.sg/whats-on", "https://www.heritage.sg/whats-on?page=2"],
            urlCount: 2,
            history: running(41),
          },
          {
            source: "esplanade",
            error: "TimeoutError: The operation was aborted due to timeout",
            count: 3,
            urls: ["https://www.esplanade.com/whats-on"],
            urlCount: 1,
            history: fresh,
          },
          {
            source: "mandai",
            status: 503,
            count: 1,
            url: "https://www.mandai.com/en/whats-on.html",
            history: running(2),
          },
        ],
      },
    },
  },
  "healthy-with-calls": {
    digest: { ...HEALTHY_WITH_CALLS, health: QUIET },
    runLabel: "Scrape",
  },
  "one-call": { digest: { totalProcessed: 12, deepseek: ONE_CALL }, runLabel: "Fast scrape" },
  "cache-only": {
    digest: {
      totalProcessed: 640,
      deepseek: {
        ...NO_CALLS,
        date_cache_hits_by_source: { gbtb: 2, sistic: 11 },
        category_cache_hits_by_source: { luma: 1_040 },
      },
    },
  },
  "category-cache-only": {
    digest: { deepseek: { ...NO_CALLS, category_cache_hits_by_source: { luma: 3 } } },
  },
  "old-snapshot": { digest: { deepseek: OLD_SNAPSHOT } },
  "every-signal": {
    digest: {
      ...HEALTHY_WITH_CALLS,
      health: EVERY_SIGNAL,
      ruleSaveFailures: [
        {
          source: "gbtb",
          patternName: "Orchid Lantern Walk",
          field: "date",
          errorMessage: "duplicate key",
          errorDetails: "Key (source, pattern_name) exists.",
        },
        {
          source: "meetup",
          patternName: "Night Run",
          field: "price",
          errorMessage: "permission denied",
        },
      ],
      upcomingReleases: [
        {
          title: "Harbour Sessions",
          source: "thekallang",
          on_sale_at: "2026-12-22T12:00:00+08:00",
          on_sale_tiers: null,
        },
        {
          title: "Bay Lights",
          source: "sistic",
          on_sale_at: "2026-12-23T10:00:00+08:00",
          on_sale_tiers: [
            { label: "Members presale", startsAt: "2026-12-23T10:00:00+08:00" },
            { label: "General sale", startsAt: "2026-12-26T10:00:00+08:00" },
          ],
        },
        {
          title: "Quiet Hall",
          source: "sistic",
          on_sale_at: "2026-12-28T10:00:00+08:00",
          on_sale_tiers: [],
        },
      ],
    },
    runLabel: "Scrape",
    env: { NEXT_PUBLIC_SITE_URL: "https://preview.example.org" },
  },
  // What the digest reads about the run failed: the day counts, the history of
  // the warnings, the learned rules and the number of active rules.
  "reads-failed": {
    digest: {
      date: {
        autoResolved: [],
        needsReview: [],
        rulesSaved: 0,
        activeRuleReadError: "",
      },
      health: {
        zeroFoundSources: ["gbtb", "nlb"],
        zeroStreaksReadFailure: { error: "statement timeout", history: running(2) },
        warningHistory: {
          firstRun: false,
          readError: "relation does not exist",
          saveError: "permission denied",
          cleared: [],
        },
        ruleReadFailures: RULE_READ_FAILURES,
        structureWarnings: [SWEEP_CAP],
      },
    },
  },
  "first-run": {
    digest: {
      date: { autoResolved: [], needsReview: [], rulesSaved: 0, activeRuleCount: 7 },
      health: {
        zeroFoundSources: ["gbtb"],
        zeroStreaksReadFailure: { error: "" },
        warningHistory: { firstRun: true, cleared: [] },
        eventbriteCleanup: { deleted: null, checked: 1, cancelled: 1, failures: [] },
      },
    },
  },
  "only-cleared": {
    digest: {
      health: {
        zeroStreaks: undefined,
        warningHistory: { firstRun: false, cleared: ["luma: HTTP 503"] },
      },
    },
  },
  "hostile-names": { digest: HOSTILE_NAMES },
  "long-lists": { digest: LONG_LISTS },
};

/** Runs that send no email: there is nothing to say, or nobody to send it to. */
export const SILENT_RUNS: Record<string, DigestRun> = {
  "no API key": { digest: { health: QUIET }, env: { RESEND_API_KEY: "" } },
  "no recipient": { digest: { health: QUIET }, env: { ADMIN_EMAIL: "" } },
  "no fix, no call, no health block": { digest: { totalProcessed: 900 } },
  "a health block with nothing in it": { digest: { health: {} } },
  // The cleanup's counts, a release and a rule total are context, not a reason to write.
  "only context": {
    digest: {
      date: { autoResolved: [], needsReview: [], rulesSaved: 0, activeRuleCount: 41 },
      deepseek: NO_CALLS,
      health: {
        warningHistory: { firstRun: true, cleared: [] },
        eventbriteCleanup: { deleted: 4, checked: 132, cancelled: 1, failures: [] },
      },
      upcomingReleases: [
        {
          title: "Bay Lights",
          source: "sistic",
          on_sale_at: "2026-12-23T10:00:00+08:00",
          on_sale_tiers: null,
        },
      ],
    },
  },
};
