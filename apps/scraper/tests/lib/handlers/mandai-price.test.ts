import { describe, it, expect } from "vitest";
import { extractMandaiPrice } from "../../../src/lib/handlers/mandai-price.js";

describe("extractMandaiPrice", () => {
  it("extracts a single dollar amount '$50 per person' (PLUME)", () => {
    const desc =
      "Limited slots available at $50 per person. Registration and separate Bird Paradise admission are required.";
    expect(extractMandaiPrice(desc)).toEqual({
      price_min: 50,
      price_max: 50,
      currency: "SGD",
      is_free: false,
    });
  });
});
