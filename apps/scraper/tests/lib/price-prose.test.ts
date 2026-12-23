import { describe, it, expect } from "vitest";
import { extractPriceProse } from "../../src/lib/price/price-prose.js";

describe("extractPriceProse", () => {
  it("returns null for empty / nullish input", () => {
    expect(extractPriceProse("")).toBeNull();
    expect(extractPriceProse(null)).toBeNull();
    expect(extractPriceProse(undefined)).toBeNull();
  });

  it("extracts a snippet around 'S$X' when present", () => {
    const text =
      "Join us at the Esplanade Theatre. Tickets from S$25 onwards. Booking at sistic.com.sg.";
    const got = extractPriceProse(text);
    expect(got).toMatch(/S\$25/);
  });

  it("extracts a snippet around plain '$X'", () => {
    const text = "An immersive show priced at $50 per pax. Limited availability — book early.";
    const got = extractPriceProse(text);
    expect(got).toContain("$50");
  });

  it("extracts a snippet around 'free admission'", () => {
    const text =
      "All ages welcome. Free admission, no booking needed. Drop in any time during opening hours.";
    const got = extractPriceProse(text);
    expect(got?.toLowerCase()).toContain("free admission");
  });

  it("returns null when there is no price-relevant signal", () => {
    expect(extractPriceProse("A wonderful event with great speakers and panelists.")).toBeNull();
  });

  it("trims long context to a reasonable snippet length", () => {
    const long = "x".repeat(400) + " S$25 " + "y".repeat(400);
    const got = extractPriceProse(long);
    expect(got).not.toBeNull();
    expect(got!.length).toBeLessThanOrEqual(220);
    expect(got).toContain("S$25");
  });
});
