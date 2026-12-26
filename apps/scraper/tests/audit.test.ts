import { describe, it, expect } from "vitest";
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
});
