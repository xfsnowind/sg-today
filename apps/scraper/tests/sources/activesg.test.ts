import { describe, it, expect, vi } from "vitest";

// Its module loads the database client with the rest of the run, and never uses it.
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));

import { scrapeActiveSG } from "../../src/sources/activesg.js";

describe("scrapeActiveSG", () => {
  it("always returns zero counts (requires browser context)", async () => {
    const result = await scrapeActiveSG();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
  });
});
