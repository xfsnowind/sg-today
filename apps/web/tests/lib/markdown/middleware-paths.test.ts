import { describe, it, expect } from "vitest";
import { isMarkdownSupportedPath, markdownRewriteTarget } from "@/lib/markdown/paths";

describe("isMarkdownSupportedPath", () => {
  it("supports the root path", () => {
    expect(isMarkdownSupportedPath("/")).toBe(true);
  });

  it("supports the static pages we render", () => {
    expect(isMarkdownSupportedPath("/about")).toBe(true);
    expect(isMarkdownSupportedPath("/faq")).toBe(true);
    expect(isMarkdownSupportedPath("/contact")).toBe(true);
    expect(isMarkdownSupportedPath("/privacy")).toBe(true);
    expect(isMarkdownSupportedPath("/exhibitions")).toBe(true);
  });

  it("supports /events/{date} and /events/{date}/{category}", () => {
    expect(isMarkdownSupportedPath("/events/today")).toBe(true);
    expect(isMarkdownSupportedPath("/events/weekend")).toBe(true);
    expect(isMarkdownSupportedPath("/events/next-week")).toBe(true);
    expect(isMarkdownSupportedPath("/events/today/music")).toBe(true);
    expect(isMarkdownSupportedPath("/events/weekend/family")).toBe(true);
  });

  it("rejects unknown date or category segments", () => {
    expect(isMarkdownSupportedPath("/events/yesterweek")).toBe(false);
    expect(isMarkdownSupportedPath("/events/today/bogus")).toBe(false);
    expect(isMarkdownSupportedPath("/events/today/music/extra")).toBe(false);
  });

  it("tolerates a single trailing slash", () => {
    expect(isMarkdownSupportedPath("/about/")).toBe(true);
    expect(isMarkdownSupportedPath("/events/today/")).toBe(true);
  });

  it("rejects internal / unrelated paths", () => {
    expect(isMarkdownSupportedPath("/admin")).toBe(false);
    expect(isMarkdownSupportedPath("/api/contact")).toBe(false);
    expect(isMarkdownSupportedPath("/api/md/about")).toBe(false);
    expect(isMarkdownSupportedPath("/feedback")).toBe(false);
    expect(isMarkdownSupportedPath("/random")).toBe(false);
    expect(isMarkdownSupportedPath("/llms.txt")).toBe(false);
  });
});

describe("markdownRewriteTarget", () => {
  it("maps / to /api/md", () => {
    expect(markdownRewriteTarget("/")).toBe("/api/md");
  });

  it("maps /about to /api/md/about", () => {
    expect(markdownRewriteTarget("/about")).toBe("/api/md/about");
  });

  it("strips trailing slashes before prepending /api/md", () => {
    expect(markdownRewriteTarget("/about/")).toBe("/api/md/about");
    expect(markdownRewriteTarget("/events/today/")).toBe("/api/md/events/today");
  });

  it("preserves multi-segment paths", () => {
    expect(markdownRewriteTarget("/events/today/music")).toBe("/api/md/events/today/music");
  });
});
