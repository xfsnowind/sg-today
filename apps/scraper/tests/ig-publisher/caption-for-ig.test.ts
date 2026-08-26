/**
 * Instagram renders NO markdown, so `**bold**` reaches the feed as literal
 * asterisks.
 *
 * This is not hypothetical: the 2026-08-25 post on sgtodaysg still shows
 * `**Sisterhood of Speakers**` verbatim. It was published by hand, which is
 * exactly why the stripping belongs in code — the manual path forgot, and an
 * unattended path has nobody to notice.
 *
 * Verified against the same account: the 2026-08-26 reel, published through this
 * worker with stripping applied, has no asterisks.
 *
 * Only the API payload is normalised. `caption.md` keeps its markdown because
 * it is a reviewable source file, and other platforms may render it.
 */
import { describe, expect, it } from "vitest";
import { captionForInstagram } from "../../../../workers/ig-publisher/src/caption.js";

describe("captionForInstagram", () => {
  it("unwraps bold, keeping the words", () => {
    expect(captionForInstagram("🎨 **Artful Tale Makers** — a workshop")).toBe(
      "🎨 Artful Tale Makers — a workshop",
    );
  });

  it("unwraps italics written with single asterisks", () => {
    expect(captionForInstagram("go *now*")).toBe("go now");
  });

  it("unwraps underscore emphasis", () => {
    expect(captionForInstagram("__really__ good and _fine_")).toBe("really good and fine");
  });

  it("keeps a lone asterisk that is not emphasis", () => {
    // A bare `*` can be legitimate punctuation; only paired markers are markup.
    expect(captionForInstagram("2 * 3 = 6")).toBe("2 * 3 = 6");
  });

  it("keeps hashtags and emoji untouched", () => {
    const s = "See it 🎹 #SGToday #SGFamily";
    expect(captionForInstagram(s)).toBe(s);
  });

  it("preserves paragraph breaks, which carry the layout", () => {
    expect(captionForInstagram("one\n\ntwo")).toBe("one\n\ntwo");
  });

  it("unwraps a markdown link to text + bare url", () => {
    // A `[text](url)` would otherwise print its brackets and parens.
    expect(captionForInstagram("[sgtoday](https://sgtoday.sg)")).toBe("sgtoday https://sgtoday.sg");
  });

  it("leaves already-clean text alone", () => {
    const s = "Your family calendar sorted — 9 picks 🎬";
    expect(captionForInstagram(s)).toBe(s);
  });

  it("trims trailing whitespace without eating internal blank lines", () => {
    expect(captionForInstagram("a\n\nb   \n\n")).toBe("a\n\nb");
  });
});
