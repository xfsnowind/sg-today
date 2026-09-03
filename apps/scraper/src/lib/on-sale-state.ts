/**
 * The incremental gate for SISTIC detail fetches (#60).
 *
 * A ticket release timestamp is immutable history, so "already captured" means
 * "valid forever" — no TTL and no content hash needed. Contrast #61, where a
 * promoter may APPEND a presale tier to prose and the same text therefore has
 * to be re-read.
 *
 * 🔴 The filter runs in the QUERY, not in memory. `price-auto-fix.ts:155`
 * records why in its own comment: "Without this filter the repeat billing just
 * moves out of the scrape and into every audit run." Here the currency is HTTP
 * detail requests rather than DeepSeek tokens, but the shape is identical, and
 * SISTIC's ~343 events against `MAX_DETAIL_FETCHES = 350` leave almost no
 * headroom for waste.
 *
 * KNOWN LIMIT, deliberate: this gates on `on_sale_at` only, so an event whose
 * release time we hold is not re-fetched — and its `is_sold_out` therefore
 * stops being refreshed. Sold-out state, unlike a release time, genuinely
 * changes. Refreshing it needs its own staleness rule (a per-event
 * `checked_at`, or a window over upcoming events) and is out of scope for #60,
 * which exists to surface the release moment. `is_sold_out_known` is what
 * keeps this honest: the UI can tell "we checked once" from "never checked",
 * so nothing claims freshness it does not have.
 *
 * Lives in `lib/` rather than in `sources/sistic.ts` because that file has
 * ZERO supabase imports and its test suite mocks `supabase.js` as `{}` —
 * adding a DB read there would break 78 existing assertions. Same shape as
 * `price-ask-state.ts`, which exists for the same reason.
 */
import { supabase } from "./supabase.js";
import { onSaleColumnEnabled } from "./on-sale-column.js";

// 1000 matches the default `db-max-rows`, so a source that fits one page still
// costs one round-trip; the cap allows 50k events per source.
const PAGE_SIZE = 1000;
const MAX_PAGES = 50;

/**
 * Source ids for `source` whose release time is already stored.
 *
 * Returns an empty set when the column is disabled — filtering on a column the
 * deployed schema lacks makes the whole query FAIL, not degrade, and an empty
 * set is the safe answer because it means "know nothing", so every event gets
 * fetched exactly as it did before #60.
 *
 * BEST-EFFORT for the same reason: this gate only SAVES requests, so a DB
 * failure must degrade to "fetch everything" rather than kill the scrape of a
 * whole source. Same contract as `price-ask-state.ts`, whose header records
 * that a failure "merely re-asks DeepSeek, so it must never fail the scrape".
 * The failure is logged, never swallowed — a permanently failing lookup shows
 * up as a permanently full detail budget, which the exhaustion alert reports.
 */
export async function loadKnownOnSaleIds(source: string): Promise<Set<string>> {
  if (!onSaleColumnEnabled()) return new Set();

  try {
    return await readKnownOnSaleIds(source);
  } catch (err) {
    console.warn(
      `[on-sale-state] read failed for ${source} — falling back to fetching every detail:`,
      err instanceof Error ? err.message : String(err),
    );
    return new Set();
  }
}

async function readKnownOnSaleIds(source: string): Promise<Set<string>> {
  const ids = new Set<string>();
  // Rows RECEIVED, not distinct ids collected. Two reasons it must be its own
  // counter: a fixed `page * PAGE_SIZE` stride skips rows whenever the server
  // clamps below the stride, and `ids.size` under-counts as soon as one
  // source_id arrives on two pages (the Set absorbs it, the offset lands short,
  // and the loop re-reads — potentially stalling for all MAX_PAGES with nothing
  // unusual in the log).
  let received = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const offset = received;
    const { data, count, error } = await supabase
      .from("events")
      .select("source_id", { count: "exact" })
      .eq("source", source)
      .eq("status", "active")
      .not("on_sale_at", "is", null)
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) throw error;

    const batch = data ?? [];
    for (const row of batch) ids.add(row.source_id as string);
    received += batch.length;

    if (batch.length === 0) break;
    // Exhaustion is count-driven. `batch.length < PAGE_SIZE` cannot tell a
    // full-but-clamped page from a short final page — the heuristic that lost
    // 445 of 1,445 category keywords and 491 of 1,491 admin rows.
    if (count != null && received >= count) break;
    if (count == null && batch.length < PAGE_SIZE) break;
  }
  return ids;
}
