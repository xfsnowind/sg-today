import { describe, it, expect } from "vitest";
import {
  decodeEntities,
  htmlToText,
  resolveUrl,
  slugFromUrl,
  stripHtmlTags,
} from "../../src/lib/fetch/html-utils.js";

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

describe("decodeEntities (#636)", () => {
  it.each([
    ["the five of XML", "&lt;a&gt; &amp; &quot;b&quot; &apos;c&apos;", `<a> & "b" 'c'`],
    [
      "decimal and hexadecimal",
      "Big Sister&#39;s &#x27;&#X27; Rockestra&#174;",
      "Big Sister's '' Rockestra®",
    ],
    [
      "quotes and dashes",
      "&lsquo;a&rsquo; &ldquo;b&rdquo; 4&ndash;6 &mdash; &hellip;",
      "‘a’ “b” 4–6 — …",
    ],
    ["spaces, as a plain one", "a&nbsp;b&ensp;c&thinsp;d&#160;e", "a b c d e"],
    ["signs", "&bull; &middot; &trade; &reg; &times;", "• · ™ ® ×"],
    [
      "accented letters, in either case",
      "caf&eacute; &Eacute;cole P&aacute;n &uuml; &ecirc; &ccedil;",
      "café École Pán ü ê ç",
    ],
  ])("reads %s", (_what, text, decoded) => {
    expect(decodeEntities(text)).toBe(decoded);
  });

  it("decodes once: a text about an entity keeps it", () => {
    expect(decodeEntities("&amp;lt;b&amp;gt; &amp;#39; &#38;amp;")).toBe("&lt;b&gt; &#39; &amp;");
  });

  it.each([
    ["an unknown name", "&bogus; &constructor;"],
    ["no semicolon, as in a url", "?a=1&copy=2&lt"],
    ["a bare ampersand", "R&B; Arts & Crafts"],
    ["a code that is no character", "&#0; &#7; &#xD800; &#x110000; &#9999999;"],
  ])("leaves %s as it is", (_what, text) => {
    expect(decodeEntities(text)).toBe(text);
  });
});

describe("htmlToText (#636)", () => {
  it("drops the tags, then decodes, then joins the spaces", () => {
    expect(htmlToText("<p>About&nbsp;the&nbsp; <b>Event</b></p>\n<p>we&#39;ll&nbsp;</p>")).toBe(
      "About the Event we'll",
    );
  });

  it("keeps an escaped tag as text", () => {
    expect(htmlToText("Use &lt;b&gt; here")).toBe("Use <b> here");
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
