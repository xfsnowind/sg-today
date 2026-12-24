import { describe, it, expect } from "vitest";
import { escapeXml, safeFilename } from "@/lib/escape-html";

// L2 (round-3): the feedback route passed the uploaded File.name straight to
// Resend as the attachment filename. A user-controlled name can carry path
// separators, control chars, or an RTL-override (U+202E) to disguise the
// extension in the admin inbox. safeFilename reduces it to a bare basename.
describe("safeFilename (L2)", () => {
  it("strips directory components, keeping the basename", () => {
    expect(safeFilename("../../etc/passwd")).toBe("passwd");
    expect(safeFilename("C:\\Windows\\evil.exe")).toBe("evil.exe");
  });

  it("removes control characters and bidi overrides but keeps spaces", () => {
    expect(safeFilename("invoice‮gpj.exe")).toBe("invoicegpj.exe");
    expect(safeFilename("a b\tc.pdf")).toBe("a bc.pdf");
  });

  it("caps the length", () => {
    expect(safeFilename("x".repeat(300) + ".pdf").length).toBeLessThanOrEqual(255);
  });

  it("falls back to a placeholder when nothing safe remains", () => {
    expect(safeFilename("")).toBe("attachment");
    expect(safeFilename("/////")).toBe("attachment");
  });

  it("leaves an ordinary filename untouched", () => {
    expect(safeFilename("screenshot 2026-07-12.png")).toBe("screenshot 2026-07-12.png");
  });
});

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
