import { describe, it, expect, afterEach } from "vitest";
import { onSaleColumnEnabled } from "../../src/lib/onsale/on-sale-column.js";

afterEach(() => {
  delete process.env.ON_SALE_COLUMN;
});

describe("onSaleColumnEnabled", () => {
  // Defaults ON: the steady state is "migration applied", and a silent
  // default-off would quietly ship a feature that writes nothing.
  it("defaults to enabled", () => {
    expect(onSaleColumnEnabled()).toBe(true);
  });

  // The escape hatch exists because a PostgREST upsert carrying a column the
  // deployed schema lacks does NOT degrade — it rejects the whole request and
  // upsertEvents throws, losing the ENTIRE batch (verified in production
  // 2026-08-11 for price_asked_at).
  it("can be disabled for a pre-migration schema", () => {
    process.env.ON_SALE_COLUMN = "0";
    expect(onSaleColumnEnabled()).toBe(false);
    process.env.ON_SALE_COLUMN = "false";
    expect(onSaleColumnEnabled()).toBe(false);
  });

  it("treats any other value as enabled", () => {
    process.env.ON_SALE_COLUMN = "1";
    expect(onSaleColumnEnabled()).toBe(true);
  });
});
