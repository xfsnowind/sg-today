import { describe, it, expect } from "vitest";
import { parseDateFromEveId, handle } from "../../../src/lib/handlers/zouk.js";

describe("parseDateFromEveId", () => {
  it("extracts date from a standard EVE URL with 8-digit date suffix", () => {
    expect(parseDateFromEveId("https://zouk.com/events/EVE12320260415/")).toBe("2026-04-15");
  });

  it("extracts date from EVE URL without trailing slash", () => {
    expect(parseDateFromEveId("https://zouk.com/events/EVE12320260415")).toBe("2026-04-15");
  });

  it("extracts date when digits are exactly 8", () => {
    expect(parseDateFromEveId("https://zouk.com/EVE20260101")).toBe("2026-01-01");
  });

  it("extracts date from longer digit strings (last 8 digits)", () => {
    expect(parseDateFromEveId("https://zouk.com/EVE99912345620261231")).toBe("2026-12-31");
  });

  it("returns null for URL without EVE segment", () => {
    expect(parseDateFromEveId("https://zouk.com/events/party-night")).toBeNull();
  });

  it("returns null for EVE with fewer than 8 digits", () => {
    expect(parseDateFromEveId("https://zouk.com/EVE1234")).toBeNull();
  });

  it("returns null for completely unrelated URL", () => {
    expect(parseDateFromEveId("https://example.com/page")).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(parseDateFromEveId("")).toBeNull();
  });

  it("handles EVE URL with path segments after the ID", () => {
    expect(parseDateFromEveId("https://zouk.com/EVE12320260801/details")).toBe("2026-08-01");
  });
});

describe("handle", () => {
  it("always returns null", () => {
    expect(handle("any text")).toBeNull();
  });

  it("returns null with context", () => {
    expect(handle("some raw text", { key: "value" })).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(handle("")).toBeNull();
  });
});
