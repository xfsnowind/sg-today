import { describe, it, expect } from "vitest";
import { CARD, MAX_ROWS, cardHtml, validateCards, type FbCard } from "../../src/social/fb-cards.js";

const card = (over: Partial<FbCard> = {}): FbCard => ({
  file: "card-1-events.png",
  bg: "#1b1030",
  fg: "#fdf3e7",
  accent: "#ff8a1f",
  kicker: "WHAT'S ON IN SINGAPORE",
  title: "Halloween weekend<br><em>31 Oct – 1 Nov</em>",
  rows: [["SAT 8PM", "Interstellar – Live", "The Star Theatre · $78–188"]],
  ...over,
});

describe("validateCards", () => {
  it("passes a well-formed card", () => {
    expect(validateCards([card()])).toEqual([]);
  });

  // Eight rows is what fits 1080×1350 at the type sizes week 1 settled on.
  it("fails a card with no rows or more than MAX_ROWS", () => {
    expect(validateCards([card({ rows: [] })])[0]).toMatch(/rows/);
    const many = Array.from(
      { length: MAX_ROWS + 1 },
      () => ["SAT", "x", "y"] as [string, string, string],
    );
    expect(validateCards([card({ rows: many })])[0]).toMatch(/rows/);
  });

  it("fails a bad file name, a duplicate file, or a non-hex colour", () => {
    expect(validateCards([card({ file: "events.png" })])[0]).toMatch(/file/);
    expect(validateCards([card(), card()])[0]).toMatch(/duplicate/);
    expect(validateCards([card({ bg: "navy" })])[0]).toMatch(/colour/);
  });

  it("fails a title with markup other than <br> and <em>", () => {
    expect(validateCards([card({ title: "<script>x</script>" })])[0]).toMatch(/title/);
  });
});

describe("cardHtml", () => {
  it("renders at the card canvas with the palette, kicker, title and every row", () => {
    const html = cardHtml(card(), "data:image/jpeg;base64,AA");
    expect(html).toContain(`width:${CARD.w}px;height:${CARD.h}px`);
    expect(html).toContain("background:#1b1030");
    expect(html).toContain("WHAT&#39;S ON IN SINGAPORE");
    expect(html).toContain("<em>31 Oct – 1 Nov</em>");
    expect(html).toContain("Interstellar – Live");
    expect(html).toContain("sgtoday.sg");
  });

  // Punggol Coast voted "No" to commercial posts: its card carries no brand.
  it("leaves the sgtoday.sg footer off an unbranded card", () => {
    const html = cardHtml(card({ unbranded: true }), "data:image/jpeg;base64,AA");
    expect(html).not.toContain("sgtoday.sg");
    expect(html).not.toContain('class="foot"');
  });

  it("escapes row text so an ampersand or angle bracket prints as written", () => {
    const html = cardHtml(card({ rows: [["SAT", "Face painting & <crafts>", "Siloso"]] }), "x");
    expect(html).toContain("Face painting &amp; &lt;crafts&gt;");
  });
});
