import { describe, it, expect } from "vitest";
import { categoryTitleKey } from "../../src/lib/category/category-title-key.js";

/**
 * The key is stored in `deepseek_category_cache.title_key`, so its exact text
 * is part of the contract: a key that changes shape stops matching every row
 * already cached. Each case pins the key itself, not only that two titles agree.
 */
describe("categoryTitleKey", () => {
  it("collapses the daily-republished eventbrite venue ads onto one key", () => {
    // Real prod rows: same listing re-published daily with a NEW source_id, so
    // the (source, source_id) cache key could never hit and we re-paid nightly.
    // The re-published copies differ in case, spacing, punctuation and the
    // parenthesised venue blurb.
    const variants = [
      "Function Room Rental Singapore (KOKOMO Beach Club & Sentosa)",
      "FUNCTION ROOM RENTAL SINGAPORE (Kokomo Beach Club, Sentosa)",
      "Function Room Rental  Singapore",
      "Function Room Rental — Singapore!",
    ];
    expect(variants.map(categoryTitleKey)).toEqual(
      variants.map(() => "function room rental singapore"),
    );
  });

  it("strips the date stamps that make onepa titles 97.8% unique", () => {
    // These are the same weekly programme; only the stamped date differs.
    expect(categoryTitleKey("WVRN Karaoke IG (29 Jun 2026)")).toBe("wvrn karaoke ig");
    expect(categoryTitleKey("WVRN Karaoke IG (9 Jul 2026)")).toBe("wvrn karaoke ig");
    expect(categoryTitleKey("Karaoke Session - 1/7/2026 (Weekday Afternoon)")).toBe(
      "karaoke session",
    );
    expect(categoryTitleKey("Karaoke Session - 9/7/2026 (Weekday Afternoon)")).toBe(
      "karaoke session",
    );
    expect(categoryTitleKey("TOA PAYOH EAST ZONE 4 RN - BLK 17 BBQ PIT  [ 25-08-2026 ]")).toBe(
      "toa payoh east zone 4 rn blk 17 bbq pit",
    );
    expect(categoryTitleKey("TOA PAYOH EAST ZONE 4 RN - BLK 17 BBQ PIT  [ 11-09-2026 ]")).toBe(
      "toa payoh east zone 4 rn blk 17 bbq pit",
    );
  });

  it("is case- and punctuation-insensitive and collapses whitespace", () => {
    expect(categoryTitleKey("Jazz   Night!!")).toBe("jazz night");
    expect(categoryTitleKey("jazz night")).toBe("jazz night");
  });

  it("keeps genuinely different events apart", () => {
    expect(categoryTitleKey("Jazz Night at Esplanade")).toBe("jazz night at esplanade");
    expect(categoryTitleKey("Rock Night at Esplanade")).toBe("rock night at esplanade");
    // Differing venue must not be collapsed — same programme name, different place.
    expect(categoryTitleKey("Karaoke Session Marsiling Zone 3 RN")).toBe(
      "karaoke session marsiling zone 3 rn",
    );
    expect(categoryTitleKey("Karaoke Session Nee Soon Central Zone 2 RN")).toBe(
      "karaoke session nee soon central zone 2 rn",
    );
  });

  it("returns null when nothing meaningful survives normalisation", () => {
    // A title that is ONLY a date/number must not become a shared key — every
    // such event would collide onto one cache row and serve each other's answer.
    expect(categoryTitleKey("2026")).toBeNull();
    expect(categoryTitleKey("[ 25-08-2026 ]")).toBeNull();
    expect(categoryTitleKey("   ")).toBeNull();
    expect(categoryTitleKey("")).toBeNull();
  });

  it("requires enough signal to be worth keying on", () => {
    // Very short residues are too generic to safely share an answer.
    expect(categoryTitleKey("Run")).toBeNull();
    expect(categoryTitleKey("A B")).toBeNull();
  });

  it("does not strip month words that are part of a real name", () => {
    // "May" here is a month token adjacent to no day number; the guard is that
    // a bare month word alone must not empty out a real title.
    expect(categoryTitleKey("Mayfair Gardens Open House")).toBe("mayfair gardens open house");
  });
});
