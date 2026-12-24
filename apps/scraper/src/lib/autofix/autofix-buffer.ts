/**
 * Process-wide buffer of inline-autofix outputs, drained once per scrape by
 * `runSources` (`lib/run/run-sources.ts`) so the email digest reflects what
 * actually happened during it. Each helper records on success. Counters are
 * NOT persisted across process restarts.
 *
 * Why a buffer instead of return values: `applyDateAutoFix` /
 * `applyPriceAutoFix` / `runCategoryFix` are called from many sites
 * (per-source scrapers, `upsertEvents`, end-of-scrape `flushAll`).
 * Threading return values through every call site would require
 * touching > 10 files; a per-process buffer keeps each helper's
 * signature stable.
 */

import type { ScraperEvent } from "@sg-today/types";
import type {
  AutoResolvedItem,
  CategoryFixItem,
  NeedsReviewItem,
  PriceFixItem,
} from "../digest/report.js";

export interface AutoFixSnapshot {
  totalProcessed: number;
  date: {
    autoResolved: AutoResolvedItem[];
    needsReview: NeedsReviewItem[];
    rulesSaved: number;
  };
  category: {
    fixed: CategoryFixItem[];
    rulesSaved: number;
  };
  price: {
    fixed: PriceFixItem[];
    rulesSaved: number;
  };
}

function emptyState(): AutoFixSnapshot {
  return {
    totalProcessed: 0,
    date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
    category: { fixed: [], rulesSaved: 0 },
    price: { fixed: [], rulesSaved: 0 },
  };
}

let state: AutoFixSnapshot = emptyState();

export function recordTotalProcessed(n: number): void {
  state.totalProcessed += n;
}

export function recordDateAutoResolved(item: AutoResolvedItem): void {
  state.date.autoResolved.push(item);
  if (item.ruleSaved) state.date.rulesSaved++;
}

export function recordDateNeedsReview(item: NeedsReviewItem): void {
  state.date.needsReview.push(item);
}

/**
 * Take back the review that this run asked for of an event the operator has already
 * confirmed: its row stays `confirmed`, so /admin/review does not list it, and the
 * digest would count an event to review that is not there. An item has no id; two with
 * the same title and date text say the same, so either one goes.
 */
export function withdrawDateReview(
  event: Pick<ScraperEvent, "source" | "title" | "raw_date_text">,
): void {
  const { needsReview } = state.date;
  const at = needsReview.findIndex(
    (item) =>
      item.source === event.source &&
      item.title === event.title &&
      item.rawText === event.raw_date_text,
  );
  if (at !== -1) needsReview.splice(at, 1);
}

export function recordCategoryFix(item: CategoryFixItem): void {
  state.category.fixed.push(item);
  if (item.ruleSaved) state.category.rulesSaved++;
}

export function recordPriceFix(item: PriceFixItem): void {
  state.price.fixed.push(item);
  if (item.ruleSaved) state.price.rulesSaved++;
}

export function getAutoFixSnapshot(): AutoFixSnapshot {
  return {
    totalProcessed: state.totalProcessed,
    date: {
      autoResolved: state.date.autoResolved.map((x) => ({ ...x })),
      needsReview: state.date.needsReview.map((x) => ({ ...x })),
      rulesSaved: state.date.rulesSaved,
    },
    category: {
      fixed: state.category.fixed.map((x) => ({ ...x })),
      rulesSaved: state.category.rulesSaved,
    },
    price: {
      fixed: state.price.fixed.map((x) => ({
        ...x,
        oldPrice: { ...x.oldPrice },
        newPrice: { ...x.newPrice },
      })),
      rulesSaved: state.price.rulesSaved,
    },
  };
}

export function resetAutoFixBuffer(): void {
  state = emptyState();
}

export function drainAutoFix(): AutoFixSnapshot {
  const snap = getAutoFixSnapshot();
  resetAutoFixBuffer();
  return snap;
}
