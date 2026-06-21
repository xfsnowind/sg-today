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

  it("extracts a range '$30 - $50' as price_min/price_max", () => {
    expect(extractMandaiPrice("Tickets from $30 - $50 each.")).toEqual({
      price_min: 30,
      price_max: 50,
      currency: "SGD",
      is_free: false,
    });
  });

  it("extracts a range with en-dash '$30 – $50'", () => {
    expect(extractMandaiPrice("Tickets $30 – $50.")).toEqual({
      price_min: 30,
      price_max: 50,
      currency: "SGD",
      is_free: false,
    });
  });

  it("returns is_free=true for 'Free admission'", () => {
    expect(extractMandaiPrice("Free admission. All ages welcome.")).toEqual({
      price_min: null,
      price_max: null,
      currency: "SGD",
      is_free: true,
    });
  });

  it("returns is_free=true for 'complimentary'", () => {
    expect(extractMandaiPrice("Join us for a complimentary tour.")).toEqual({
      price_min: null,
      price_max: null,
      currency: "SGD",
      is_free: true,
    });
  });

  it("extracts a single price '$36' from Capy Celebration prose", () => {
    expect(
      extractMandaiPrice("Join the Capy Celebration at River Wonders. Admission $36."),
    ).toEqual({
      price_min: 36,
      price_max: 36,
      currency: "SGD",
      is_free: false,
    });
  });

  it("treats S$ and $ as equivalent ('S$27.20' → 27.2)", () => {
    expect(
      extractMandaiPrice("Bird Paradise admission required. Adult ticket from S$27.20."),
    ).toEqual({
      price_min: 27.2,
      price_max: 27.2,
      currency: "SGD",
      is_free: false,
    });
  });

  it("extracts adult/child tier pair (Bird Paradise: Adult S$45, Child S$32)", () => {
    expect(
      extractMandaiPrice("Bird Paradise: Adult S$45, Child S$32. Includes booth access."),
    ).toEqual({
      price_min: 32,
      price_max: 45,
      currency: "SGD",
      is_free: false,
    });
  });

  it("extracts pipe-separated tier row 'Adult $44 | Senior (60+) $24 | Child $30'", () => {
    expect(extractMandaiPrice("Adult $44 | Senior (60+) $24 | Child $30")).toEqual({
      price_min: 24,
      price_max: 44,
      currency: "SGD",
      is_free: false,
    });
  });

  it("extracts multi-park tier block with min and max across both parks (Pango-pup $5-90)", () => {
    const desc =
      "Singapore Zoo: Adult S$48, Child S$33. Bird Paradise: Adult S$45, Child S$32. River Wonders: Adult S$42, Child S$30. Combo from $5 for members.";
    const result = extractMandaiPrice(desc);
    expect(result).not.toBeNull();
    expect(result?.is_free).toBe(false);
    expect(result?.currency).toBe("SGD");
    // min/max span all collected tiers
    expect(result?.price_min).toBeLessThanOrEqual(33);
    expect(result?.price_max).toBeGreaterThanOrEqual(48);
  });

  it("extracts 'From $46' for Minecraft Experience", () => {
    expect(extractMandaiPrice("Minecraft Experience: Villager Rescue. Tickets from $46.")).toEqual({
      price_min: 46,
      price_max: null,
      currency: "SGD",
      is_free: false,
    });
  });

  it("extracts $25 for AI Robodogs single-price prose", () => {
    expect(extractMandaiPrice("Visit Exploria & Curiosity Cove. Admission $25.")).toEqual({
      price_min: 25,
      price_max: 25,
      currency: "SGD",
      is_free: false,
    });
  });

  it("extracts $39-$90 range (Leopard Keeper Talk / Ranger Buddies Quest)", () => {
    expect(
      extractMandaiPrice("Singapore Zoo admission required. Tickets $39 – $90 depending on tier."),
    ).toEqual({
      price_min: 39,
      price_max: 90,
      currency: "SGD",
      is_free: false,
    });
  });

  it("ignores donation prose", () => {
    expect(extractMandaiPrice("Donation of $300 per tree to support reforestation.")).toBeNull();
    expect(extractMandaiPrice("Suggested donation: $20 per visitor.")).toBeNull();
  });

  it("ignores discount/membership prose", () => {
    expect(extractMandaiPrice("Members enjoy 20% off and save $5 on every ticket.")).toBeNull();
    expect(extractMandaiPrice("Discount of $10 for early-bird sign-ups.")).toBeNull();
  });

  it("skips 'free for children under 3' style mention but still extracts adult tier", () => {
    expect(
      extractMandaiPrice("Free admission for children under 3. Adult $48, Child $33."),
    ).toEqual({
      price_min: 33,
      price_max: 48,
      currency: "SGD",
      is_free: false,
    });
  });

  // ── P1c additions (2026-06-21 audit) ──

  it("extracts labelled 'Price: $520/person' (Wild Architects ZooSchool)", () => {
    expect(extractMandaiPrice("Price: $520/person (Includes park admission and meals)")).toEqual({
      price_min: 520,
      price_max: 520,
      currency: "SGD",
      is_free: false,
    });
  });

  it("extracts labelled 'Price: S$88++' (Lunch In The Wild)", () => {
    expect(
      extractMandaiPrice(
        "Price: S$88++ ($105.50 inclusive of GST and service charge). Includes lunch.",
      ),
    ).toEqual({
      price_min: 88,
      price_max: 88,
      currency: "SGD",
      is_free: false,
    });
  });

  it("recognises 'Admission: Free' label", () => {
    expect(extractMandaiPrice("Admission: Free. All ages welcome.")).toEqual({
      price_min: null,
      price_max: null,
      currency: "SGD",
      is_free: true,
    });
  });

  it("ignores Mandai 'Adventure+' opening-special promo banner chrome", () => {
    // This banner appears on multiple Mandai event pages as navigation/promo
    // chrome — NOT the price of the event being scraped.
    expect(
      extractMandaiPrice(
        "Enjoy opening special tickets with up to 9 Adventure+ activities included (worth $10 each) from $50! T&Cs apply.",
      ),
    ).toBeNull();
  });

  it("ignores '5 Attractions Destination Pass from just $90' nav chrome", () => {
    expect(
      extractMandaiPrice(
        "Unlock admission to five wildlife attractions — Singapore Zoo, Bird Paradise, River Wonders, Rainforest Wild Adventure, and Night Safari — from just $90.",
      ),
    ).toBeNull();
  });

  it("prefers labelled 'Price: $520' over Adventure+ promo banner on the same page", () => {
    // Combines real page price prose + the standard promo banner — should pick $520.
    const desc =
      "Be a Wild Architect! Price: $520/person (Includes park admission and meals). " +
      "Enjoy opening special tickets with up to 9 Adventure+ activities included (worth $10 each) from $50! T&Cs apply.";
    expect(extractMandaiPrice(desc)).toEqual({
      price_min: 520,
      price_max: 520,
      currency: "SGD",
      is_free: false,
    });
  });

  it("ignores 'voucher' / 'spend $X' noise (Boardwalk Digital Trail)", () => {
    // Free-to-walk public space; only $ mentions are voucher giveaway + minimum spend.
    expect(
      extractMandaiPrice("Get a $10 voucher when you spend $50 at participating outlets."),
    ).toBeNull();
  });
});
