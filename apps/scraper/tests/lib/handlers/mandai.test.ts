import { describe, it, expect, vi } from "vitest";
import { parseMandaiDateLabels } from "../../../src/lib/handlers/mandai.js";

describe("parseMandaiDateLabels", () => {
  it("parses a single date '3 May 2026' (Leopard Keeper Talk)", () => {
    const result = parseMandaiDateLabels(["3 May 2026"]);
    expect(result).not.toBeNull();
    expect(result!.start_time).toBe("2026-05-02T16:00:00.000Z");
    expect(result!.end_time).toBeNull();
    expect(result!.is_recurring).toBe(false);
    expect(result!.raw_date_text).toBe("3 May 2026");
  });

  it("merges timeLabels into start_time for single dates", () => {
    const result = parseMandaiDateLabels(["3 May 2026"], ["4:15pm"]);
    expect(result!.start_time).toBe("2026-05-03T08:15:00.000Z");
  });

  it("accepts AM times", () => {
    const result = parseMandaiDateLabels(["3 May 2026"], ["10:30am"]);
    expect(result!.start_time).toBe("2026-05-03T02:30:00.000Z");
  });

  it("ignores empty timeLabels", () => {
    const result = parseMandaiDateLabels(["3 May 2026"], []);
    expect(result!.start_time).toBe("2026-05-02T16:00:00.000Z");
  });

  it("parses a hyphen-separated range with both years '3 April - 3 May 2026' (Capy Celebration)", () => {
    const result = parseMandaiDateLabels(["3 April - 3 May 2026"]);
    expect(result).not.toBeNull();
    expect(result!.start_time).toBe("2026-04-02T16:00:00.000Z");
    expect(result!.end_time).toBe("2026-05-02T16:00:00.000Z");
    expect(result!.is_recurring).toBe(true);
    expect(result!.raw_date_text).toBe("3 April - 3 May 2026");
  });
});
