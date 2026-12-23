import type { IsoDay } from "./time";

/**
 * Structured schema.org `Schedule` for recurring events (I4).
 *
 * When the occurrence parser detects a cadence ("Every Tuesday 8pm"),
 * this column is set alongside the flat `event_occurrences` rows.
 * Consumers (web UI time-line, JSON-LD emit) prefer this representation
 * over inferring from the occurrence rows because it survives DeepSeek
 * single-shot backstops (which only persist the next date, losing the
 * cadence). `null` when no cadence was detected — fall back to the
 * existing inference path.
 *
 * Mirrors https://schema.org/Schedule. `byDay` uses the two-letter
 * ISO-8601 weekday codes schema.org accepts (MO/TU/WE/TH/FR/SA/SU).
 */
export type SchedulePatternByDay = "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU";

export interface SchedulePattern {
  /** ISO 8601 duration. `P1D` = daily, `P1W` = weekly, `P2W` = fortnightly, `P1M` = monthly. */
  repeatFrequency: "P1D" | "P1W" | "P2W" | "P1M";
  /** Weekdays the event runs on (only meaningful for P1W / P2W / P1M). */
  byDay?: SchedulePatternByDay[];
  /**
   * Local clock-time start, HH:MM (no timezone — see scheduleTimezone). A pattern
   * with `byDay` and no start has sessions at several times: each occurrence row
   * holds its own.
   */
  startTime?: string;
  /** Local clock-time end, HH:MM. */
  endTime?: string;
  /** IANA tz name; default `Asia/Singapore`. */
  scheduleTimezone?: string;
}

export interface Event {
  id: string;
  title: string;
  description: string | null;
  language: string;
  start_time: string;
  end_time: string | null;
  venue_id: string | null;
  category: string[];
  price_min: number | null;
  price_max: number | null;
  currency: string;
  is_free: boolean;
  is_sold_out: boolean;
  /**
   * When tickets went on sale (SGT semantics, stored UTC). null = unknown.
   * NOT a forecast — see #60. Future release times arrive with #61.
   */
  on_sale_at: string | null;
  /** True once a source actually REPORTED sold-out state. See #60. */
  is_sold_out_known: boolean;
  /**
   * Every ticket-release tier the source publishes (#61), in the order printed
   * upstream. `on_sale_at` above is the ONE actionable instant — the earliest
   * still in the future — while this keeps the whole ladder, which a single
   * column cannot hold: The Weeknd runs five tiers, and BIGBANG publishes a
   * separate ladder per performance.
   *
   * null = not captured. `[]` = checked, this event publishes no ladder
   * (7 of 34 live pages, legitimately — sports fixtures, fun runs).
   *
   * OPTIONAL, unlike `on_sale_at` which #60 made required. Two reasons, and
   * the second is the real one: nothing on the web side reads this yet (#61
   * Task 7 adds that), and making it required forces `on_sale_tiers: null`
   * into ~25 test fixtures across a dozen files that have nothing to do with
   * concerts. That churn buys no type safety while this column has no
   * consumer — and a fixture edited only to satisfy the compiler is a fixture
   * nobody re-read. Tighten it in Task 7, alongside the code that depends on
   * it.
   */
  on_sale_tiers?: OnSaleTier[] | null;
  ticket_url: string | null;
  image_url: string | null;
  source: string;
  source_id: string;
  source_url: string | null;
  status: "active" | "cancelled" | "postponed";
  created_at: string;
  updated_at: string;
  raw_date_text: string | null;
  raw_price_text: string | null;
  review_status: string | null;
  deepseek_response: Record<string, unknown> | null;
  reviewed_at: string | null;
  is_recurring: boolean;
  recurrence_pattern: string | null;
  /** Structured schema.org Schedule — see SchedulePattern. */
  schedule_pattern: SchedulePattern | null;
  venue?: Venue | null;
  /** Set by query layer for recurring events — the matched occurrence date */
  _occurrence_date?: string;
  /** Set by query layer for multi-day filters — all occurrences in range */
  _occurrences?: { date: string; start_time: string | null; end_time: string | null }[];
  /**
   * Set by query layer on occurrence-expanded rows — the parent event's
   * original series window. Lets exhibition views recover the campaign's
   * true start/end after dedup, since `start_time`/`end_time` get
   * overwritten with per-occurrence values for time-bucket rendering.
   */
  _parent_start_time?: string;
  _parent_end_time?: string | null;
  /**
   * Set by query layer under `concertsOnly` on a recurring concert, or a run
   * stored as one row without clock times (#461), with more than one
   * performance still ahead: all of them, soonest first. The row's own
   * `start_time`/`end_time` are the first. A date filter must match any of
   * them, not just the next (#417).
   */
  _upcoming_performances?: { start_time: string; end_time: string | null }[];
}

