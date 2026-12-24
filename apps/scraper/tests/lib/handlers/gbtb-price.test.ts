import { describe, it, expect } from "vitest";
import { extractGbtbPrice } from "../../../src/lib/handlers/gbtb-price.js";

describe("extractGbtbPrice", () => {
  it("returns null on empty input", () => {
    expect(extractGbtbPrice("")).toBeNull();
  });

  it("returns null when no fee label is anchored", () => {
    // A bare $ amount somewhere in the page (footer / phone number / unrelated)
    // must not register as ticket price.
    expect(extractGbtbPrice("Call us at +65 6420 6848 or visit our store at $loc")).toBeNull();
  });

  it("parses 'Admission From $12' (audit sample: Singapore Garden Festival)", () => {
    const html = `(Last admission 9.30pm) Admission From $12 Friends of the Gardens enjoy 35% off`;
    expect(extractGbtbPrice(html)).toEqual({ min: 12, max: 12, currency: "SGD" });
  });

  it("parses 'Activity Fee $15*' (audit sample: Get Crafty)", () => {
    const html = `Per participant: 15min Activity Fee $15* (Fee is inclusive of activity materials)`;
    expect(extractGbtbPrice(html)).toEqual({ min: 15, max: 15, currency: "SGD" });
  });

  it("parses 'Admission $15 per pair (1 Parent & 1 Child) $5 per child' (audit sample: Mindful Growth)", () => {
    const html = `2.00pm – 4.00pm Admission $15 per pair (1 Parent & 1 Child) $5 per child`;
    expect(extractGbtbPrice(html)).toEqual({ min: 5, max: 15, currency: "SGD" });
  });

  it("parses 'From $12 to $20'", () => {
    const html = `Tickets From $12 to $20 onwards`;
    expect(extractGbtbPrice(html)).toEqual({ min: 12, max: 20, currency: "SGD" });
  });

  it("parses 'Programme Fee: $30'", () => {
    const html = `Programme Fee: $30 includes all materials`;
    expect(extractGbtbPrice(html)).toEqual({ min: 30, max: 30, currency: "SGD" });
  });

  it("parses 'Workshop Fee $25 per pax'", () => {
    const html = `Workshop Fee $25 per pax (limited to 12 participants)`;
    expect(extractGbtbPrice(html)).toEqual({ min: 25, max: 25, currency: "SGD" });
  });

  it("supports decimal prices like '$13.50'", () => {
    const html = `Activity Fee $13.50 (with promo code)`;
    expect(extractGbtbPrice(html)).toEqual({ min: 13.5, max: 13.5, currency: "SGD" });
  });

  it("strips HTML tags before matching", () => {
    const html = `<p>Per participant: <strong>Activity Fee</strong> <span>$15</span></p>`;
    expect(extractGbtbPrice(html)).toEqual({ min: 15, max: 15, currency: "SGD" });
  });

  it("returns null when fee label is followed only by 'Free'", () => {
    expect(extractGbtbPrice("Admission Free for all guests")).toBeNull();
  });

  it("only captures $ amounts within ~150 chars of the fee label (avoids unrelated $ in footer)", () => {
    const html = `Admission From $12. ${"Lorem ipsum ".repeat(40)} Stadium fee S$5000 booking surcharge.`;
    expect(extractGbtbPrice(html)?.max).toBe(12);
    expect(extractGbtbPrice(html)?.min).toBe(12);
  });

  it("captures multiple amounts within the labelled window for multi-tier pricing", () => {
    const html = `Admission $30 (Adult) $20 (Senior) $15 (Child)`;
    expect(extractGbtbPrice(html)).toEqual({ min: 15, max: 30, currency: "SGD" });
  });

  it("parses 'Activity Fee: $15' with colon (audit round 2026-05-01)", () => {
    expect(extractGbtbPrice("Activity Fee: $15 per pax")).toEqual({
      min: 15,
      max: 15,
      currency: "SGD",
    });
  });

  it("parses 'Adult $9.30, Child $12' tiered pricing", () => {
    expect(extractGbtbPrice("Adult $9.30, Child $12")).toEqual({
      min: 9.3,
      max: 12,
      currency: "SGD",
    });
  });

  it("parses 'S$15' with explicit SGD prefix", () => {
    expect(extractGbtbPrice("Admission S$15 per visitor")).toEqual({
      min: 15,
      max: 15,
      currency: "SGD",
    });
  });

  it("parses 'S$ 12.50' with space after S$ prefix", () => {
    expect(extractGbtbPrice("Programme Fee S$ 12.50 per pax")).toEqual({
      min: 12.5,
      max: 12.5,
      currency: "SGD",
    });
  });

  it("parses 'Class Fee $20'", () => {
    expect(extractGbtbPrice("Class Fee $20 includes refreshments")).toEqual({
      min: 20,
      max: 20,
      currency: "SGD",
    });
  });

  it.each([
    ["Adult: $1,288", 1288, 1288],
    ["Adult: S$1,288.50, Child: $980", 980, 1288.5],
    // A comma before anything but three digits is not a thousands comma.
    ["Adult: $12,50", 12, 12],
    ["Adult: $20,1000 seats", 20, 20],
    ["Adult: $20, 100 seats", 20, 20],
  ])("reads the thousands comma in %s", (text, min, max) => {
    expect(extractGbtbPrice(`<p>${text}</p>`)).toEqual({ min, max, currency: "SGD" });
  });

  it("reads a dollar sign written as an entity", () => {
    expect(extractGbtbPrice("<p>Adult: &#36;20, Child: $10</p>")).toMatchObject({
      min: 10,
      max: 20,
    });
  });

  it("takes $5,000 as a price and nothing above it", () => {
    expect(extractGbtbPrice("<p>Adult: $5000</p>")).toMatchObject({ min: 5000, max: 5000 });
    expect(extractGbtbPrice("<p>Adult: $5001</p>")).toBeNull();
    expect(extractGbtbPrice("<p>Adult: $5,000</p>")).toMatchObject({ min: 5000, max: 5000 });
    expect(extractGbtbPrice("<p>Adult: $5,001</p>")).toBeNull();
  });
});
