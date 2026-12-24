/**
 * `chunkCategoryBatches` is the shared chunking used by BOTH batching paths —
 * `runCategoryFix` (standalone) and `category-fix-buffer.ts` (inline).
 *
 * CHANGED 2026-11-14: it replaces `partitionAnchorBatches`, which split events
 * into homogeneous short / long anchor lanes. With thinking disabled on the
 * category call the anchor task costs ~12 output tokens per event, so the split
 * only added calls. See `category-buffer-lanes.test.ts` for the history.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/category/category-keyword-cache.js", () => ({
  clearCategoryKeywordCache: vi.fn(),
}));

import { ANCHOR_WORD_LIMIT, needsAnchorSuggestion } from "../../src/lib/category/category-anchor.js";
import { chunkCategoryBatches } from "../../src/lib/category/category-batch.js";

const SHORT = "Morning Exercise";
const LONG = "Make Friends At The International Culture Exchange";

describe("needsAnchorSuggestion", () => {
  it(`is false at exactly ${ANCHOR_WORD_LIMIT} words — already specific enough`, () => {
    expect(needsAnchorSuggestion("Kids Craft Workshop")).toBe(false);
  });

  it("is true above the limit", () => {
    expect(needsAnchorSuggestion("Kids Craft Workshop For Beginners")).toBe(true);
  });

  it("measures the anchor, not the raw title", () => {
    // The venue suffix is stripped before counting, so this is 3 words, not 6.
    expect(needsAnchorSuggestion("Kids Craft Workshop @ Bishan Community Club")).toBe(false);
  });

  it("counts a hyphenated compound as ONE word now that the strip is fixed", () => {
    // Before the hyphen fix this anchor was "off" — still short, but for the
    // wrong reason. Now it is "off-the-beaten-track hike": 2 words, short.
    expect(needsAnchorSuggestion("Off-the-Beaten-Track Hike")).toBe(false);
  });
});

describe("chunkCategoryBatches", () => {
  const ev = (id: string, title: string) => ({ id, title });

  it("chunks in arrival order to the batch size, mixing anchor kinds", () => {
    const events = Array.from({ length: 46 }, (_, i) => ev(`e${i}`, i % 2 ? SHORT : LONG));
    const groups = chunkCategoryBatches(events, 20);
    expect(groups.map((g) => g.batch.length)).toEqual([20, 20, 6]);
    expect(groups.flatMap((g) => g.batch.map((e) => e.id))).toEqual(events.map((e) => e.id));
  });

  it("asks for anchors in a chunk when any event in it needs one", () => {
    const [g] = chunkCategoryBatches([ev("s1", SHORT), ev("l1", LONG), ev("s2", SHORT)], 20);
    expect(g.learnAnchor).toBe(true);
  });

  it("omits the anchor task in a chunk where no event needs one", () => {
    const [g] = chunkCategoryBatches([ev("s1", SHORT), ev("s2", SHORT)], 20);
    expect(g.learnAnchor).toBe(false);
  });

  it("flags each chunk on its own events", () => {
    const events = [...Array.from({ length: 20 }, (_, i) => ev(`s${i}`, SHORT)), ev("l0", LONG)];
    expect(chunkCategoryBatches(events, 20).map((g) => g.learnAnchor)).toEqual([false, true]);
  });

  it("returns nothing for an empty input", () => {
    expect(chunkCategoryBatches([], 20)).toEqual([]);
  });
});
