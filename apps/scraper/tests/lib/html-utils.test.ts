import { describe, it, expect } from "vitest";
import { stripHtmlTags, resolveUrl, slugFromUrl } from "../../src/lib/fetch/html-utils.js";

describe("stripHtmlTags", () => {
  it("removes HTML tags", () => {
    expect(stripHtmlTags("<p>Hello <b>World</b></p>")).toBe("Hello World");
  });

  it("collapses whitespace", () => {
    expect(stripHtmlTags("<p>  foo  </p>  <p>  bar  </p>")).toBe("foo bar");
  });

  it("handles empty string", () => {
    expect(stripHtmlTags("")).toBe("");
  });

  it("handles text without tags", () => {
    expect(stripHtmlTags("plain text")).toBe("plain text");
  });
});

describe("resolveUrl", () => {
  it("returns absolute URL as-is", () => {
    expect(resolveUrl("https://example.com/path", "https://base.com")).toBe(
      "https://example.com/path",
    );
  });

  it("prepends base URL to relative path", () => {
    expect(resolveUrl("/events/123", "https://base.com")).toBe("https://base.com/events/123");
  });

  it("adds slash for relative path without leading slash", () => {
    expect(resolveUrl("events/123", "https://base.com")).toBe("https://base.com/events/123");
  });

  it("returns empty for empty href", () => {
    expect(resolveUrl("", "https://base.com")).toBe("");
  });
});

describe("slugFromUrl", () => {
  it("extracts slug from URL path", () => {
    expect(slugFromUrl("https://example.com/events/my-event", "fallback")).toBe("my-event");
  });

  it("falls back to title-based slug", () => {
    expect(slugFromUrl(null, "My Great Event!")).toBe("my-great-event");
  });

  it("truncates long slugs", () => {
    const long = "a".repeat(200);
    expect(slugFromUrl(null, long).length).toBeLessThanOrEqual(120);
  });

  it("handles relative URL", () => {
    expect(slugFromUrl("/events/cool-event", "fallback")).toBe("cool-event");
  });

  it("falls back to title-based slug when URL parsing throws", () => {
    // http:// prefix means slugFromUrl won't prepend https://example.com
    // but the bracket syntax makes new URL() throw "Invalid URL"
    expect(slugFromUrl("http://[invalid", "My Fallback Title")).toBe("my-fallback-title");
  });
});
