import { describe, it, expect } from "vitest";
import { buildShareUrl } from "@/lib/url-utils";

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
    expect(url).toContain("q=Art+Exhibition");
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
    expect(url).toContain("q=Fallback+Event");
  });
});