export interface Venue {
  id: string;
  name: string;
  address: string | null;
  area: string | null;
  location: unknown | null;
  website: string | null;
}

export interface Category {
  id: string;
  label: string;
  icon: string;
  sort_order: number;
  is_active: boolean;
}

/** An event of one scraper run whose date or time could not be settled. */
export interface FailedEvent {
  id: string;
  title: string;
  source_url: string | null;
  raw_date_text: string | null;
  start_time: string | null;
  review_status: string | null;
  issue: "midnight_utc" | "needs_review" | "no_time_in_source";
}

/**
 * `scraper_runs.extraction_report`: how well one run read its dates. The scraper
 * writes it; the admin session audit adds the `ai_*` counts to the same JSON.
 */
export interface ExtractionReport {
  generated_at: string;
  source: string;
  total: number;
  ok: number;
  midnight_utc: number;
  needs_review: number;
  failed_events: FailedEvent[];
  ai_resolved?: number;
  ai_failed?: number;
  ai_unavailable?: number;
  ai_write_failed?: number;
  ai_gone?: number;
  ai_audited_at?: string;
}

export interface ScraperRun {
  id: string;
  source: string;
  started_at: string;
  finished_at: string | null;
  events_found: number;
  events_created: number;
  events_updated: number;
  status: "running" | "success" | "failed";
  error_message: string | null;
  extraction_report: ExtractionReport | null;
}

export type DateFilter = "today" | "tomorrow" | "weekend" | "week" | "next-week" | "past";

export interface EventFilters {
  category?: string;
  date?: DateFilter;
  /**
   * Arbitrary date-range lower bound (YYYY-MM-DD, SGT day). When either
   * `from` or `to` is set, the range takes precedence over `date`.
   * Missing `from` defaults to today (SGT).
   */
  from?: IsoDay;
  /** Arbitrary date-range upper bound (YYYY-MM-DD, SGT day, inclusive). Missing `to` = open-ended. */
  to?: IsoDay;
  search?: string;
  offset?: number;
  limit?: number;
  /**
   * Fetch the WHOLE window instead of a single `limit`-sized page: Query 1
   * (non-recurring) pages internally until the exact match count is reached,
   * so the result is complete regardless of the PostgREST db-max-rows clamp.
   * Ignored for `date: "past"` (the archive has no lower bound — a whole-
   * window walk would pull the full history) — past keeps offset/limit
   * pagination. Bounded server surfaces (SSR/SSG/feed/markdown) should NOT
   * set this: the payload is embedded in the rendered output.
   */
  fetchAll?: boolean;
  /**
   * Future concerts regardless of the `date` window (#60): category contains
   * music AND still ahead (`isShowAhead`: not started, or on today at an
   * unknown time). Deliberately bypasses every `date` branch —
   * the point of the concert section is that it is NOT bound to "today".
   * A recurring concert (a multi-night run) comes back as ONE row, at its
   * next performance still ahead, with the others in
   * `_upcoming_performances`. It takes one slot of `limit` and counts once
   * (#417). So does a run of up to a week that SISTIC or Sports Hub publish
   * without clock times: every day of it counts as a performance (#461).
   *
   * NOTE: the server's `now` is the last Cloudflare build time (there is no
   * ISR — see docs/deployment-and-ops.md), so consumers MUST re-filter
   * client-side against a live clock. This flag bounds the payload; it is not
   * authoritative.
   */
  concertsOnly?: boolean;
  /** Sort column. Default `start_time`. */
  orderBy?: "start_time" | "on_sale_at";
  /**
   * Restrict to one scraper source. Added for the /concerts SSR payload:
   * a bounded read ordered by `on_sale_at` contained ZERO thekallang rows
   * (every headliner has a null release time, so they sort to the tail of
   * ~250), and ordering by `start_time` instead still cut 19 of 22 because
   * 100 chronological rows only reach a month out. Fetching the headliners
   * explicitly is the only way a bounded payload can guarantee them.
   *
   * A list restricts to any of those sources: /exhibitions reads only the
   * sources that can list an exhibition (#79).
   */
  source?: string | readonly string[];
  /** Dev-only: override current date for testing (YYYY-MM-DD format, SGT noon) */
  mockDate?: string;
}

