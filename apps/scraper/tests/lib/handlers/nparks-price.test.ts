import { describe, it, expect } from "vitest";
import { extractNparksCostPrice } from "../../../src/lib/handlers/nparks-price.js";

describe("extractNparksCostPrice", () => {
  it("returns null on empty input", () => {
    expect(extractNparksCostPrice("")).toBeNull();
  });

  it("returns null when only Free is present (no $)", () => {
    expect(extractNparksCostPrice("EXHIBITIONS | LIMITED PERIOD Free")).toBeNull();
  });

  it("extracts a single dollar amount from cost pill (audit sample: Nature Keeper)", () => {
    expect(extractNparksCostPrice("WORKSHOP | ONE-OFF $55.05")).toEqual({
      min: 55.05,
      max: 55.05,
      currency: "SGD",
    });
  });

  it("extracts a whole-number price", () => {
    expect(extractNparksCostPrice("GUIDED TOURS | RECURRING $10")).toEqual({
      min: 10,
      max: 10,
      currency: "SGD",
    });
  });

  it("extracts a price range '$10 - $20'", () => {
    expect(extractNparksCostPrice("WORKSHOP | RECURRING $10 - $20")).toEqual({
      min: 10,
      max: 20,
      currency: "SGD",
    });
  });

  it("returns null when text has no $ amount at all", () => {
    expect(extractNparksCostPrice("EXHIBITIONS | LIMITED PERIOD")).toBeNull();
  });

  it("ignores 'Paid' label without a numeric amount", () => {
    expect(extractNparksCostPrice("WORKSHOP | RECURRING Paid")).toBeNull();
  });
});
