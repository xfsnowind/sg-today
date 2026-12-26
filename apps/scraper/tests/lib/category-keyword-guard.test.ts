/**
 * Write-side admission guard for learned `category_keywords` anchors.
 *
 * A noise-only anchor (bare year, acronym fragment, month name) carries no
 * category signal, and since a Step 0 hit skips the hardcoded block ENTIRELY it
 * REPLACES a classification the hardcoded rules would have got right. Word
 * boundaries can't help — `"2026"` IS a whole word. Only the reusable rule is
 * withheld; the DeepSeek correction to `events.category` still lands.
 */
import { describe, it, expect } from "vitest";

import {
  isUsableCategoryKeyword,
  buildKeywordRules,
} from "../../src/lib/category/category-anchor.js";

describe("isUsableCategoryKeyword", () => {
  it("rejects a bare year — the production rule that mislabelled 3,247 events", () => {
    expect(isUsableCategoryKeyword("2026")).toBe(false);
  });

  it("rejects a bare date-like number run", () => {
    expect(isUsableCategoryKeyword("20260606")).toBe(false);
    expect(isUsableCategoryKeyword("220626")).toBe(false);
  });

  it("rejects short acronym fragments seen in production", () => {
    for (const kw of ["co", "m3", "sv", "aac", "wec", "bwc", "dfc", "eae", "hug"]) {
      expect(isUsableCategoryKeyword(kw), kw).toBe(false);
    }
  });

  it("rejects a bare month or weekday, with or without a year", () => {
    for (const kw of ["may", "july", "july'26", "sept 2026", "tuesday", "sat"]) {
      expect(isUsableCategoryKeyword(kw), kw).toBe(false);
    }
  });

  it("rejects an anchor with nothing alphanumeric", () => {
    expect(isUsableCategoryKeyword("---")).toBe(false);
    expect(isUsableCategoryKeyword("")).toBe(false);
    expect(isUsableCategoryKeyword("   ")).toBe(false);
  });

  it("accepts a real title that merely CONTAINS a year", () => {
    // Pinned by an existing test — must not regress.
    expect(isUsableCategoryKeyword("coldplay world tour 2026")).toBe(true);
  });

  it("accepts ordinary multi-word anchors", () => {
    for (const kw of [
      "toastmasters public speaking club",
      "morning exercise",
      "durian party",
      "tai chi class",
    ]) {
      expect(isUsableCategoryKeyword(kw), kw).toBe(true);
    }
  });

  it("accepts a single word of 4+ characters", () => {
    expect(isUsableCategoryKeyword("zumba")).toBe(true);
    expect(isUsableCategoryKeyword("jomfest")).toBe(true);
  });

  it("accepts a short CJK anchor — codepoints, not the ASCII length floor", () => {
    // A 4-char ASCII floor would drop real Chinese anchors of 2-3 characters.
    expect(isUsableCategoryKeyword("陪你看报纸")).toBe(true);
    expect(isUsableCategoryKeyword("音乐会")).toBe(true);
  });

  it("accepts an anchor whose length comes from letters plus punctuation", () => {
    expect(isUsableCategoryKeyword("k!dz fest")).toBe(true);
  });
});

describe("buildKeywordRules admission", () => {
  it("emits no rule when the title reduces to a bare year", () => {
    const rules = buildKeywordRules({ title: "2026", source: "onepa" }, ["sports"]);
    expect(rules).toEqual([]);
  });

  it("emits no rule for a short acronym title", () => {
    const rules = buildKeywordRules({ title: "WEC", source: "onepa" }, ["food"]);
    expect(rules).toEqual([]);
  });

  it("still emits a rule when a real title ends in a year", () => {
    const rules = buildKeywordRules({ title: "Coldplay World Tour 2026", source: "sistic" }, [
      "music",
    ]);
    expect(rules).toHaveLength(1);
    expect(rules[0].keyword).toBe("coldplay world tour 2026");
  });
});

