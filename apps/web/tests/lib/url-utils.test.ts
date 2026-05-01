import { describe, it, expect } from "vitest";
import {
  buildShareUrl,
  buildOutboundUrl,
  buildSocialOutboundUrl,
  stripQuery,
} from "@/lib/url-utils";

describe("buildShareUrl", () => {
  it("appends UTM params to source_url", () => {
    const url = buildShareUrl("https://www.eventbrite.sg/e/12345", "Test Event");
    const parsed = new URL(url);
    expect(parsed.searchParams.get("utm_source")).toBe("whatsapp_share");
    expect(parsed.searchParams.get("utm_medium")).toBe("social");
    expect(parsed.searchParams.get("utm_campaign")).toBe("share");
  });

  it("falls back to sgtoday.sg search URL when source_url is null", () => {
    const url = buildShareUrl(null, "Art Exhibition");
    expect(url).toContain("sgtoday.sg");
    expect(url).toContain("search=Art+Exhibition");
    const parsed = new URL(url);
    expect(parsed.searchParams.get("utm_source")).toBe("whatsapp_share");
  });

  it("preserves existing query params on source_url", () => {
    const url = buildShareUrl("https://example.com/event?ref=abc", "Test");
    const parsed = new URL(url);
    expect(parsed.searchParams.get("ref")).toBe("abc");
    expect(parsed.searchParams.get("utm_source")).toBe("whatsapp_share");
  });

  it("does not double-add UTM params if already present", () => {
    const url = buildShareUrl("https://example.com/event?utm_source=existing", "Test");
    const parsed = new URL(url);
    // Should overwrite with our UTM
    expect(parsed.searchParams.get("utm_source")).toBe("whatsapp_share");
  });

  it("handles empty string source_url as null (falls back)", () => {
    const url = buildShareUrl("", "Fallback Event");
    expect(url).toContain("sgtoday.sg");
    expect(url).toContain("search=Fallback+Event");
  });
});

describe("buildOutboundUrl", () => {
  it("stamps utm_source=sgtoday + utm_medium=event_card + utm_campaign=<source>", () => {
    const url = buildOutboundUrl("https://www.eventbrite.sg/e/12345", "eventbrite");
    const parsed = new URL(url);
    expect(parsed.searchParams.get("utm_source")).toBe("sgtoday");
    expect(parsed.searchParams.get("utm_medium")).toBe("event_card");
    expect(parsed.searchParams.get("utm_campaign")).toBe("eventbrite");
  });

  it("preserves existing query params on the outbound URL", () => {
    const url = buildOutboundUrl("https://example.com/event?ref=abc", "sistic");
    const parsed = new URL(url);
    expect(parsed.searchParams.get("ref")).toBe("abc");
    expect(parsed.searchParams.get("utm_campaign")).toBe("sistic");
  });

  it("returns the input unchanged when URL parsing fails", () => {
    expect(buildOutboundUrl("not-a-url", "eventbrite")).toBe("not-a-url");
  });
});

describe("stripQuery (audit #145)", () => {
  it("strips query string and returns origin + pathname", () => {
    const out = stripQuery(
      "https://www.eventbrite.sg/e/12345?utm_source=sgtoday&utm_medium=event_card&utm_campaign=eventbrite",
    );
    expect(out).toBe("https://www.eventbrite.sg/e/12345");
  });

  it("strips fragment too (URL parser drops it via origin+pathname)", () => {
    const out = stripQuery("https://example.com/foo/bar?x=1#frag");
    expect(out).toBe("https://example.com/foo/bar");
  });

  it("returns origin+pathname for URL with no query", () => {
    expect(stripQuery("https://sgtoday.sg/exhibitions")).toBe("https://sgtoday.sg/exhibitions");
  });

  it("returns origin + '/' for bare origin", () => {
    expect(stripQuery("https://sgtoday.sg")).toBe("https://sgtoday.sg/");
  });

  it("returns input unchanged when URL parsing fails", () => {
    expect(stripQuery("not-a-url")).toBe("not-a-url");
  });
});

describe("buildSocialOutboundUrl", () => {
  it("stamps utm_source=sgtoday + utm_medium=footer + utm_campaign=<network>", () => {
    const url = buildSocialOutboundUrl("https://www.instagram.com/sgtoday.sg", "instagram");
    const parsed = new URL(url);
    expect(parsed.searchParams.get("utm_source")).toBe("sgtoday");
    expect(parsed.searchParams.get("utm_medium")).toBe("footer");
    expect(parsed.searchParams.get("utm_campaign")).toBe("instagram");
  });
});
