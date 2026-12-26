import { describe, it, expect } from "vitest";
import { readAvailability } from "../../src/social/availability.js";
import { fixture, page } from "./_availability-page.js";

describe("readAvailability — National Gallery", () => {
  // 2026-11-01 batch: National Gallery's "Lim Tze Peng: A Singapore Story in Ink"
  // is shown at the Shanghai Art Museum; the row carries no venue, only the
  // page's JSON-LD names it.
  it("National Gallery: a JSON-LD location outside Singapore is gone", () => {
    const html = (name: string) =>
      `<script type="application/ld+json">{"@type":"ExhibitionEvent","location":{"@type":"Place","name":"${name}","address":{}}}</script>`;
    const url = "https://www.nationalgallery.sg/sg/en/exhibitions/x.html";
    expect(
      readAvailability(
        "natgallery",
        page(
          url,
          html(
            "Shanghai Art Museum, 161 Shangnan Road, Pudong New District, Shanghai, P. R. China",
          ),
        ),
      ),
    ).toEqual({
      state: "gone",
      reason:
        "overseas venue: Shanghai Art Museum, 161 Shangnan Road, Pudong New District, Shanghai, P. R. China",
    });
    expect(
      readAvailability("natgallery", page(url, html("National Gallery Singapore"))).state,
    ).toBe("open");
    expect(readAvailability("natgallery", page(url, "<html></html>")).state).toBe("open");
  });
});

// Pages fetched on 2026-11-06, the day Phase A ran for the 2026-11-08..14 batch.
describe("readAvailability — National Gallery, 2026-11-08 batch", () => {
  // Singapore Writers Festival on the family post: "Suitable For: Adults,
  // Visitors with accessibility needs, Students and Educators, Young Adults".
  it("National Gallery: the 'Suitable For' line is read as audiences", () => {
    const url = "https://www.nationalgallery.sg/sg/en/talks/x.html";
    expect(
      readAvailability(
        "natgallery",
        page(url, fixture("natgallery-adults-only-swf-2026-11-06.html")),
      ).audiences,
    ).toEqual([
      "Adults",
      "Visitors with accessibility needs",
      "Students and Educators",
      "Young Adults",
    ]);
    expect(
      readAvailability(
        "natgallery",
        page(url, fixture("natgallery-families-storymakers-2026-11-06.html")),
      ).audiences,
    ).toEqual(["Families"]);
  });
});