/**
 * #796 — most onePA titles open with the organiser, so the anchor was often only
 * a community club or a residents' network. "nee soon" -> workshops decided 400
 * stored events, and a karaoke session in Nee Soon was no longer `music`.
 */
describe("an anchor that only names the organiser (#796)", () => {
  const learned = (
    title: string,
    description: string | null,
    modelAnchor: string | null = null,
    source = "onepa",
  ) =>
    buildKeywordRules({ title, source, description }, ["family"], modelAnchor).map(
      (rule) => rule.keyword,
    );

  it.each<[string, string, string | null]>([
    ["[Zhenghua CSN] Zhenghua Football Holiday Camp - June 2026", "(Zhenghua CC)", "Zhenghua"],
    ["Nee Soon Central CC MAEC Malam Goyang Riang", "A night. (Nee Soon Central CC)", "Nee Soon"],
    ["Punggol Gems RN - Egg Boiling Activity", "(Punggol Gems RN)", null],
    ["St George's - Trip to Mandai Rainforest Wild", "(St George's RN)", null],
    // Written with the initials of the name.
    ["BGRN - Cardio Dance 13 June", "(Telok Blangah 'Blangah Garden' RN)", null],
    ["BEZ6 - Mid-Autumn Busking 2026", "(Bishan East Zone 6 RN)", null],
    ["BRP Crest RN - The Sheng Siong Show", "(Bedok Reservoir-Punggol Crest RN)", null],
    // An event without a summary (#405).
    ["Zhenghua CC - Rummy O", "📍 Dance Studio (Zhenghua CC)", null],
    ["Zhenghua CC - Rummy O", "📍 Zhenghua CC, MPH", null],
    ["Zhenghua CC - Rummy O", "📍 Zhenghua CC MPH (Level 2)", null],
    // The place stands in front of a summary (#853).
    ["Zhenghua CC - Rummy O", "📍 Dance Studio (Zhenghua CC) — A night. (Zhenghua CC)", null],
    // Cut inside the label of the organiser, who is not the club of the event.
    ["[Limbang - SMP] Simplified Physical Yoga Exercise", "(Stagmont Park RN)", null],
  ])("learns nothing from %j %j", (title, description, modelAnchor) => {
    expect(learned(title, description, modelAnchor)).toEqual([]);
  });

  it("learns the activity of the same organiser", () => {
    const organiser = "(Punggol Gems RN)";
    expect(
      learned("Punggol Gems RN - Yakult Factory Tour", organiser, "Yakult Factory Tour"),
    ).toEqual(["yakult factory tour"]);
    expect(learned("SWRN RUMMY-O 25 JUN 26", "(Selegie-Waterloo RN)", "SWRN RUMMY")).toEqual([
      "swrn rummy",
    ]);
  });

  it("does not take the room for the organiser", () => {
    expect(
      learned("Dance Studio Open Day", "📍 Dance Studio (Tampines CC)", "Dance Studio"),
    ).toEqual(["dance studio"]);
  });

  it("takes neither the place nor the text for the organiser (#853)", () => {
    const description = "📍 Dance Studio (Admiralty CSN) — Come to our open day. (Admiralty CSN)";
    expect(learned("Dance Studio Open Day", description, "Dance Studio")).toEqual(["dance studio"]);
  });

  it("learns a name when the event does not say who runs it", () => {
    expect(learned("Punggol Gems RN - Egg Boiling Activity", null)).toEqual(["punggol gems rn"]);
  });

  it("learns the name of an attraction from another source", () => {
    const museum = "Lee Kong Chian Natural History Museum";
    expect(learned(museum, museum, null, "sistic")).toEqual([museum.toLowerCase()]);
  });

  it("learns a series of another source that is cut inside its label", () => {
    const title = "[Social Event for the Young @ Heart] Karaoke Social Mixer";
    expect(learned(title, null, null, "meetup")).toEqual(["[social event for the young"]);
  });
});
