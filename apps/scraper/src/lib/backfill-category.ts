import { categorizeEvent } from "./categorize.js";

/** The columns a backfill needs to recompute an event's category. */
export interface BackfillRow {
  id: string;
  title: string;
  description: string | null;
  source: string;
  category: string[] | null;
  is_free: boolean | null;
  price_min: number | null;
  price_max: number | null;
  review_status: string | null;
}

export interface CategoryDelta {
  id: string;
  title: string;
  source: string;
  before: string[];
  after: string[];
  added: string[];
}

/** DB keyword rule shape, mirroring `categorizeEvent`'s optional parameter. */
interface KeywordRule {
  keyword: string;
  category: string;
  source: string | null;
  match_scope: "title" | "description" | "both";
  priority: number;
}

/**
 * Recompute one row's category and return the delta, or null when nothing
 * changes.
 *
 * ADD-ONLY: the recomputed list is merged into the existing one rather than
 * replacing it. A pure recompute would silently DROP any category the current
 * keyword table no longer produces — including every DeepSeek correction and
 * admin edit not backed by a `category_keywords` row — turning a backfill into
 * data loss. `upsertEvents` can afford to replace because it runs with the
 * source's fresh payload; a backfill cannot.
 *
 * `review_status === "confirmed"` rows are skipped entirely: an admin has
 * validated those by hand, and the same suppression already guards the
 * DeepSeek category cache in `upsertEvents`.
 */
export function computeCategoryDelta(
  row: BackfillRow,
  dbKeywords: KeywordRule[] = [],
): CategoryDelta | null {
  if (row.review_status === "confirmed") return null;

  const before = row.category ?? [];

  // Mirror upsertEvents: a price > 0 overrides an optimistic is_free flag, and
  // the recompute must see the corrected value or it re-derives "free".
  const hasPrices =
    (row.price_min != null && row.price_min > 0) || (row.price_max != null && row.price_max > 0);
  const isFree = hasPrices ? false : (row.is_free ?? false);

  const recomputed = categorizeEvent(
    row.title,
    row.description,
    isFree,
    row.source,
    row.price_min,
    row.price_max,
    dbKeywords,
  );

  const added = recomputed.filter((c) => !before.includes(c));
  if (added.length === 0) return null;

  // "others" is the no-keyword-matched fallback, so ADDING it to a row that
  // already carries a real category would be a downgrade dressed up as a gain.
  const meaningful = added.filter((c) => c !== "others" || before.length === 0);
  if (meaningful.length === 0) return null;

  return {
    id: row.id,
    title: row.title,
    source: row.source,
    before,
    after: [...before, ...meaningful],
    added: meaningful,
  };
}

/**
 * Restrict a delta set to rows gaining specific categories.
 *
 * Lets the backfill run narrowly ("only add `tech`") instead of applying every
 * drift the keyword table has accumulated since each row was last upserted —
 * that broader change deserves its own deliberate run, not a side effect.
 */
export function filterDeltasByCategory(deltas: CategoryDelta[], only: string[]): CategoryDelta[] {
  if (only.length === 0) return deltas;
  const wanted = new Set(only);
  return deltas.flatMap((d) => {
    const added = d.added.filter((c) => wanted.has(c));
    if (added.length === 0) return [];
    return [{ ...d, added, after: [...d.before, ...added] }];
  });
}
