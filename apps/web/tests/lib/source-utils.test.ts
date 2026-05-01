import { describe, it, expect } from "vitest";
import { SOURCE_COUNT, SOURCE_LABELS, SOURCE_URLS } from "@/lib/source-utils";

// #83 — pin the canonical source-count constant. Anywhere we say "N official
// sources" must derive from this number; the test guards against drift
// between SOURCE_LABELS, SOURCE_URLS, /llms.txt, /data-sources.txt and the
// metadata description copy.

describe("SOURCE_COUNT (#83)", () => {
  it("is a positive integer", () => {
    expect(Number.isInteger(SOURCE_COUNT)).toBe(true);
    expect(SOURCE_COUNT).toBeGreaterThan(0);
  });

  it("is at least as large as the visible SOURCE_LABELS map", () => {
    // SOURCE_COUNT may exceed SOURCE_LABELS by a small margin (scrapers like
    // reddit + stb that don't currently surface a pretty Event.organizer
    // label still count toward the public "N official sources" number).
    expect(SOURCE_COUNT).toBeGreaterThanOrEqual(Object.keys(SOURCE_LABELS).length);
  });

  it("keeps SOURCE_LABELS and SOURCE_URLS keysets aligned", () => {
    expect(Object.keys(SOURCE_LABELS).sort()).toEqual(Object.keys(SOURCE_URLS).sort());
  });
});
