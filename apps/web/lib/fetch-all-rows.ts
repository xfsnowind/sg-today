/**
 * Page a Supabase table read until every row is collected.
 *
 * Why: PostgREST clamps EVERY response at the project's `db-max-rows` (1000), so
 * a single un-paged `select("*")` silently truncates once a table outgrows the
 * cap — and the row count the UI derives from it looks like a complete number.
 * `/admin/category-keywords` displayed 1,000 of 1,491 rows this way (491 hidden,
 * 33%), which matters because admins cannot review or delete a rule that never
 * renders.
 *
 * Exhaustion is driven by the exact `count`, never by "did I get fewer rows than
 * I asked for": a full-but-clamped page is indistinguishable from a short final
 * page. Same reasoning as `fetchAllPages` in `@sg-today/supabase-client` and
 * `loadCategoryKeywords` in the scraper.
 *
 * `maxPages` is a runaway-loop backstop, not a display limit; `truncated: true`
 * means it was hit.
 */

export const ADMIN_PAGE_SIZE = 1000;
const DEFAULT_MAX_PAGES = 20;

export interface FetchAllRowsResult<T> {
  rows: T[];
  truncated: boolean;
}

/**
 * @param fetchPage receives an inclusive `[from, to]` window and must resolve the
 *   rows for it plus the query's exact `count` (`count: "exact"`), or
 *   `count: null` when unavailable.
 */
export async function fetchAllRows<T>(
  fetchPage: (from: number, to: number) => Promise<{ rows: T[]; count: number | null }>,
  pageSize: number = ADMIN_PAGE_SIZE,
  maxPages: number = DEFAULT_MAX_PAGES,
): Promise<FetchAllRowsResult<T>> {
  const rows: T[] = [];

  for (let page = 0; page < maxPages; page++) {
    // Offset advances by rows ACTUALLY collected, not page*pageSize: when the
    // server clamps a page below pageSize, a pageSize stride would skip the rows
    // between the clamp and pageSize.
    const from = rows.length;
    const { rows: batch, count } = await fetchPage(from, from + pageSize - 1);
    rows.push(...batch);

    if (batch.length === 0) return { rows, truncated: false };
    if (count != null && rows.length >= count) return { rows, truncated: false };
    // Only trustworthy when no count came back — see the header note.
    if (count == null && batch.length < pageSize) return { rows, truncated: false };
  }

  return { rows, truncated: true };
}
