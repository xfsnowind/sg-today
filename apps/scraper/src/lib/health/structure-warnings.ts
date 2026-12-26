/**
 * Process-wide record of parsers whose expected HTML STRUCTURE was not found,
 * so the digest can distinguish "the markup changed under us" from both a fetch
 * failure and a genuinely empty listing.
 *
 * WHY THIS IS A THIRD CATEGORY. We already report two failure modes:
 * `fetch-failure-stats.ts` covers "the upstream refused us" (403/timeout) and
 * `zero-streaks.ts` covers "the source returned nothing for N days". A
 * structural break fits neither: the fetch succeeded (200, full page body) and
 * the source still yields events from its other signals, so nothing goes to
 * zero — yet one specific extractor has silently stopped contributing.
 *
 * That gap is not hypothetical. thekallang.com.sg rebuilt onto Adobe AEM in
 * June 2026 and the old endpoint kept answering HTTP 200 with a content-less
 * shell, which is exactly why the break went unnoticed for 60 days. Any parser
 * that reads a site by CSS structure is one redesign away from the same fate,
 * and the more accurate the selector, the more specific — and thus more
 * fragile — it is.
 *
 * Mirrors the `fetch-failure-stats.ts` / `deepseek-stats.ts` pattern:
 * increments live at the call site, the orchestrator drains once per scrape.
 * Recording must NEVER throw — a telemetry failure must not fail a scrape.
 */

export interface StructureWarning {
  source: string;
  /** The selector / shape that was expected, e.g. `tkg-detail-card .group-label`. */
  selector: string;
  /** What was actually wrong, in operator language. */
  detail: string;
  /**
   * The id of the one event the warning is about, when others can have the same
   * selector. The history folds the digits of every other text, which would give
   * `show-101` and `show-202` one count of days.
   */
  subject?: string;
  url?: string;
  /** One short markup excerpt, so the new shape is visible from the email. */
  sample?: string;
  count?: number;
  /**
   * Set when the extractor MATCHED but the listing holds more than we read: a
   * truncation, not a break, and the digest files it under its own heading.
   * The value says who set the limit, which decides whether it escalates:
   *   - "upstream": the page itself holds only N and going past it is ruled
   *     out (luma: Luma's ToS forbid the paginated discover API). Reported every
   *     run, never escalated — there is nothing to act on.
   *   - "budget": our own fetch cap cut the list, so we drop events we could
   *     fetch. Escalates: raise the cap or narrow the candidates.
   *   - "chosen": our own limit too, but one we decided on and reach every day
   *     (`CHOSEN_LIMITS`).
   *     Reported every run, never escalated. Only through `reportChosenLimit`
   *     and `withinChosenLimit`.
   * Absent = a parser structure break.
   */
  truncation?: "upstream" | "budget" | "chosen";
  /**
   * Set on the line saying a check did not run this time: the selector that
   * check reports under. The digest files the line under Watch, and the health
   * history keeps that check's last warnings for the source, as it learned
   * nothing new about them (see `abandoned-rows.ts`).
   */
  skippedCheck?: string;
  /**
   * "database": the page parsed fine and a Supabase read or write after it
   * failed, so `selector` names the step, not markup. The digest gives it its
   * own heading and a Check-Supabase fix: filed as a parser break, a statement
   * timeout came with "update the selectors" (#248 review). It still escalates.
   * The health-history key leaves it out, so day counts that began under the
   * parser-break heading continue.
   *
   * "unwritten": something listed that this run could not write: stored active
   * rows the listing still names (see `reportAbandonedRows`), so the site keeps
   * their old date, a few visitsg cards with no readable start or end date
   * (#264, #269; more than half is a parse break and has no kind), a few events
   * that came without an id, a title or a start (#710, same rule) or, at
   * sentosa, without an end that can be read (#736), the price
   * of a few nparks events whose page named none (#441, same rule), an event
   * whose `source_id` an earlier, different event of the run has (#451), a
   * session on a day the calendar does not have, "29 Feb 2027" (#269), an
   * event whose own start or end is on such a day (#598), the run's own rows in
   * `scraper_runs` (#156), another time read for an event that the operator
   * confirmed (#401), the later shows of a gbtb week whose text says more
   * than the parser knows (#689), the weekly shows of notes that also have dates and a
   * line that cannot be read (#797), the months of such notes that hold for the whole run
   * (#833) or cannot be placed (#845), a note below the shows of a month (#833), a sistic show in a
   * mistyped year (#834), a sistic run that its page and the listing date differently (#844, #849),
   * a week of sistic under its prices that cannot be read and the sistic rows whose page was not
   * read (#849), a sistic show with a stop whose place or day is not clear (#872), a gbtb run
   * that is written in the year of its weekdays, not in the one it names (#868), a meetup that
   * may be abroad (#893) and a page of luma that may only collect names (#891), which both stay on
   * the site, the shows that cards name while the data blob of sportshub's listing cannot be read
   * (#293), or what is on the pages after one that failed (`reportCutShort`, #733). Filed under
   * Watch and never escalates: a show postponed to "To be announced" can stay so for weeks
   * (PR #327 review).
   *
   * "overseas": a listed show that is not in Singapore, so by choice it has no row (sistic, #872;
   * meetup, #893; natgallery, #895). One warning for each show, with its name and its place as the
   * `sample`; the digest puts those of a source on one line under "No action needed". Never
   * escalates.
   *
   * "no-event": a listed page that is no event, so by choice it has no row: a page of luma that
   * collects names for a workshop without a date (#891). One warning for each, with its title as
   * the `sample`, on one line under "No action needed" as those abroad.
   *
   * "line-up": the days of a weekly show that the line-up on its page leaves out, so the site has no
   * show on them (sistic, #899). One warning for each event, with its title and the days as the
   * `sample`, and the same one line for a source. Never escalates.
   *
   * "listing-404": a page of the listing itself answered 404, so nothing was
   * parsed and nothing after it was read. As a fetch failure it would read as a
   * withdrawn event that needs no action (#447). It escalates. Record it with
   * `recordListingFailure` (#504).
   */
  kind?: "database" | "unwritten" | "overseas" | "no-event" | "line-up" | "listing-404";
}

