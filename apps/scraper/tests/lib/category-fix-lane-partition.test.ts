/**
 * `partitionAnchorBatches` is the shared split used by BOTH batching paths —
 * `runCategoryFix` (standalone) and `category-fix-buffer.ts` (inline). Without it
 * the standalone path would still send mixed batches and pay the full
 * anchor-reasoning cost for every event in them.
 *
 * See `category-buffer-lanes.test.ts` for the API measurements behind the split.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/category-keyword-cache.js", () => ({
  clearCategoryKeywordCache: vi.fn(),
}));

import {
  ANCHOR_WORD_LIMIT,
  needsAnchorSuggestion,
  partitionAnchorBatches,
} from "../../src/lib/category-fix.js";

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

describe("partitionAnchorBatches", () => {
  const ev = (id: string, title: string) => ({ id, title });

  it("never mixes lanes inside a batch", () => {
    const events = [
      ev("s1", SHORT),
      ev("l1", LONG),
      ev("s2", SHORT),
      ev("l2", LONG),
      ev("s3", SHORT),
    ];
    for (const { batch, learnAnchor } of partitionAnchorBatches(events, 20)) {
      expect(batch.every((e) => needsAnchorSuggestion(e.title) === learnAnchor)).toBe(true);
    }
  });

  it("flags each batch to match its lane", () => {
    const groups = partitionAnchorBatches([ev("s1", SHORT), ev("l1", LONG)], 20);
    const shortGroup = groups.find((g) => g.batch[0].id === "s1");
    const longGroup = groups.find((g) => g.batch[0].id === "l1");
    expect(shortGroup?.learnAnchor).toBe(false);
    expect(longGroup?.learnAnchor).toBe(true);
  });

  it("chunks each lane to the batch size independently", () => {
    const events = [
      ...Array.from({ length: 25 }, (_, i) => ev(`s${i}`, SHORT)),
      ...Array.from({ length: 21 }, (_, i) => ev(`l${i}`, LONG)),
    ];
    const groups = partitionAnchorBatches(events, 20);
    const sizes = groups.map((g) => `${g.learnAnchor ? "long" : "short"}:${g.batch.length}`).sort();
    // short 25 -> 20 + 5; long 21 -> 20 + 1
    expect(sizes).toEqual(["long:1", "long:20", "short:20", "short:5"]);
  });

  it("loses no events", () => {
    const events = [
      ...Array.from({ length: 13 }, (_, i) => ev(`s${i}`, SHORT)),
      ...Array.from({ length: 9 }, (_, i) => ev(`l${i}`, LONG)),
    ];
    const ids = partitionAnchorBatches(events, 20).flatMap((g) => g.batch.map((e) => e.id));
    expect(ids).toHaveLength(22);
    expect(new Set(ids).size).toBe(22);
  });

  it("returns nothing for an empty input", () => {
    expect(partitionAnchorBatches([], 20)).toEqual([]);
  });

  it("emits only the short lane when nothing needs an anchor", () => {
    const groups = partitionAnchorBatches([ev("s1", SHORT)], 20);
    expect(groups).toHaveLength(1);
    expect(groups[0].learnAnchor).toBe(false);
  });
});
