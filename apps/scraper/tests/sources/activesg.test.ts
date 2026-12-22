import { describe, it, expect } from "vitest";

import { scrapeActiveSG } from "../../src/sources/activesg.js";

describe("scrapeActiveSG", () => {
  it("always returns zero counts (requires browser context)", async () => {
    const result = await scrapeActiveSG();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
  });
});
