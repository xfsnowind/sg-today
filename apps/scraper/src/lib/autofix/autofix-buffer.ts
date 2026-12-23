/**
 * Process-wide buffer of inline-autofix outputs, drained per-scraper-group
 * by `buildPerGroupDigest()` so the email digest reflects what actually
 * happened during the scrape.
 *
 * Mirrors the `lib/deepseek/deepseek-stats.ts` shape: each helper records on
 * success, the orchestrator snapshots + resets between groups. Counters
 * are NOT persisted across process restarts — the in-memory state is
 * what each cron job sees.
 *
 * Why a buffer instead of return values: `applyDateAutoFix` /
 * `applyPriceAutoFix` / `runCategoryFix` are called from many sites
 * (per-source scrapers, `upsertEvents`, end-of-group `flushAll`).
 * Threading return values through every call site would require
 * touching > 10 files; a per-process buffer keeps each helper's
 * signature stable.
 */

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
