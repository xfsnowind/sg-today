import { describe, it, expect } from "vitest";

import { scrapeActiveSG } from "../../src/sources/activesg.js";

describe("scrapeActiveSG", () => {
  it("always returns zero counts (requires browser context)", async () => {
    const result = await scrapeActiveSG();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
  });

  it("returns the correct shape", async () => {
    const result = await scrapeActiveSG();

    expect(result).toHaveProperty("found");
    expect(result).toHaveProperty("created");
    expect(result).toHaveProperty("updated");
    expect(typeof result.found).toBe("number");
    expect(typeof result.created).toBe("number");
    expect(typeof result.updated).toBe("number");
  });
});
