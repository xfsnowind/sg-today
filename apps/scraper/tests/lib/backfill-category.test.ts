/**
 * Category backfill.
 *
 * `categorizeEvent` only runs inside `upsertEvents`, so a newly added category
 * reaches existing rows only when a source happens to re-upsert them — and never
 * for an event the source has already dropped from its listing. Adding `tech`
 * left 0 of 1,497 live events tagged, which is what this backfill exists to fix.
 */
import { describe, it, expect } from "vitest";
import {
  computeCategoryDelta,
  filterDeltasByCategory,
  type BackfillRow,
} from "../../src/lib/category/backfill-category.js";

function row(o: Partial<BackfillRow> = {}): BackfillRow {
  return {
    id: o.id ?? "id-1",
    title: o.title ?? "An Event",
    description: o.description ?? null,
    source: o.source ?? "meetup",
    // `in` rather than `??` so an explicit `null` or `[]` survives the default.
    category: "category" in o ? (o.category as string[] | null) : ["others"],
    is_free: o.is_free ?? false,
    price_min: o.price_min ?? null,
    price_max: o.price_max ?? null,
  };
}

describe("computeCategoryDelta", () => {
  it("adds tech to a tech event that predates the category", () => {
    const d = computeCategoryDelta(
      row({ title: "Python User Group Singapore Meet-up", category: ["others"] }),
    );
    expect(d?.added).toEqual(["tech"]);
    expect(d?.after).toContain("tech");
  });

  // The property that makes a backfill safe to run. A pure recompute would
  // replace the list and drop anything the current keyword table no longer
  // produces — every DeepSeek correction and admin edit without a backing
  // category_keywords row. That is data loss, not a backfill.
  it("never drops an existing category, even one the classifier no longer derives", () => {
    const d = computeCategoryDelta(
      row({
        title: "Python User Group Singapore Meet-up",
        // "food" is not derivable from this title — simulate a DeepSeek
        // correction or admin edit that must survive.
        category: ["others", "food"],
      }),
    );
    expect(d?.after).toContain("food");
    expect(d?.after).toContain("others");
    expect(d?.after).toContain("tech");
  });

  it("returns null when nothing new is derived", () => {
    expect(computeCategoryDelta(row({ title: "Morning Yoga Session", category: ["sports"] }))).toBe(
      null,
    );
  });

  // Until #402 it was skipped, though the operator confirms a time, never a category.
  it("adds to an event whose time the operator confirmed, like to any other", () => {
    const confirmed = {
      ...row({ title: "Python User Group Singapore Meet-up" }),
      review_status: "confirmed",
    };
    expect(computeCategoryDelta(confirmed)?.added).toEqual(["tech"]);
  });

  // "others" is the nothing-matched fallback. Adding it to a row that already
  // has a real category would be a downgrade disguised as an addition.
  it("does not add 'others' to a row that already has a real category", () => {
    const d = computeCategoryDelta(
      row({ title: "Some Unclassifiable Thing", category: ["music"] }),
    );
    expect(d).toBe(null);
  });

  it("still adds 'others' when the row has no categories at all", () => {
    const d = computeCategoryDelta(row({ title: "Some Unclassifiable Thing", category: [] }));
    expect(d?.added).toContain("others");
  });

  // Mirrors upsertEvents: a price > 0 beats an optimistic is_free flag, and the
  // recompute must see the corrected value or it re-derives "free".
  it("corrects is_free from price before recomputing", () => {
    const d = computeCategoryDelta(
      row({
        title: "AI Engineering Summit",
        category: ["others", "free"],
        is_free: true,
        price_min: 200,
        price_max: 400,
      }),
    );
    // free is not re-added (price wins), but it is not dropped either —
    // add-only means the caller decides about removals, not this function.
    expect(d?.added).not.toContain("free");
    expect(d?.after).toContain("free");
    expect(d?.added).toContain("tech");
  });

  it("handles a null category column", () => {
    const d = computeCategoryDelta(
      row({ title: "AWS Community Day Singapore 2026", category: null }),
    );
    expect(d?.before).toEqual([]);
    expect(d?.added).toContain("tech");
  });

  it("applies DB keyword rules like production does", () => {
    const d = computeCategoryDelta(row({ title: "Nasi Lemak Festival", category: ["others"] }), [
      {
        keyword: "nasi lemak",
        category: "food",
        source: null,
        match_scope: "both" as const,
        priority: 5,
      },
    ]);
    expect(d?.added).toContain("food");
  });

  it("applies a rule for one source to the rows of that source alone", () => {
    const rule = { keyword: "nasi lemak", category: "food", source: "meetup", priority: 5 };
    const rules = [{ ...rule, match_scope: "both" as const }];
    const added = (source: string) =>
      computeCategoryDelta(row({ title: "Nasi Lemak Morning", source }), rules)?.added;
    expect(added("meetup")).toEqual(["food"]);
    expect(added("luma")).toBeUndefined();
  });

  it("reads the description", () => {
    const d = computeCategoryDelta(row({ title: "An Evening Out", description: "A jazz concert" }));
    expect(d?.added).toEqual(["music"]);
  });
});

describe("filterDeltasByCategory", () => {
  const deltas = [
    {
      id: "1",
      title: "A",
      source: "s",
      before: ["others"],
      after: ["others", "tech"],
      added: ["tech"],
    },
    {
      id: "2",
      title: "B",
      source: "s",
      before: ["others"],
      after: ["others", "food"],
      added: ["food"],
    },
    {
      id: "3",
      title: "C",
      source: "s",
      before: ["others"],
      after: ["others", "tech", "food"],
      added: ["tech", "food"],
    },
  ];

  it("keeps only rows gaining a wanted category", () => {
    const out = filterDeltasByCategory(deltas, ["tech"]);
    expect(out.map((d) => d.id)).toEqual(["1", "3"]);
  });

  // Narrowing must also narrow the WRITE. Row 3 gains food too, but a
  // --only tech run must not smuggle that in.
  it("narrows the added/after lists, not just the row set", () => {
    const out = filterDeltasByCategory(deltas, ["tech"]);
    const three = out.find((d) => d.id === "3")!;
    expect(three.added).toEqual(["tech"]);
    expect(three.after).toEqual(["others", "tech"]);
  });

  it("passes everything through when no filter is given", () => {
    expect(filterDeltasByCategory(deltas, [])).toHaveLength(3);
  });
});
