import { describe, expect, it } from "vitest";
import { redact } from "./recipes.js";

describe("redact", () => {
  it.each([
    ["Call +65 6123 4567 now", "Call +65 XXXX XXXX now"],
    ["Call +65-6123-4567 now", "Call +65 XXXX XXXX now"],
    ["Call +6561234567 now", "Call +65 XXXX XXXX now"],
    ["Call 6123 4567 now", "Call XXXX XXXX now"],
    ["Call 6123-4567 now", "Call XXXX XXXX now"],
    ["Tel: 61234567", "Tel: XXXXXXXX"],
    ['<a href="tel:91234567">', '<a href="tel:XXXXXXXX">'],
    ["Hotline 81234567.", "Hotline XXXXXXXX."],
  ])("replaces the phone number in %j", (text, redacted) => {
    expect(redact(text)).toBe(redacted);
  });

  it.each([
    "images/f2ea18ab-8123-4567-9abc-0123456789ab.png",
    '"id": 61234567',
    "tickets-91234567",
    "/e/countdown-81234567",
    "price 6123.4567",
  ])("keeps %j as served", (text) => {
    expect(redact(text)).toBe(text);
  });

  it("replaces an email address", () => {
    expect(redact("write to someone@example.org")).toBe("write to redacted@example.com");
  });

  it("replaces a Google API key, which a page may carry for its map", () => {
    // Built at run time, so the file holds no string a secret scanner flags.
    const key = ["AIza", "Sy", "a1B2-c3D4_e5F6".repeat(2), "g7H8i"].join("");
    expect(key).toHaveLength(39);
    expect(redact(`"googleMapsApiKey":"${key}"`)).toBe(
      '"googleMapsApiKey":"redacted-google-api-key"',
    );
  });
});

describe("redact on an API response", () => {
  it.each([
    ['"current_user_id": "1234567890123",', '"current_user_id": "redacted",'],
    ['{"current_user_id":1234567890123}', '{"current_user_id":"redacted"}'],
  ])("replaces the account id behind the API key in %j", (text, redacted) => {
    expect(redact(text)).toBe(redacted);
  });

  it("keeps an organizer id, which is public", () => {
    const text = '"primary_organizer_id": "21654318544"';
    expect(redact(text)).toBe(text);
  });
});
