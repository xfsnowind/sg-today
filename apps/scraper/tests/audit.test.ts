import { describe, it, expect } from "vitest";
import { partitionSources } from "../src/lib/partition.js";
import { JSON_LD_AUTHORITATIVE_SOURCES } from "../src/lib/jsonld/json-ld-authoritative-sources.js";

describe("audit", () => {
  describe("JSON_LD_AUTHORITATIVE_SOURCES", () => {
    // Sources whose dates come from structured JSON-LD / API payloads.
    // The autofix loop in runValidationAndAutoFix must skip these so that
    // a (correctly-stored) ISO end_time in the past does not trigger
    // DeepSeek to misread yearless raw_date_text prose into a future year.
    // See docs/audits/event/2026-06-21-fix-plan.md P1b.
    it("excludes natgallery from DeepSeek autofix", () => {
      expect(JSON_LD_AUTHORITATIVE_SOURCES).toContain("natgallery");
    });

    it("also excludes other JSON-LD / API-driven sources", () => {
      for (const src of ["heritage-museum", "luma", "sentosa", "mandai"]) {
        expect(JSON_LD_AUTHORITATIVE_SOURCES).toContain(src);
      }
    });
  });

  describe("partitionSources", () => {
    it("distributes sources into 3 balanced groups by greedy bin-packing", () => {
      const sources = [
        { source: "sistic", count: 313 },
        { source: "nlb", count: 182 },
        { source: "eventbrite", count: 179 },
        { source: "meetup", count: 135 },
        { source: "onepa", count: 58 },
        { source: "nparks", count: 49 },
        { source: "gbtb", count: 24 },
        { source: "visitsg", count: 24 },
        { source: "sportshub", count: 23 },
        { source: "mandai", count: 10 },
        { source: "natgallery", count: 6 },
        { source: "esplanade", count: 5 },
        { source: "sentosa", count: 4 },
        { source: "activesg", count: 3 },
      ];

      const groups = partitionSources(sources, 3);

      expect(groups).toHaveLength(3);

      // Every source appears exactly once
      const allSources = groups.flatMap((g) => g.sources);
      expect(allSources.sort()).toEqual(sources.map((s) => s.source).sort());

      // Groups are roughly balanced (no group > 40% of total)
      const total = sources.reduce((sum, s) => sum + s.count, 0);
      for (const group of groups) {
        expect(group.total).toBeLessThan(total * 0.4);
        expect(group.total).toBeGreaterThan(0);
      }
    });

    it("handles fewer sources than groups", () => {
      const sources = [
        { source: "sistic", count: 100 },
        { source: "nlb", count: 50 },
      ];

      const groups = partitionSources(sources, 3);

      const nonEmpty = groups.filter((g) => g.sources.length > 0);
      expect(nonEmpty.length).toBe(2);
    });

    it("handles single source", () => {
      const sources = [{ source: "sistic", count: 300 }];
      const groups = partitionSources(sources, 3);
      const nonEmpty = groups.filter((g) => g.sources.length > 0);
      expect(nonEmpty).toHaveLength(1);
      expect(nonEmpty[0].sources).toEqual(["sistic"]);
    });
  });
});
