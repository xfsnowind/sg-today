import { describe, it, expect } from "vitest";
import {
  normalise,
  wordSet,
  jaccard,
  areDuplicates,
  stripVenueSuffix,
  canonicalUrl,
  whyApart,
} from "../../src/lib/dedup/dedup-utils.js";

describe("normalise", () => {
  it("lowercases and removes punctuation", () => {
    expect(normalise("Hello, World!")).toBe("hello world");
  });

  it("collapses multiple spaces", () => {
    expect(normalise("  foo   bar  ")).toBe("foo bar");
  });

  it("removes special characters", () => {
    expect(normalise("Guns N' Roses — Live!")).toBe("guns n roses live");
  });

  it("handles HTML entities", () => {
    expect(normalise("Art & Music")).toBe("art music");
  });
});

describe("wordSet", () => {
  it("splits into words and removes stop words", () => {
    const ws = wordSet("the art of music and dance");
    expect(ws.has("art")).toBe(true);
    expect(ws.has("music")).toBe(true);
    expect(ws.has("dance")).toBe(true);
    expect(ws.has("the")).toBe(false);
    expect(ws.has("of")).toBe(false);
    expect(ws.has("and")).toBe(false);
  });

  it("removes single-char words", () => {
    const ws = wordSet("a b cd ef");
    expect(ws.has("a")).toBe(false);
    expect(ws.has("b")).toBe(false);
    expect(ws.has("cd")).toBe(true);
    expect(ws.has("ef")).toBe(true);
  });

  it("returns empty set for empty string", () => {
    expect(wordSet("").size).toBe(0);
  });
});

describe("jaccard", () => {
  it("returns 1 for identical sets", () => {
    const s = new Set(["a", "b", "c"]);
    expect(jaccard(s, s)).toBe(1);
  });

  it("returns 0 for disjoint sets", () => {
    const a = new Set(["a", "b"]);
    const b = new Set(["c", "d"]);
    expect(jaccard(a, b)).toBe(0);
  });

  it("returns 0.5 for half-overlapping sets", () => {
    const a = new Set(["a", "b"]);
    const b = new Set(["b", "c"]);
    // intersection=1 (b), union=3 (a,b,c) → 1/3
    expect(jaccard(a, b)).toBeCloseTo(1 / 3);
  });

  it("returns 1 for two empty sets", () => {
    expect(jaccard(new Set(), new Set())).toBe(1);
  });
});

describe("stripVenueSuffix", () => {
  it("strips '@ Venue' suffix", () => {
    expect(stripVenueSuffix("Event Name @ Tampines")).toBe("Event Name");
  });

  it("strips 'at Venue' suffix", () => {
    expect(stripVenueSuffix("Workshop at Novena CC")).toBe("Workshop");
  });

  it("returns unchanged when no suffix", () => {
    expect(stripVenueSuffix("Simple Event")).toBe("Simple Event");
  });

  it("strips multiple words after @", () => {
    expect(stripVenueSuffix("Concert @ The Esplanade Theatre")).toBe("Concert");
  });

  it("returns empty string for empty input", () => {
    expect(stripVenueSuffix("")).toBe("");
  });
});

