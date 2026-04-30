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

  it("returns null when the only $ figure is a fee/deposit/service charge", () => {
    expect(extractMandaiPrice("A non-refundable fee of S$10 per item applies.")).toBeNull();
    expect(extractMandaiPrice("Deposit of $20 required at booking.")).toBeNull();
    expect(extractMandaiPrice("Plus $5 service charge.")).toBeNull();
  });
});
