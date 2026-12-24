/**
 * DeepSeek's answer to the prompt of `category-batch.ts`, read into one correction
 * per event. The answer is untrusted.
 */
import { CATEGORY_IDS, type CategoryId } from "@sg-today/types";

export interface CategoryFixResult {
  id: string;
  category: CategoryId[];
  /**
   * Shortest title phrase justifying the category, for reuse as a
   * `category_keywords` anchor. Verified as a real substring of the title by
   * `chooseAnchor` before it is persisted.
   */
  anchor: string | null;
}

export interface CategoryAnswer {
  results: CategoryFixResult[];
  /** How many entries the answer has, with the ones that are left out. */
  returned: number;
}

const isCategoryId = (value: unknown): value is CategoryId =>
  (CATEGORY_IDS as readonly unknown[]).includes(value);

/** Null for an entry without an id, or with a category that we do not have. */
function parseResult(raw: unknown): CategoryFixResult | null {
  const { id, category, anchor } = (raw ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || !id) return null;
  if (!Array.isArray(category) || category.length === 0 || !category.every(isCategoryId)) {
    return null;
  }
  return { id, category, anchor: typeof anchor === "string" ? anchor : null };
}

/** DeepSeek may return { results: [...] } or just [...]. Null when there is no list. */
export function parseCategoryAnswer(raw: unknown): CategoryAnswer | null {
  const entries = Array.isArray(raw) ? raw : (raw as { results?: unknown } | null)?.results;
  if (!Array.isArray(entries)) return null;
  return {
    results: entries.map(parseResult).filter((r) => r !== null),
    returned: entries.length,
  };
}