describe("areDuplicates", () => {
  it("matches exact same title", () => {
    expect(areDuplicates("My Little Pony Exhibition", "My Little Pony Exhibition")).toBe(true);
  });

  it("matches case-insensitive", () => {
    expect(areDuplicates("JAZZ CONCERT AT ESPLANADE", "Jazz Concert at Esplanade")).toBe(true);
  });

  it("matches with punctuation differences", () => {
    expect(areDuplicates("Guns N' Roses World Tour 2026", "Guns N Roses World Tour 2026")).toBe(
      true,
    );
  });

  it("matches when one contains the other (long enough)", () => {
    expect(areDuplicates("Sakura at Gardens by the Bay 2026", "Sakura at Gardens by the Bay")).toBe(
      true,
    );
  });

  it("does not match short titles that differ even slightly", () => {
    // <3 words → requires exact normalized match
    expect(areDuplicates("Art Show", "Art Show 2026")).toBe(false);
  });

  it("matches short titles if exact after normalization", () => {
    expect(areDuplicates("Art Show!", "Art Show")).toBe(true);
  });

  it("does not match completely different events", () => {
    expect(areDuplicates("Jazz Concert at Esplanade", "Yoga Workshop at Marina Bay")).toBe(false);
  });

  it("does not match short titles that differ", () => {
    expect(areDuplicates("Art Show", "Music Show")).toBe(false);
  });

  it("matches high Jaccard similarity", () => {
    expect(
      areDuplicates(
        "Singapore International Jazz Festival 2026",
        "Singapore International Jazz Festival",
      ),
    ).toBe(true);
  });

  it("does not match low similarity", () => {
    expect(
      areDuplicates(
        "Singapore International Jazz Festival",
        "Singapore International Food Festival",
      ),
    ).toBe(false);
  });

  it("requires 3+ words for Jaccard comparison", () => {
    // Short titles fall back to exact match
    expect(areDuplicates("Cool Cats", "Cool Dogs")).toBe(false);
  });

  it("matches same-series events with different venue suffix", () => {
    expect(
      areDuplicates(
        "This Is Home - Voice & Keyboard Playing For Beginners @ Tampines Plaza 2",
        "This Is Home - Voice & Keyboard Playing For Beginners @ Velocity Novena Square",
      ),
    ).toBe(true);
  });

  it("matches events with 'at' venue suffix", () => {
    expect(
      areDuplicates("Batik Painting Workshop at Marina Bay", "Batik Painting Workshop at Sentosa"),
    ).toBe(true);
  });

  it("does not match short titles with @ suffix", () => {
    expect(areDuplicates("Event @ A", "Event @ B")).toBe(false);
  });

  // Titles of the 2026-12 catalogue, unless a case says otherwise.
  describe("titles that are not all in Latin letters (#781)", () => {
    const sameEvent = (a: string, b: string) => {
      expect(areDuplicates(b, a)).toBe(areDuplicates(a, b));
      return areDuplicates(a, b);
    };

    it.each([
      [
        "the label of a series in English",
        "随笔南洋读书会导读《老子论：从无到有》| Read Chinese",
        "亲子故事会 | Read Chinese",
      ],
      ["a year", "导读《中途爆胎》 | WBD2026", "导读《甘于平凡的勇气》 | WBD2026"],
      ["nothing", "陪你看报纸", "华语策展人导览 | 我画故我在 —— 林子平特展"],
      ["a short name that is part of the longer one (made up)", "回响", "时光回响"],
      [
        "the label of a series, before two Tamil names",
        "Tamil Storytelling: கொக்கரக்கோ",
        "Tamil Storytelling: கதைப்போம்! களிப்போம்!",
      ],
    ])("two events that share only %s", (_what, a, b) => {
      expect(sameEvent(a, b)).toBe(false);
    });

    it.each([
      [
        "the same names in both, and a place in one",
        "He Xiangning: Ink & Intent | 何香凝：画就丹青凭寄意 at National Gallery Singapore",
        "He Xiangning: Ink & Intent | 何香凝：画就丹青凭寄意",
      ],
      ["a longer and a shorter Chinese name", "Odes to Heroes 英雄赞歌", "英歌 Odes to Heroes"],
      [
        "both languages in one listing and English in the other (made up)",
        "A Gift of Calligraphy 一笔书法献给你",
        "A Gift of Calligraphy",
      ],
      ["other punctuation (made up)", "《小王子》导读", "导读：小王子"],
    ])("one event, with %s", (_what, a, b) => {
      expect(sameEvent(a, b)).toBe(true);
    });

    it("reads a letter with an accent as the letter (made up)", () => {
      expect(sameEvent("Café Olé!", "Cafe Ole")).toBe(true);
      expect(sameEvent("Cafe\u0301 Ole\u0301", "Café Olé")).toBe(true);
    });
  });
});

