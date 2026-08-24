import { describe, it, expect } from "vitest";
import { categoryTitleKey } from "../../src/lib/category-title-key.js";

describe("categoryTitleKey", () => {
  it("collapses the daily-republished eventbrite venue ads onto one key", () => {
    // Real prod rows: same listing re-published daily with a NEW source_id, so
    // the (source, source_id) cache key could never hit and we re-paid nightly.
    const a = "Function Room Rental Singapore (KOKOMO Beach Club & Sentosa)";
    const b = "Function Room Rental Singapore (KOKOMO Beach Club & Sentosa)";
    expect(categoryTitleKey(a)).toBe(categoryTitleKey(b));
    expect(categoryTitleKey(a)).toBeTruthy();
  });

  it("strips the date stamps that make onepa titles 97.8% unique", () => {
    // These are the same weekly programme; only the stamped date differs.
    expect(categoryTitleKey("WVRN Karaoke IG (29 Jun 2026)")).toBe(
      categoryTitleKey("WVRN Karaoke IG (9 Jul 2026)"),
    );
    expect(categoryTitleKey("Karaoke Session - 1/7/2026 (Weekday Afternoon)")).toBe(
      categoryTitleKey("Karaoke Session - 9/7/2026 (Weekday Afternoon)"),
    );
    expect(categoryTitleKey("TOA PAYOH EAST ZONE 4 RN - BLK 17 BBQ PIT  [ 25-08-2026 ]")).toBe(
      categoryTitleKey("TOA PAYOH EAST ZONE 4 RN - BLK 17 BBQ PIT  [ 11-09-2026 ]"),
    );
  });

  it("is case- and punctuation-insensitive and collapses whitespace", () => {
    expect(categoryTitleKey("Jazz   Night!!")).toBe(categoryTitleKey("jazz night"));
  });

  it("keeps genuinely different events apart", () => {
    expect(categoryTitleKey("Jazz Night at Esplanade")).not.toBe(
      categoryTitleKey("Rock Night at Esplanade"),
    );
    // Differing venue must not be collapsed — same programme name, different place.
    expect(categoryTitleKey("Karaoke Session Marsiling Zone 3 RN")).not.toBe(
      categoryTitleKey("Karaoke Session Nee Soon Central Zone 2 RN"),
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
    expect(categoryTitleKey("Mayfair Gardens Open House")).toBeTruthy();
    expect(categoryTitleKey("Mayfair Gardens Open House")).toContain("mayfair");
  });
});
