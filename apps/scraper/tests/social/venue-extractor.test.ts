import { describe, it, expect } from "vitest";
import { extractVenueFromDescription } from "../../src/social/event-facts.js";

describe("extractVenueFromDescription", () => {
  describe("sistic", () => {
    it("returns the short single-line description as the venue", () => {
      expect(extractVenueFromDescription("sistic", "Esplanade Concert Hall")).toBe(
        "Esplanade Concert Hall",
      );
    });

    it("handles addresses with commas and unit numbers", () => {
      expect(
        extractVenueFromDescription(
          "sistic",
          "Drama Centre Theatre, National Library 100 Victoria St, #03-01, Singapore 188064",
        ),
      ).toBe("Drama Centre Theatre, National Library 100 Victoria St, #03-01, Singapore 188064");
    });

    it("returns the first line when multi-line", () => {
      expect(extractVenueFromDescription("sistic", "Esplanade\nConcert Hall")).toBe("Esplanade");
    });

    it("rejects prose with sentence punctuation", () => {
      expect(
        extractVenueFromDescription(
          "sistic",
          "Join us for an unforgettable concert. Tickets selling fast.",
        ),
      ).toBeNull();
    });

    it("rejects long paragraphs", () => {
      const long = "x".repeat(200);
      expect(extractVenueFromDescription("sistic", long)).toBeNull();
    });
  });

  describe("sportshub", () => {
    it("captures the venue from trailing parens", () => {
      expect(
        extractVenueFromDescription(
          "sportshub",
          "K-pop powerhouse IVE has officially launched their second world tour. (Singapore Indoor Stadium)",
        ),
      ).toBe("Singapore Indoor Stadium");
    });

    it("ignores leading parens earlier in the text", () => {
      expect(
        extractVenueFromDescription(
          "sportshub",
          "IVE (ANYUJIN, GAEUL, REI) has officially launched their second world tour. (Singapore Indoor Stadium)",
        ),
      ).toBe("Singapore Indoor Stadium");
    });

    it("returns null when there is no trailing parens", () => {
      expect(
        extractVenueFromDescription("sportshub", "Labels do not matter but people do."),
      ).toBeNull();
    });
  });

  describe("onepa", () => {
    it("captures the CC name from trailing parens", () => {
      expect(
        extractVenueFromDescription(
          "onepa",
          "DIY, Beat, Sync, and Fun Workshop 280426 (Radin Mas CC)",
        ),
      ).toBe("Radin Mas CC");
    });

    it("reads the venue of an event without a summary (#405)", () => {
      expect(extractVenueFromDescription("onepa", "📍 Kampong Ubi CC")).toBe("Kampong Ubi CC");
    });

    it("reads a venue whose own name has brackets or a hyphen", () => {
      expect(extractVenueFromDescription("onepa", "📍 Our Tampines Hub (Festive Arts)")).toBe(
        "Our Tampines Hub (Festive Arts)",
      );
      expect(extractVenueFromDescription("onepa", "📍 Punggol-Coral RC")).toBe("Punggol-Coral RC");
    });

    it("reads the place in front of a summary, not the club behind it (#853)", () => {
      expect(
        extractVenueFromDescription(
          "onepa",
          "📍 Westwood Bowl (The Frontier CC) — Come and bowl. (The Frontier CC)",
        ),
      ).toBe("Westwood Bowl (The Frontier CC)");
    });

    it("still reads the bracketed form that stored rows keep until the next scrape", () => {
      expect(extractVenueFromDescription("onepa", "(Kampong Ubi CC)")).toBe("Kampong Ubi CC");
    });
  });

  describe("nlb", () => {
    it('captures the library name from "📍 Venue —" pattern', () => {
      expect(
        extractVenueFromDescription(
          "nlb",
          "📍 Harbourfront Library — Stay informed and stay safe.",
        ),
      ).toBe("Harbourfront Library");
    });

    it("handles multi-word library names", () => {
      expect(extractVenueFromDescription("nlb", "📍 Geylang East Library — 重要通知 请注意")).toBe(
        "Geylang East Library",
      );
    });

    it("returns null when the marker is missing", () => {
      expect(extractVenueFromDescription("nlb", "Stay informed and stay safe.")).toBeNull();
    });
  });

  describe("non-venue sources", () => {
    it.each([
      [
        "eventbrite",
        "Sail into sunset with your dog on Singapore's only dog-friendly luxury dinner cruise.",
      ],
      ["esplanade", "Pixar Magic in Music"],
      [
        "natgallery",
        "Explore the life and legacy of Tchang Ju Chi in this hands-on speculative fiction workshop",
      ],
      ["gbtb", ""],
      [null, "Some text"],
      ["unknown-source", "Some text"],
    ])("returns null for source=%s", (source, desc) => {
      expect(extractVenueFromDescription(source, desc)).toBeNull();
    });
  });

  describe("edge cases", () => {
    it("returns null for null/undefined description", () => {
      expect(extractVenueFromDescription("sistic", null)).toBeNull();
      expect(extractVenueFromDescription("sistic", undefined)).toBeNull();
    });

    it("returns null for empty/whitespace description", () => {
      expect(extractVenueFromDescription("sistic", "")).toBeNull();
      expect(extractVenueFromDescription("sistic", "   \n  ")).toBeNull();
    });
  });
});
