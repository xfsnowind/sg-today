import { describe, it, expect } from "vitest";
import { extractOnepaInlinePrices } from "../../../src/lib/handlers/onepa-price.js";

describe("extractOnepaInlinePrices", () => {
  it("returns null on empty input", () => {
    expect(extractOnepaInlinePrices("")).toBeNull();
  });

  it("returns null when no minPrice/maxPrice pair is present", () => {
    expect(extractOnepaInlinePrices("<html><body>nothing here</body></html>")).toBeNull();
  });

  it('extracts a single ticket tier: \'"minPrice":15,"maxPrice":15\'', () => {
    const html = `<script>window.__INITIAL_STATE__ = {"event":{"minPrice":15,"maxPrice":15}};</script>`;
    expect(extractOnepaInlinePrices(html)).toEqual({ min: 15, max: 15 });
  });

  it("extracts a multi-tier event: takes global min and max across all tiers", () => {
    const html = `{"tickets":[{"minPrice":5,"maxPrice":5},{"minPrice":10,"maxPrice":40}]}`;
    expect(extractOnepaInlinePrices(html)).toEqual({ min: 5, max: 40 });
  });

  it("treats minPrice=0, maxPrice=0 as a free event (returns 0/0, not null)", () => {
    const html = `{"event":{"minPrice":0,"maxPrice":0}}`;
    expect(extractOnepaInlinePrices(html)).toEqual({ min: 0, max: 0 });
  });

  it('supports decimal prices: \'"minPrice":2.5,"maxPrice":5.5\'', () => {
    const html = `{"event":{"minPrice":2.5,"maxPrice":5.5}}`;
    expect(extractOnepaInlinePrices(html)).toEqual({ min: 2.5, max: 5.5 });
  });

  it("ignores out-of-range values (negatives, > 5000)", () => {
    // Real-world signal: the inline JSON occasionally carries -1 sentinels for
    // unset prices. Drop those tiers but still return the others.
    const html = `[{"minPrice":-1,"maxPrice":-1},{"minPrice":15,"maxPrice":15}]`;
    expect(extractOnepaInlinePrices(html)).toEqual({ min: 15, max: 15 });
  });

  it("returns null when every tier is out of range", () => {
    const html = `[{"minPrice":-1,"maxPrice":-1},{"minPrice":99999,"maxPrice":99999}]`;
    expect(extractOnepaInlinePrices(html)).toBeNull();
  });

  it("tolerates whitespace around colons / commas", () => {
    const html = `{"x":{"minPrice"  :  20 , "maxPrice"  :   25 }}`;
    expect(extractOnepaInlinePrices(html)).toEqual({ min: 20, max: 25 });
  });

  it("handles real-world OnePA detail HTML shape (multiple ticket tiers)", () => {
    // Mirrors the structure observed in the audit run on 2026-04-29.
    const html = `<html><body><div id="root"></div>
      <script>window.__INITIAL_STATE__ = {
        "event":{"id":"abc","title":"Workshop","tickets":[
          {"name":"Adult","minPrice":15,"maxPrice":15},
          {"name":"Senior","minPrice":10,"maxPrice":10}
        ],"minPrice":10,"maxPrice":15}
      };</script></body></html>`;
    expect(extractOnepaInlinePrices(html)).toEqual({ min: 10, max: 15 });
  });
});
