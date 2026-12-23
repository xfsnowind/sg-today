import { describe, it, expect } from "vitest";
import {
  normalise,
  wordSet,
  jaccard,
  areDuplicates,
  stripVenueSuffix,
  canonicalUrl,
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