export interface EventInsert {
  title: string;
  description?: string | null;
  language?: string;
  start_time: string;
  end_time?: string | null;
  venue_id?: string | null;
  category: string[];
  price_min?: number | null;
  price_max?: number | null;
  currency?: string;
  is_free: boolean;
  is_sold_out?: boolean;
  on_sale_at?: string | null;
  is_sold_out_known?: boolean;
  on_sale_tiers?: OnSaleTier[] | null;
  ticket_url?: string | null;
  image_url?: string | null;
  source: string;
  source_id: string;
  source_url?: string | null;
  status?: string;
  raw_date_text?: string | null;
  raw_price_text?: string | null;
  /**
   * When DeepSeek last ANSWERED about this event's price prose, applied or not.
   * null = never asked. Suppresses re-asking within `PRICE_ASK_TTL_DAYS`, which
   * is what stops a confident-but-one-sided answer being re-billed every scrape.
   */
  price_asked_at?: string | null;
  review_status?: string | null;
  deepseek_response?: Record<string, unknown> | null;
  is_recurring?: boolean;
  recurrence_pattern?: string | null;
  schedule_pattern?: SchedulePattern | null;
}

export interface OccurrenceInsert {
  event_id?: string;
  date: string;
  start_time?: string | null;
  end_time?: string | null;
}

/**
 * Scraper-internal type extending EventInsert with transient fields.
 * Used during scraper runs to carry occurrence data from parsing to persistence.
 * Transient fields (prefixed with _) are stripped before DB upsert.
 */
export interface ScraperEvent extends EventInsert {
  /** Occurrences parsed from source, pending write to event_occurrences table */
  _pendingOccurrences?: OccurrenceInsert[];
  /**
   * On-sale signature stashed during detail-page enrichment, pending
   * extraction after the loop (#61).
   *
   * Same stash-then-defer shape as `_pendingOccurrences`, and for a sharper
   * reason: the extraction gate reads `start_time`, which the detail loop is
   * still rewriting, so deciding inside the loop would gate on a value that
   * has not settled.
   */
  _pendingOnSaleText?: string;
  /**
   * The label the source classifies the event by: a CMS tag, genre, pill
   * category, event type or venue (#86). `upsertEvents` recomputes every
   * category and ignores the source's own `category`, so this is how the label
   * reaches the stored row: it categorizes `${hint} ${title}`. Never stored.
   */
  _categoryHint?: string | null;
  /**
   * The row read the source's sold-out signal this run (#404). `upsertEvents`
   * normally keeps a stored known sold-out state when a row is not known,
   * because "not known" usually means "did not look". A row with this set did
   * look and found nothing, so the stored state is stale: onepa reports only
   * cancellation, and a reinstated event would otherwise stay "Sold out".
   * Never stored.
   */
  _soldOutObserved?: boolean;
  /**
   * The page that names the fee was not read this run: it failed to load (#346)
   * or named none (#441), and the listing card shows no amount. `upsertEvents`
   * then keeps the fee, or the "free", that an earlier run stored, instead of
   * replacing it on the card's word. Never stored.
   */
  _feeUnread?: boolean;
}

/**
 * One ticket-release window (#61).
 *
 * Times are UTC instants; the source states SGT wall clock and the scraper
 * converts via `lib/dates/sgt-time.ts`. Never store the wall-clock string — verified
 * by execution that reading an offset-bearing ISO as SGT silently shifts it 8
 * hours while reporting itself valid.
 */
