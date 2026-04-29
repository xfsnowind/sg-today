import { describe, it, expect } from "vitest";
import { extractKallangPrice } from "../../../src/lib/handlers/sportshub-price.js";

describe("extractKallangPrice", () => {
  it("returns null on empty input", () => {
    expect(extractKallangPrice("")).toBeNull();
  });

  it("returns null when no Price label is present", () => {
    expect(extractKallangPrice("<html><body>nothing here</body></html>")).toBeNull();
  });

  it("parses 'Price S$NN - S$MM' (audit sample: EXO)", () => {
    const html = `<div>... View Pricing Price S$248 - S$388 ...</div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 248, max: 388, currency: "SGD" });
  });

  it("parses 'Price S$NN-S$MM' with no spaces (audit sample: Jason Zhang)", () => {
    const html = `<div>Price S$158-S$348 View Pricing</div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 158, max: 348, currency: "SGD" });
  });

  it("parses 'Price $NN - $MM' (no S prefix, audit sample: GEM)", () => {
    const html = `<div>Price $168 - $358 View Pricing</div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 168, max: 358, currency: "SGD" });
  });

  it("parses 'Price S$NN - S$M,MMM' with thousands comma (audit sample: KFF Badminton)", () => {
    const html = `<div>Price S$30 - S$1,888 View Pricing</div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 30, max: 1888, currency: "SGD" });
  });

  it("parses an en-dash variant: 'Price S$50 – S$90'", () => {
    const html = `<div>Price S$50 – S$90 View Pricing</div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 50, max: 90, currency: "SGD" });
  });

  it("parses a single 'Price S$NN' (no range)", () => {
    const html = `<div>Price S$50 View Pricing</div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 50, max: 50, currency: "SGD" });
  });

  it("parses 'Price: S$NN - S$MM' with colon", () => {
    const html = `<div>Price: S$30 - S$60</div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 30, max: 60, currency: "SGD" });
  });

  it("ignores 'non-refundable fee of S$10' (audit false positive on LANY/Daniel Caesar/Laufey)", () => {
    // Real-world failure mode from the 2026-04-29 audit: a generic $NN scan
    // picked up the "non-refundable fee of S$10 per item" Stadium policy
    // and stored it as ticket price. This helper must require the literal
    // "Price" label to fire, so refund-fee text alone returns null.
    const html = `<div>For a non-refundable fee of S$10 per item, the Stadium ...</div>`;
    expect(extractKallangPrice(html)).toBeNull();
  });

  it("handles HTML tags between 'Price' and the amount", () => {
    const html = `<div><strong>Price</strong> <span>S$100</span> - <span>S$200</span></div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 100, max: 200, currency: "SGD" });
  });

  it("returns null when 'Price' label appears but no amount follows nearby", () => {
    // Avoid grabbing a $-amount from 200 chars away — must be in the same panel.
    const html = `<div>Price unavailable</div><p>Lorem ipsum dolor sit amet ${"x".repeat(500)} S$50</p>`;
    expect(extractKallangPrice(html)).toBeNull();
  });

  it("supports 'priced from S$NN to S$MM' prose (audit sample: i-dle)", () => {
    // "Tickets are priced from $188 to $348" — used by some Kallang event pages
    // that don't have the standard Price panel.
    const html = `<div>Tickets are priced from $188 to $348. Singapore Indoor Stadium...</div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 188, max: 348, currency: "SGD" });
  });

  it("returns the lower of multiple Price panels (some pages list multiple categories)", () => {
    const html = `<div>Price S$50 - S$80</div><div>Price S$100 - S$200</div>`;
    expect(extractKallangPrice(html)?.min).toBe(50);
    expect(extractKallangPrice(html)?.max).toBe(200);
  });
});
