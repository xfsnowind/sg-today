import type { Event } from "@sg-today/types";
import { fetchAllPages } from "./paging";

/** What `getEvents` and `getConcerts` return. */
export interface EventPage {
  data: Event[];
  /** Rows that matched in the database. NOT a display count: see `getEvents`. */
  count: number;
  hasMore: boolean;
  /** The `offset` of the next page. */
  nextOffset: number;
}

/**
 * The clock a read works with. `mockDate` (YYYY-MM-DDTHH:mm:ss, read as SGT)
 * replaces it in development and is ignored in a production build.
 *
 * Issue #31: do NOT reintroduce `client.rpc("now")` to read the database clock.
 * PostgREST exposes only user-defined `public` functions, not Postgres
 * built-ins, so the call always 404'd, the try/catch silently fell back to
 * `new Date()`, and a noisy failed request fired on every read. The client
 * clock is fine: SGT date bucketing tolerates minutes of drift.
 */
export function readClock(mockDate: string | undefined): Date {
  if (mockDate && process.env.NODE_ENV !== "production") {
    const mocked = new Date(mockDate + "+08:00");
    if (!isNaN(mocked.getTime())) return mocked;
  }
  return new Date();
}

/**
 * The `.or()` filter of a search in title and description. Null when nothing
 * is left to search for.
 *
 * PostgREST filter-grammar metacharacters are stripped from the user's string
 * first (L2). Left raw, a value like `foo),status.eq.x` breaks out of the ilike
 * condition and injects an arbitrary filter. Commas, parens and `*` are
 * structural in the `.or()` grammar, so they are dropped; normal search words
 * are unaffected.
 */
export function searchFilter(search: string | undefined): string | null {
  const words = (search ?? "")
    .replace(/[,()*\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return words ? `title.ilike.%${words}%,description.ilike.%${words}%` : null;
}

/** A query without its range. */
interface Rangeable<T> {
  range(
    from: number,
    to: number,
  ): PromiseLike<{ data: T[] | null; count: number | null; error: unknown }>;
}

/** Rows of a query made with `count: "exact"`, and where the next page starts. */
interface RowPage<T> {
  rows: T[];
  /** Everything the query matches. Null when the response did not say. */
  count: number | null;
  hasMore: boolean;
  nextOffset: number;
}

/** One page of `limit` rows. */
export async function readPage<T>(
  query: Rangeable<T>,
  offset: number,
  limit: number,
): Promise<RowPage<T>> {
  const { data, count, error } = await query.range(offset, offset + limit - 1);
  if (error) throw error;
  const rows = data ?? [];
  // M4: "there is another page" is exactly "this one is full", NOT a comparison
  // with `count`: rows are filtered after the read, so a total kept a "Load
  // more" that only fetched empty pages.
  return { rows, count, hasMore: rows.length >= limit, nextOffset: offset + limit };
}

// The cap allows 10k rows, far above any real ≤31-day window.
const WALK_PAGE_SIZE = 1000;
const WALK_MAX_PAGES = 10;

/**
 * Every row from `offset` on, walked via fetchAllPages (count-driven, robust to
 * the PostgREST db-max-rows clamp). `newQuery` is called once per page, because
 * PostgREST builders are single-use. `reader` names the read in the warning of
 * a walk that stopped at its cap; `hasMore` is true then, and only then.
 */
export async function readToEnd<T>(
  reader: string,
  newQuery: () => Rangeable<T>,
  offset: number,
): Promise<RowPage<T>> {
  let total: number | null = null;
  const { rows, truncated } = await fetchAllPages<T>(
    async (off, size) => {
      const { data, count, error } = await newQuery().range(offset + off, offset + off + size - 1);
      if (error) throw error;
      if (count != null) total = count;
      // The count is the FULL match total, independent of the range, but
      // fetchAllPages measures rows collected since our own `offset`, so shift
      // the exhaustion target accordingly.
      return { rows: data ?? [], total: count != null ? count - offset : null };
    },
    WALK_PAGE_SIZE,
    WALK_MAX_PAGES,
  );
  if (truncated) {
    console.warn(
      `${reader} fetchAll hit the ${WALK_MAX_PAGES}-page safety cap ` +
        `(>${WALK_MAX_PAGES * WALK_PAGE_SIZE} rows); hasMore stays true so the caller can resume from nextOffset.`,
    );
  }
  return {
    rows,
    count: total ?? offset + rows.length,
    hasMore: truncated,
    nextOffset: offset + rows.length,
  };
}
