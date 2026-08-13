"use client";

/**
 * Shared pagination control for the admin list pages.
 *
 * Purely presentational: it owns no state and does not know whether the caller
 * slices a client-side array (`/admin/category-keywords`, `/admin/rules`) or
 * re-queries with `.range()` (`/admin/review`). Both the current index and the
 * totals are passed in.
 *
 * It exists as one component because the edge rules are what break silently
 * per-page: a live "Prev" on page 1 walks to a negative index, and a page index
 * left past the end after a filter change renders an empty list that reads as
 * "no results" when the rows are merely out of view. Callers still own the
 * clamping of their own index — see the `currentPage` computation on each page —
 * but the disabled edges live here.
 */
export function Pager({
  page,
  pageCount,
  totalRows,
  pageSize,
  onPageChange,
  unfilteredTotal,
  className = "",
  unitLabel,
}: {
  /** Zero-based. */
  page: number;
  pageCount: number;
  /** Rows in the current (possibly filtered) result set. */
  totalRows: number;
  pageSize: number;
  onPageChange: (next: number) => void;
  /** Rows before filtering, when known — drives the "filtered" hint. */
  unfilteredTotal?: number;
  className?: string;
  /**
   * Names the unit in the summary when it is not a row — `/admin/runs` pages by
   * DAY, where a bare "Showing 1–7 of 9" would be read as 9 runs rather than 9
   * days of history.
   */
  unitLabel?: string;
}) {
  const isFiltered = unfilteredTotal !== undefined && totalRows !== unfilteredTotal;
  // Two independent decisions, deliberately not merged:
  //  - the BUTTONS are noise when there is only one page (four dead controls).
  //  - the SUMMARY still earns its place on a single page IF the list is
  //    filtered, because "12 of 12" otherwise reads like a 12-row table.
  const showNav = pageCount > 1;
  if (!showNav && !isFiltered) return null;

  const atStart = page <= 0;
  const atEnd = page >= pageCount - 1;
  const rangeStart = totalRows === 0 ? 0 : page * pageSize + 1;
  const rangeEnd = Math.min((page + 1) * pageSize, totalRows);

  const btn =
    "text-xs px-2.5 py-1.5 rounded-lg border border-[var(--color-border)] bg-white cursor-pointer hover:bg-[var(--color-surface)] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white";

  return (
    <nav
      aria-label="Pagination"
      className={`flex items-center justify-between gap-3 flex-wrap ${className}`}
    >
      {/* The absolute row range, not just the page number, is what tells an admin
          how much of the list is out of view. */}
      <span className="text-xs text-[var(--color-text-muted)]">
        Showing {rangeStart}–{rangeEnd} of {totalRows}
        {unitLabel && <> {unitLabel}</>}
        {isFiltered && <> filtered</>} · Page {Math.min(page, pageCount - 1) + 1} of {pageCount}
      </span>
      {/* Not merely hidden with CSS: a dead control that assistive tech and tests
          can still reach is worse than no control. */}
      {showNav && (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="First page"
            onClick={() => onPageChange(0)}
            disabled={atStart}
            className={btn}
          >
            « First
          </button>
          <button
            type="button"
            aria-label="Previous page"
            onClick={() => onPageChange(page - 1)}
            disabled={atStart}
            className={btn}
          >
            ‹ Prev
          </button>
          <button
            type="button"
            aria-label="Next page"
            onClick={() => onPageChange(page + 1)}
            disabled={atEnd}
            className={btn}
          >
            Next ›
          </button>
          <button
            type="button"
            aria-label="Last page"
            onClick={() => onPageChange(pageCount - 1)}
            disabled={atEnd}
            className={btn}
          >
            Last »
          </button>
        </div>
      )}
    </nav>
  );
}

/** Page-size options shared by the ROW-paginated admin list pages. */
export const PAGE_SIZE_OPTIONS = [50, 100, 200] as const;
export const DEFAULT_PAGE_SIZE = 50;

/**
 * Page-size options for `/admin/runs`, whose page unit is a DAY rather than a
 * row — a day of scraper history is 18+ rows, so the row-count options above
 * would be nonsense there.
 */
export const DAY_PAGE_SIZE_OPTIONS = [3, 7, 14, 30] as const;
export const DEFAULT_DAY_PAGE_SIZE = 7;

/** The `Per page:` select, so the pages don't drift apart. */
export function PageSizeSelect({
  pageSize,
  onChange,
  label = "Rules per page",
  options = PAGE_SIZE_OPTIONS,
}: {
  pageSize: number;
  onChange: (next: number) => void;
  label?: string;
  /** Defaults to the row-count options; `/admin/runs` passes day counts. */
  options?: readonly number[];
}) {
  return (
    <label className="text-xs text-[var(--color-text-muted)] flex items-center gap-1">
      Per page:
      <select
        aria-label={label}
        value={pageSize}
        onChange={(e) => onChange(Number(e.target.value))}
        className="text-sm px-3 py-1.5 rounded-lg border border-[var(--color-border)] bg-white"
      >
        {options.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </label>
  );
}
