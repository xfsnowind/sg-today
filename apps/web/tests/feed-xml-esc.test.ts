import { describe, it, expect } from "vitest";
import { escapeXml } from "@/lib/escape-html";

// Round-9 L9-1: RSS is XML 1.0, which forbids C0 control chars even when
// escaped. A scraped title/description can carry a decoded control byte (e.g. a
// source emitting `&#7;` → BEL) that flows into the feed via escapeXml(); it
// must drop those so strict parsers don't reject the document. \t \n \r stay valid.
describe("escapeXml control-char stripping (L9-1, used by feed.xml)", () => {
  it("strips XML-forbidden C0 control chars", () => {
    const out = escapeXml("Concert\x07 at\x00 venue\x1f");
    expect(out).toBe("Concert at venue");
  });

  it("keeps tab / newline / carriage-return (valid in XML)", () => {
    expect(escapeXml("a\tb\nc\rd")).toBe("a\tb\nc\rd");
  });

  it("escapes the five XML entities with &apos; for the apostrophe", () => {
    expect(escapeXml(`<a href="x">&'`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&apos;");
  });
});