/**
 * The selector of the Eventbrite 404 sweep's budget line (`cleanup-eventbrite.ts`).
 * Past 500 active rows that line is on every run, so the digest headline ranks
 * it below the failures that come and go instead of with the listing caps.
 */
export const EVENTBRITE_SWEEP_BUDGET_SELECTOR = "404 sweep rows (PRUNE_LIMIT)";

/** Keyed `source|selector|detail|subject` so repeats aggregate into a count. */
const warnings = new Map<string, StructureWarning>();

/** Longest markup excerpt kept per warning — enough to see the new shape. */
const MAX_SAMPLE = 300;

/**
 * Record one structural mismatch. Safe to call from inside a parser.
 *
 * Repeat calls with the same (source, selector, detail) increment `count`
 * rather than adding rows: 31 Kallang detail pages losing the same selector is
 * ONE regression, and 31 identical lines would bury the signal they exist to
 * surface.
 */
export function recordStructureWarning(w: Omit<StructureWarning, "count">): void {
  try {
    const key = `${w.source}|${w.selector}|${w.detail}|${w.subject ?? ""}`;
    const existing = warnings.get(key);
    if (existing) {
      existing.count = (existing.count ?? 1) + 1;
      return;
    }
    warnings.set(key, {
      ...w,
      sample: w.sample ? w.sample.slice(0, MAX_SAMPLE) : undefined,
      count: 1,
    });
  } catch {
    // Telemetry must never break a scrape.
  }
}

/** Snapshot and clear — called once per scrape by the orchestrator. */
export function drainStructureWarnings(): StructureWarning[] {
  const out = [...warnings.values()];
  warnings.clear();
  return out;
}

/** Test helper: drop all recorded warnings without returning them. */
export function resetStructureWarnings(): void {
  warnings.clear();
}