// Two rows of different sources whose titles `areDuplicates` accepts. The titles
// and times are real rows of the 2026-12 catalogue unless a case says otherwise.
describe("whyApart (#728)", () => {
  type Row = [source: string, title: string, start?: string];
  const listing = ([source, title, start = "2026-12-31T13:00:00+00:00"]: Row) => ({
    source,
    title,
    start_time: start,
  });
  const apart = (a: Row, b: Row) => {
    const [x, y] = [listing(a), listing(b)];
    // The order in which dedup meets the two rows must not matter.
    expect(whyApart(y, x)).toBe(whyApart(x, y));
    return whyApart(x, y);
  };

  it.each<[string, Row, Row]>([
    [
      "a venue's own event and one whose title names another place",
      ["esplanade", "Countdown to 2027"],
      ["eventbrite", "Countdown to 2027 at Canopy Changi Village!"],
    ],
    [
      "two titles that name different places",
      ["sentosa", "BTS THE CITY ARIRANG @ AltitudeX"],
      ["mandai", "BTS THE CITY ARIRANG at the Mandai Wildlife Reserve"],
    ],
    [
      "a place that shares only a word with the venue",
      ["gbtb", "June School Holiday Programmes"],
      ["nparks", "June School Holiday Programmes at the Singapore Botanic Gardens"],
    ],
    [
      "a community event at the same minute as a venue's own",
      ["gbtb", "International Day of Yoga"],
      ["onepa", "Cashew International Day Of YOGA - Sunday, 21st June 2026"],
    ],
    [
      "two venues with one title (made up)",
      ["esplanade", "Christmas Light Show"],
      ["gbtb", "Christmas Light Show"],
    ],
    [
      "the National Gallery and another museum (made up)",
      ["natgallery", "When Art Meets Nature"],
      ["visitsg", "When Art Meets Nature at ArtScience Museum"],
    ],
    [
      "the zoo and another park (made up)",
      ["mandai", "Meet Our Pango-pup!"],
      ["visitsg", "Meet Our Pango-pup! at Jurong Lake Gardens"],
    ],
    [
      "the Sports Hub and another stadium (made up)",
      ["sportshub", "Lion City Cup Finals"],
      ["sistic", "Lion City Cup Finals @ Bishan Stadium"],
    ],
  ])("different places: %s", (_, a, b) => {
    expect(apart(a, b)).toBe("different places");
  });

  it.each<[string, Row, Row]>([
    [
      "the title names the venue the other source is",
      ["natgallery", "When Art Meets Nature"],
      ["visitsg", "When Art Meets Nature at National Gallery"],
    ],
    [
      "the title names a part of that venue",
      ["mandai", "Meet Our Pango-pup!"],
      ["visitsg", "Meet Our Pango-pup! at Night Safari"],
    ],
    [
      "the title names an attraction at that venue",
      ["sentosa", "llumination’s Minions & Monsters Summer"],
      ["visitsg", "Illumination’s Minions & Monsters Summer at Universal Studios Singapore"],
    ],
    [
      "the venue names a hall, the other source the venue (made up)",
      ["sentosa", "BTS THE CITY ARIRANG @ AltitudeX"],
      ["visitsg", "BTS THE CITY ARIRANG at Sentosa"],
    ],
    [
      "the title calls the venue by its short name (made up)",
      ["gbtb", "Christmas Wonderland Night Market"],
      ["eventbrite", "Christmas Wonderland Night Market @ GBTB"],
    ],
    [
      "an `at` that is part of the name of the event",
      ["esplanade", "An Evening of Qawwali: At the Feet of the Beloved"],
      [
        "sistic",
        "Esplanade Presents | Tapestry An Evening of Qawwali: At the Feet of the Beloved Rizwan-Muazzam Qawwali (Pakistan)",
      ],
    ],
    [
      "one place under a shorter and a longer name (made up pair)",
      ["sistic", "This Is Home - Guitar Playing For Beginners @ Velocity Novena Square"],
      ["eventbrite", "This Is Home - Guitar Playing For Beginners @ Novena Square"],
    ],
    [
      "an aggregator that leaves the place out (made up pair)",
      ["luma", "Jazz Night with the Trio"],
      ["meetup", "Jazz Night with the Trio @ Blu Jazz Cafe"],
    ],
    [
      "no place in either title",
      ["gbtb", "Christmas Wonderland", "2026-11-26T16:00:00+00:00"],
      ["visitsg", "Christmas Wonderland", "2026-11-27T00:00:00+00:00"],
    ],
    [
      "a place that has no Latin letters (made up pair)",
      ["esplanade", "Aunty Henn Talkshow Happy Go Hell"],
      ["sistic", "Aunty Henn Talkshow Happy Go Hell @ 滨海艺术中心"],
    ],
  ])("one event: %s", (_, a, b) => {
    expect(apart(a, b)).toBeNull();
  });

  it.each<[string, Row, Row]>([
    [
      "a neighbourhood party and the page about the festival",
      ["visitsg", "Mid Autumn Festival", "2026-09-25T00:00:00+00:00"],
      ["onepa", "Pasir Ris Elias CC Mid-Autumn Festival 2026", "2026-09-25T11:00:00+00:00"],
    ],
    [
      "the same, with nothing but the festival as its title",
      ["visitsg", "Mid Autumn Festival", "2026-09-25T00:00:00+00:00"],
      ["onepa", "Mid-Autumn Festival", "2026-09-25T11:00:00+00:00"],
    ],
    [
      "a residents' outing that meets before the show",
      ["sistic", "英歌 Odes to Heroes", "2026-09-19T06:30:00+00:00"],
      ["onepa", "Odes to Heroes 英雄赞歌", "2026-09-19T04:45:00+00:00"],
    ],
    [
      "a residents' outing whose title names the venue",
      [
        "gbtb",
        "Gardens by the Bay and Mediacorp National Day Concert 2026",
        "2026-08-02T11:45:00Z",
      ],
      ["onepa", "National Day Concert 2026 @ Gardens by the Bay", "2026-08-02T09:00:00Z"],
    ],
  ])("a community event with its own start: %s", (_, a, b) => {
    expect(apart(a, b)).toBe("community event with its own start");
  });

  it.each<[string, Row, Row]>([
    [
      "the library that hosts it lists it too",
      ["nlb", "Pasir Ris Central WEC Ladies Night: Book Club"],
      ["onepa", "Pasir Ris Central WEC Ladies Night: Book Club"],
    ],
    [
      "the park that hosts it lists it too",
      ["nparks", "Harmony in Bloom 2026"],
      ["onepa", "Harmony in Bloom 2026 - National Day Observance Ceremony"],
    ],
    [
      "the library names itself in its title (made up)",
      ["nlb", "Storytime with Grandma Tan at Pasir Ris Public Library"],
      ["onepa", "Storytime with Grandma Tan"],
    ],
  ])("one event that a community centre lists as well: %s", (_, a, b) => {
    expect(apart(a, b)).toBeNull();
  });
});

