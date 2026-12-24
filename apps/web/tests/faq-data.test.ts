import { describe, it, expect, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/faq",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/faq",
  useRouter: () => ({ replace: vi.fn() }),
  Link: "a",
}));

import { findFaqItem } from "@/app/[locale]/faq/faq-data";
import { FAQ_SECTIONS } from "@/app/[locale]/faq/faq-data.en";

describe("FAQ_SECTIONS", () => {
  it("has three top-level sections: visitors, publishers, partners", () => {
    const ids = FAQ_SECTIONS.map((s) => s.id);
    expect(ids).toEqual(expect.arrayContaining(["visitors", "publishers", "partners"]));
  });

  it("each section has at least 3 items", () => {
    for (const s of FAQ_SECTIONS) {
      expect(s.items.length).toBeGreaterThanOrEqual(3);
    }
  });

  it("all item ids are unique across all sections (used as URL anchors)", () => {
    const allIds = FAQ_SECTIONS.flatMap((s) => s.items.map((i) => i.id));
    expect(new Set(allIds).size).toBe(allIds.length);
  });

  it("each item has non-empty question and answer", () => {
    for (const s of FAQ_SECTIONS) {
      for (const i of s.items) {
        expect(i.id).toMatch(/^[a-z0-9-]+$/);
        expect(i.question.trim().length).toBeGreaterThan(5);
        // answer can be a string or ReactNode — at minimum non-null
        expect(i.answer).toBeTruthy();
      }
    }
  });

  it("publishers section contains a takedown question", () => {
    const publishers = FAQ_SECTIONS.find((s) => s.id === "publishers")!;
    const takedown = publishers.items.find((i) =>
      /takedown|remove|cease/i.test(i.question + " " + i.id),
    );
    expect(takedown).toBeDefined();
  });

  it("FAQ text avoids explicit scraper / scraping / robots.txt language", () => {
    // Visitor-facing FAQ should describe what we deliver, not how the
    // backend works. Regression guard: any new copy that re-introduces
    // "scrape" / "scraper" / "scraping" / "robots.txt" fails this test.
    // We scan question + plainAnswer (JSX answers include React elements
    // with circular refs that can't be JSON.stringify'd).
    const allText = FAQ_SECTIONS.flatMap((s) =>
      s.items.map((i) => `${i.question} ${i.plainAnswer}`),
    )
      .join(" ")
      .toLowerCase();
    expect(allText).not.toMatch(/scrape|scraper|scraping|robots\.txt/);
  });
});

describe("findFaqItem", () => {
  it("finds an item by its id across all sections", () => {
    // Use the first item of the first section as a known anchor
    const first = FAQ_SECTIONS[0].items[0];
    const found = findFaqItem(FAQ_SECTIONS, first.id);
    expect(found?.id).toBe(first.id);
  });

  it("returns undefined for unknown ids", () => {
    expect(findFaqItem(FAQ_SECTIONS, "does-not-exist-xyz")).toBeUndefined();
  });
});
