import { describe, it, expect, vi } from "vitest";

vi.mock("../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../src/lib/rule-engine.js", () => ({
  loadRules: vi.fn().mockResolvedValue([]),
  tryRules: vi.fn().mockReturnValue(null),
}));

import { extractDateTime } from "../src/lib/date-handler.js";

describe("extractDateTime", () => {
  it("returns result from shared parser when DB rules miss", async () => {
    const result = await extractDateTime(
      "Every Thursdays : 8PM to 10.30PM",
      "sistic",
    );
    expect(result).not.toBeNull();
    expect(result!.start).toBe("20:00");
    expect(result!.end).toBe("22:30");
  });

  it("returns null for unparseable text", async () => {
    const result = await extractDateTime("TBA", "sistic");
    expect(result).toBeNull();
  });

  it("returns null for empty text", async () => {
    const result = await extractDateTime("", "sistic");
    expect(result).toBeNull();
  });

  it("returns null for very short text", async () => {
    const result = await extractDateTime("hi", "sistic");
    expect(result).toBeNull();
  });

  it("returns result for multi-session dates", async () => {
    const result = await extractDateTime(
      "<p>Fri, 03 Apr 2026 10AM - 12.30PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>",
      "sistic",
    );
    expect(result).not.toBeNull();
    expect(result!.date).toBeDefined();
  });

  it("returns result for single-time sessions", async () => {
    const result = await extractDateTime(
      "<p>Sun, 12 Apr 2026 10.30AM</p><p>Thu, 30 Apr 2026, 1PM</p>",
      "sistic",
    );
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
  });

  it("returns result for time range format", async () => {
    const result = await extractDateTime(
      "Tuesday - Sunday : 11AM - 6PM",
      "sistic",
    );
    expect(result).not.toBeNull();
    expect(result!.start).toBe("11:00");
    expect(result!.end).toBe("18:00");
  });
});