export interface OnSaleTier {
  /** Upstream's own label, copied as printed — the set keeps growing
   * (`Artist Presale`, `KrisFlyer Priority Sale`, `Klook Sale`, …). Best
   * effort: a generic `Ticket release` when no heading is identifiable. */
  label: string;
  /** When the tier opens. */
  startsAt: string | null;
  /** When it closes, when upstream states one. */
  endsAt?: string | null;
  /** The performance this tier belongs to, for per-show ladders (BIGBANG's
   * two nights have different release times). Null for a single ladder. */
  showDate?: string | null;
}

export interface DateFormatRule {
  id: string;
  source: string;
  pattern_name: string;
  regex_pattern: string;
  extract_logic: string;
  example_input: string | null;
  example_output: Record<string, unknown> | null;
  priority: number;
  is_active: boolean;
  auto_generated: boolean;
  created_at: string;
}

export interface DeepSeekResponse {
  extracted: {
    start_date: string | null;
    start_time: string | null;
    end_date: string | null;
    end_time: string | null;
  };
  is_reusable: boolean;
  /**
   * Whether a single regex + short JS function could reliably parse this format's
   * date AND time from the text alone — the question that actually predicts
   * whether the expensive phase-2 call can end in a saved rule. `is_reusable`
   * answers "is this format consistent", which a format can be while still being
   * inexpressible as a rule (date in an adjacent field, year implied by context,
   * weekday named with no date).
   *
   * Optional because a response from an older deployed prompt omits it. Consumers
   * MUST fall back to `is_reusable` when absent: treating absent as false would
   * stop all rule learning for as long as a stale prompt were live, with nothing
   * failing to say so.
   */
  rule_feasible?: boolean;
  confidence: number;
  rule: {
    pattern_name: string;
    regex_pattern: string;
    extract_function: string;
    examples: string[];
  } | null;
}

export interface VenueInsert {
  name: string;
  address?: string | null;
  area?: string | null;
  website?: string | null;
}

export const CATEGORIES = [
  { id: "all", label: "All", icon: "✦" },
  { id: "music", label: "Music & Nightlife", icon: "🎵" },
  { id: "arts", label: "Arts & Culture", icon: "🎨" },
  { id: "food", label: "Food & Drink", icon: "🍜" },
  { id: "sports", label: "Sports & Fitness", icon: "⚽" },
  { id: "family", label: "Family & Kids", icon: "👨‍👩‍👧" },
  { id: "tech", label: "Tech", icon: "💻" },
  { id: "workshops", label: "Workshops & Classes", icon: "🎓" },
  { id: "others", label: "Others", icon: "📌" },
] as const;

/** A category an event can carry; "all" is only the filter's first tab. */
export type CategoryId = Exclude<(typeof CATEGORIES)[number]["id"], "all">;

export const CATEGORY_IDS: readonly CategoryId[] = CATEGORIES.flatMap((c) =>
  c.id === "all" ? [] : [c.id],
);

// `label` is a fallback only — apps/web resolves `id` through next-intl
// (`timeSection.morning|afternoon|evening`) so the section heading follows
// the active locale. Keeping the English label here lets non-i18n consumers
// (scraper logs, CLI utilities) print a sensible name without pulling in
// translation files.
export const TIME_SECTIONS = [
  { id: "morning", label: "Early Birds", icon: "🌅", startHour: 0, endHour: 12 },
  { id: "afternoon", label: "Afternoon Plans", icon: "☀️", startHour: 12, endHour: 18 },
  { id: "evening", label: "After Dark", icon: "🌙", startHour: 18, endHour: 24 },
] as const;

export const CATEGORY_GRADIENTS: Record<string, [string, string]> = {
  music: ["#f0e8ff", "#e8f0ff"],
  food: ["#fff5e0", "#fff0e0"],
  sports: ["#e0fff5", "#e0f5ff"],
  arts: ["#e0f0ff", "#ece0ff"],
  workshops: ["#fff0e0", "#fff5e0"],
  tech: ["#e0f0ff", "#e0e8ff"],
  family: ["#ffe8f0", "#ffe0e8"],
  free: ["#e0fff5", "#e8fff0"],
  others: ["#f0f0f0", "#e8e8e8"],
};
