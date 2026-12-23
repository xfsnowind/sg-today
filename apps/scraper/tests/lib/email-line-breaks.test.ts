/**
 * A scraped value can hold a line break: most `raw_date_text` of gbtb does, and
 * many Meetup titles. The HTML part shows lists as tables and prints only the
 * counters as text. A break ended the list early there, so the rest of the
 * value and every row after it were printed a second time (#570).
 */
import { describe, expect, it } from "vitest";
import type { ScrapeDigest } from "../../src/lib/digest/report.js";
import { renderDigest } from "./render-digest.js";

const times = (html: string, text: string) => html.split(text).length - 1;

const BREAKS = ["One\nmore", "One\n\n  more", "One\n- more"];

const LISTS: Array<[string, (first: string) => Partial<ScrapeDigest>]> = [
  [
    "needs review",
    (first) => ({
      date: {
        autoResolved: [],
        needsReview: [first, "Row two", "Row three"].map((rawText) => ({
          title: "Raw",
          source: "gbtb",
          rawText,
          confidence: 40,
        })),
        rulesSaved: 0,
      },
    }),
  ],
  [
    "auto-resolved",
    (first) => ({
      date: {
        autoResolved: [first, "Row two", "Row three"].map((title) => ({
          title,
          source: "meetup",
          time: "2027-01-08T19:30:00+08:00",
          ruleSaved: false,
        })),
        needsReview: [],
        rulesSaved: 0,
      },
    }),
  ],
  [
    "category",
    (first) => ({
      category: {
        fixed: [first, "Row two", "Row three"].map((title) => ({
          title,
          source: "meetup",
          oldCategory: ["music"],
          newCategory: ["arts"],
        })),
        rulesSaved: 0,
      },
    }),
  ],
];

describe("a line break in a value of the HTML digest", () => {
  for (const [list, digest] of LISTS) {
    it.each(BREAKS)(`${list}: every row is there once, after %j`, async (first) => {
      const { html } = (await renderDigest({ digest: digest(first) }))!;
      expect([times(html, "more"), times(html, "Row two"), times(html, "Row three")]).toEqual([
        1, 1, 1,
      ]);
    });
  }

  it("a line that reads like a list heading hides nothing after it", async () => {
    const { html } = (await renderDigest({
      digest: {
        health: {
          structureWarnings: [
            { source: "gbtb", selector: "h1", detail: "gone", sample: "a\nTokens by source:\n- b" },
            { source: "sistic", selector: "h2", detail: "gone too" },
          ],
        },
      },
    }))!;
    expect(html).toContain("- b");
    expect(html).toContain("expected: h2");
  });
});
