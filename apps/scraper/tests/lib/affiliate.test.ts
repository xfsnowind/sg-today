import { describe, it, expect } from "vitest";
import { tagAffiliateUrl } from "../../src/lib/store/affiliate.js";

describe("tagAffiliateUrl", () => {
  it("adds aff=sgtoday to eventbrite URLs", () => {
    const result = tagAffiliateUrl("https://www.eventbrite.sg/e/12345", "eventbrite");
    const parsed = new URL(result!);
    expect(parsed.searchParams.get("aff")).toBe("sgtoday");
  });

  it("adds aid param to klook URLs", () => {
    const result = tagAffiliateUrl("https://www.klook.com/activity/123", "klook");
    const parsed = new URL(result!);
    expect(parsed.searchParams.get("aid")).toBe("sgtoday");
  });

  it("adds UTM params to all URLs regardless of source", () => {
    const result = tagAffiliateUrl("https://www.sistic.com.sg/event/123", "sistic");
    const parsed = new URL(result!);
    expect(parsed.searchParams.get("utm_source")).toBe("sgtoday");
    expect(parsed.searchParams.get("utm_medium")).toBe("event_card");
    expect(parsed.searchParams.get("utm_campaign")).toBe("sistic");
  });

  it("preserves existing query params", () => {
    const result = tagAffiliateUrl("https://www.eventbrite.sg/e/12345?lang=en", "eventbrite");
    const parsed = new URL(result!);
    expect(parsed.searchParams.get("lang")).toBe("en");
    expect(parsed.searchParams.get("aff")).toBe("sgtoday");
    expect(parsed.searchParams.get("utm_source")).toBe("sgtoday");
  });

  it("returns null for null input", () => {
    expect(tagAffiliateUrl(null, "eventbrite")).toBeNull();
  });

  it("returns original URL for unparseable URLs", () => {
    expect(tagAffiliateUrl("not-a-url", "sistic")).toBe("not-a-url");
  });

  it("combines affiliate + UTM for eventbrite URLs", () => {
    const result = tagAffiliateUrl("https://www.eventbrite.sg/e/99", "eventbrite");
    const parsed = new URL(result!);
    expect(parsed.searchParams.get("aff")).toBe("sgtoday");
    expect(parsed.searchParams.get("utm_source")).toBe("sgtoday");
    expect(parsed.searchParams.get("utm_medium")).toBe("event_card");
    expect(parsed.searchParams.get("utm_campaign")).toBe("eventbrite");
  });

  it("does not add affiliate params for sources without programs", () => {
    const result = tagAffiliateUrl("https://www.nlb.gov.sg/event/123", "nlb");
    const parsed = new URL(result!);
    expect(parsed.searchParams.has("aff")).toBe(false);
    expect(parsed.searchParams.has("aid")).toBe(false);
    // But UTM should still be present
    expect(parsed.searchParams.get("utm_source")).toBe("sgtoday");
  });
});
