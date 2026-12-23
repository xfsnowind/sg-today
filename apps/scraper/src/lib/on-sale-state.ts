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
 * detail requests rather than DeepSeek tokens, but the shape is identical.
 *
 * ⚠️ MEASURED ON PRODUCTION 2026-09-03: on SISTIC this gate currently saves
 * ZERO requests, and that is not a bug in this function. SISTIC's listing API
 * returns date RANGES with no clock time at all (`"Mon, 01 Sep - Mon, 28 Sep
 * 2026"`), so the in-memory `start_time` built from it is always a midnight /
 * early-morning placeholder and `needsTimeEnrichment` is true for
 * essentially EVERY event. Time enrichment therefore already selects the whole
 * catalogue, and this gate is a strict subset of it — two consecutive runs both
 * issued 330 detail requests with 319 release times already stored.
 *
 * The gate is kept because it is the correct mechanism and it is what makes the
 * behaviour cheap for any source whose listing DOES carry a time. Making it
 * actually bite on SISTIC means narrowing `needsTimeEnrichment`'s reach, which
 * is a MODIFY of a rule that has guarded two real date bugs — tracked as
 * follow-up work on #60, not smuggled in here.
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
import { recordStructureWarning } from "./structure-warnings.js";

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
 * The failure goes to the digest as a database warning, because nothing else
 * shows it: fetching every detail of a few hundred events stays far below
 * MAX_DETAIL_FETCHES, so the budget alert never fires (#447).
 */
export async function loadKnownOnSaleIds(source: string): Promise<Set<string>> {
  if (!onSaleColumnEnabled()) return new Set();

  try {
    return await readKnownOnSaleIds(source);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(
      `[on-sale-state] read failed for ${source} — falling back to fetching every detail:`,
      message,
    );
    recordStructureWarning({
      source,
      selector: "on-sale-state stored release times read",
      detail: "stored release times not read, so this run fetches every event's detail page",
      sample: message,
      kind: "database",
    });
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
    const { data, count, error, status } = await supabase
      .from("events")
      .select("source_id", { count: "exact" })
      .eq("source", source)
      .eq("status", "active")
      .not("on_sale_at", "is", null)
      // A stable order, or a row can come back on two pages (#466).
      .order("id")
      .range(offset, offset + PAGE_SIZE - 1);

    // A plain object, not an Error, and its message is "" when the answer had no body.
    if (error) throw new Error(error.message || `HTTP ${status}`);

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
