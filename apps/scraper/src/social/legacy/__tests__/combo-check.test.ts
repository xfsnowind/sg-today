import { describe, it, expect } from "vitest";
import { checkCombos, rawIndexFor } from "../combo-check.js";

const land = { w: 1200, h: 800 };
const port = { w: 600, h: 1000 };

describe("checkCombos", () => {
  it("passes a pairing the library carries for its photo", () => {
    const [v] = checkCombos(
      [{ title: "a", photo_treatment: "P01-flat", style_example: "S03-quiet-grid" }],
      [land],
    );
    expect(v.status).toBe("ok");
  });
  it("refuses the four pairings whose geometry cannot meet, with the library's reason", () => {
    const [v] = checkCombos(
      [
        {
          title: "a",
          photo_treatment: "P06-stacked-dual-tone",
          style_example: "S05-mega-letter-frame",
        },
      ],
      [land],
    );
    expect(v.status).toBe("refused");
    expect(v.reason).toMatch(/P06/);
  });
  it("flags P11 on a landscape source and accepts it on a portrait one", () => {
    const picks = [
      { title: "a", photo_treatment: "P11-left-right", style_example: "S09-collage-strips" },
      { title: "b", photo_treatment: "P11-left-right", style_example: "S09-collage-strips" },
    ];
    const [a, b] = checkCombos(picks, [land, port]);
    expect(a.status).toBe("unsuited");
    expect(a.reason).toContain("1200x800");
    expect(b.status).toBe("ok");
  });
  it("without a photo, only the type-led styles pass", () => {
    const picks = [
      { title: "a", photo_treatment: "P10-centered", style_example: "S13-industrial-top-text" },
      { title: "b", photo_treatment: "P01-flat", style_example: "S09-collage-strips" },
    ];
    const [a, b] = checkCombos(picks, [null, null]);
    expect(a.status).toBe("ok");
    expect(b.status).toBe("no-photo-style");
  });
  it("reports an event whose pick was never written", () => {
    const [v] = checkCombos([{ title: "a" }], [land]);
    expect(v.status).toBe("unpicked");
    expect(v.slug).toBe("?|?");
  });
});

describe("rawIndexFor", () => {
  it("matches the raw photo by title, in download order", () => {
    expect(rawIndexFor("b", ["a", "b", "c"], 0)).toBe(2);
  });
  it("falls back to the publish index only when the title is unknown", () => {
    expect(rawIndexFor("zzz", ["a", "b"], 4)).toBe(5);
  });
});
