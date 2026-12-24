import { describe, it, expect } from "vitest";
import {
  extractKallangLowestPrice,
  extractKallangPrice,
} from "../../../src/lib/handlers/sportshub-price.js";

describe("extractKallangLowestPrice", () => {
  // Bruno Mars, 2026-12-25: the only amount on the page that is not a booking fee.
  it.each([
    "Ticket prices starting from $148",
    "Ticket prices start at $148",
    "Tickets starting from S$148",
    "Tickets starting from $148",
    "Tickets start at S$148",
  ])("parses '%s'", (sentence) => {
    const html = `<p>${sentence}.</p><p>$10 booking fee per ticket for tickets $301 and above</p>`;
    expect(extractKallangLowestPrice(html)).toEqual({ min: 148, max: 148, currency: "SGD" });
  });

  it("is not the booking fee", () => {
    expect(extractKallangLowestPrice(`<p>Booking fee starting from S$4 per ticket</p>`)).toBeNull();
    expect(extractKallangLowestPrice("")).toBeNull();
  });
});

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

  it("parses 'Tickets from S$50'", () => {
    const html = `<div>Tickets from S$50. Buy now!</div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 50, max: 50, currency: "SGD" });
  });

  it.each(["$98 to $338", "S$98 to S$338", "$98 - $338"])(
    "parses the range in 'Ticket prices starting from %s'",
    (amounts) => {
      const html = `<p>Ticket prices starting from ${amounts}.</p>`;
      expect(extractKallangPrice(html)).toEqual({ min: 98, max: 338, currency: "SGD" });
    },
  );

  // It names no highest price, which the table can have: `extractKallangLowestPrice`.
  it.each(["$148", "S$148"])(
    "leaves 'Ticket prices starting from %s' to be read last",
    (amount) => {
      expect(extractKallangPrice(`<p>Ticket prices starting from ${amount}.</p>`)).toBeNull();
    },
  );

  it("parses 'Tickets: S$50 - S$120'", () => {
    const html = `<div>Tickets: S$50 - S$120</div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 50, max: 120, currency: "SGD" });
  });

  it("parses 'Tickets from $50 to $120' (no S prefix, 'to' separator)", () => {
    const html = `<div>Tickets from $50 to $120 available now.</div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 50, max: 120, currency: "SGD" });
  });

  it("parses 'Admission $25'", () => {
    const html = `<div>Admission $25 at the door.</div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 25, max: 25, currency: "SGD" });
  });

  it("parses 'Admission From $10 to $50'", () => {
    const html = `<div>Admission From $10 to $50.</div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 10, max: 50, currency: "SGD" });
  });

  it("parses 'Admission: S$30 - S$60'", () => {
    const html = `<div>Admission: S$30 - S$60</div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 30, max: 60, currency: "SGD" });
  });

  it("parses standalone 'From S$80' (only with explicit S prefix)", () => {
    const html = `<div>From S$80. Don't miss out!</div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 80, max: 80, currency: "SGD" });
  });

  it("parses 'From S$80 - S$200' range", () => {
    const html = `<div>From S$80 - S$200 across all categories.</div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 80, max: 200, currency: "SGD" });
  });

  it("ignores 'From S$10' when preceded by 'deposit' fee context", () => {
    const html = `<div>A deposit From S$10 may be required.</div>`;
    expect(extractKallangPrice(html)).toBeNull();
  });

  it("ignores 'Tickets from S$10' when preceded by 'service fee'", () => {
    const html = `<div>An additional service fee Tickets from S$10 applies.</div>`;
    // contrived but verifies the skip filter — no other ticket label present
    expect(extractKallangPrice(html)).toBeNull();
  });

  it("does not double-count when both Price and Tickets labels are present", () => {
    const html = `<div>Price S$50 - S$120. Tickets from S$50.</div>`;
    expect(extractKallangPrice(html)).toEqual({ min: 50, max: 120, currency: "SGD" });
  });
});
