/**
 * /admin/review must render a recurring event from its occurrences, not from the
 * parent row's placeholder span (2026-08-25).
 *
 * See tests/occurrence-summary.test.ts for the full incident write-up. In short:
 * "Fan Swap Zone at Kallang Wave Mall" showed `3 Oct 2026, 8:00 am to 22 Dec
 * 2026, 8:00 am` for an event that runs 9 discrete afternoons, because the page
 * only ever read `start_time`/`end_time` and never queried `event_occurrences`.
 *
 * Asserted on the source for the same reason as admin-review-status-filter.test:
 * the page is a client component behind <Suspense> that reads useSearchParams
 * and builds its queries inside a useCallback, so driving it through
 * react-testing-library would test the harness more than the contract. The
 * summary logic itself is covered by real unit tests in occurrence-summary.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const src = readFileSync(resolve(process.cwd(), "app/admin/review/page.tsx"), "utf8");

describe("/admin/review occurrence rendering", () => {
  it("queries event_occurrences", () => {
    expect(src).toMatch(/\.from\(\s*"event_occurrences"\s*\)/);
  });

  it("selects is_recurring so recurring rows can be identified", () => {
    expect(src).toMatch(/is_recurring/);
  });

  it("scopes the occurrence read to the events on the current page", () => {
    // A bare select on event_occurrences would read the whole table; the page
    // only needs the parents it is about to render.
    expect(src).toMatch(/\.in\(\s*"event_id"/);
  });

  it("orders occurrences by date", () => {
    // PostgREST gives no order guarantee otherwise, and contiguity detection
    // (span vs series) is meaningless on unsorted rows.
    expect(src).toMatch(/\.order\(\s*"date"/);
  });

  it("pages the occurrence read instead of trusting one clamped response", () => {
    // PostgREST clamps every response at db-max-rows (1000). A page of 100
    // long-running series can exceed that, and a truncated read makes events
    // that DO have occurrences look like they have fewer.
    expect(src).toMatch(/\.range\(/);
  });

  it("delegates the span-vs-series decision to the tested helper", () => {
    // The distinction must not be re-implemented inline in the component, where
    // it would be untestable.
    expect(src).toMatch(/summarizeOccurrences/);
  });

  it("suppresses the clock time on date-only placeholders", () => {
    // `T00:00:00.000Z` renders as "8:00 am" in Asia/Singapore. Printing that
    // implies a start time no source published — it IS the reported bug.
    expect(src).toMatch(/isDateOnlyPlaceholder/);
  });

  it("no longer prints an unconditional timeStyle for every row", () => {
    // The old `formatSGT` helper always passed timeStyle: "short", which is what
    // turned a date-only placeholder into a confident "8:00 am".
    expect(src).not.toMatch(/const formatSGT/);
  });

  it("flags a recurring row that has no occurrences at all", () => {
    // The scraper demotes these (demoteOrphanRecurring), so one appearing here
    // means the demotion has not run yet — worth seeing, not worth hiding.
    expect(src).toMatch(/no occurrences yet/);
  });
});
