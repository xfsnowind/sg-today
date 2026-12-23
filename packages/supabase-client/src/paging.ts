/**
 * The most rows PostgREST answers with, whatever a read asks for
 * (`db-max-rows`). As a page size it reads a table that fits in one request.
 */
export const MAX_ROWS_PER_READ = 1000;

/**
 * Walk a paginated source until every row is collected (M1). `fetchPage` returns
 * the rows for `(offset, pageSize)` PLUS the query's exact `total` (PostgREST
 * `count:"exact"`), or `total: null` when no count is available.
 *
 * Exhaustion is driven by the exact `total` when known (round-5 STAB-3). The
 * previous `batch.length < pageSize` heuristic silently truncated whenever the
 * server clamped a page below the requested size: PostgREST caps every response
 * at the project's `db-max-rows`, so a `pageSize` above that cap made a
 * full-but-clamped page look "short" and ended the walk early with no warning.
 * Counting collected rows against `total` is robust to ANY server cap and still
 * exits in one round-trip when the window fits a page; the short-page signal is
 * only a fallback when no count is provided. `truncated: true` means it hit the
 * `maxPages` safety cap.
 *
 * The query needs a unique last sort key (`.order("id")`): rows that tie have no
 * fixed order between requests, so one can come back on two pages and another on
 * none.
 */
export async function fetchAllPages<T>(
  fetchPage: (offset: number, pageSize: number) => Promise<{ rows: T[]; total: number | null }>,
  pageSize: number = MAX_ROWS_PER_READ,
  maxPages: number = 50,
): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    // Offset advances by rows ACTUALLY collected, not page*pageSize: when the
    // server clamps a page below pageSize (PostgREST max_rows), a pageSize stride
    // would skip the rows between the clamp and pageSize. rows.length keeps every
    // offset contiguous regardless of the server cap.
    const { rows: batch, total } = await fetchPage(rows.length, pageSize);
    rows.push(...batch);
    if (batch.length === 0) return { rows, truncated: false };
    if (total != null && rows.length >= total) return { rows, truncated: false };
    if (total == null && batch.length < pageSize) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

/**
 * Run `read` over `ids`, `size` at a time and in order, and return what each
 * call returned. The ids of an `.in()` filter travel in the request URL, so a
 * long list has to be split. What a failed chunk means is up to the caller.
 */
export async function inChunks<T>(
  ids: readonly string[],
  size: number,
  read: (chunk: string[]) => Promise<T>,
): Promise<T[]> {
  const results: T[] = [];
  for (let i = 0; i < ids.length; i += size) results.push(await read(ids.slice(i, i + size)));
  return results;
}