describe("canonicalUrl", () => {
  it("returns null for null/undefined/invalid input", () => {
    expect(canonicalUrl(null)).toBeNull();
    expect(canonicalUrl(undefined)).toBeNull();
    expect(canonicalUrl("")).toBeNull();
    expect(canonicalUrl("not a url")).toBeNull();
  });

  it("strips utm_* tracking params", () => {
    const a = canonicalUrl(
      "https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/tulipmania-2026.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=visitsg",
    );
    const b = canonicalUrl(
      "https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/tulipmania-2026.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=gbtb",
    );
    expect(a).toBe(b);
    expect(a).toBe(
      "https://gardensbythebay.com.sg/en/things-to-do/calendar-of-events/tulipmania-2026.html",
    );
  });

  it("strips fbclid / gclid / share params", () => {
    expect(canonicalUrl("https://example.com/foo?fbclid=abc")).toBe("https://example.com/foo");
    expect(canonicalUrl("https://example.com/foo?gclid=xyz&id=42")).toBe(
      "https://example.com/foo?id=42",
    );
    expect(canonicalUrl("https://example.com/foo?share=twitter&id=1")).toBe(
      "https://example.com/foo?id=1",
    );
  });

  it("preserves non-tracking query params", () => {
    expect(canonicalUrl("https://example.com/search?q=art&page=2")).toBe(
      "https://example.com/search?q=art&page=2",
    );
  });

  it("normalises host (lowercase + drops www) and trailing slash", () => {
    expect(canonicalUrl("https://WWW.Example.COM/foo/")).toBe("https://example.com/foo");
    expect(canonicalUrl("https://example.com/")).toBe("https://example.com/");
  });

  it("treats www and bare host as equal", () => {
    expect(canonicalUrl("https://www.gardensbythebay.com.sg/x")).toBe(
      canonicalUrl("https://gardensbythebay.com.sg/x"),
    );
  });
});
