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
    // Continuous campaigns are not periodic; web Q1 surfaces them via [start, end] overlap.
    expect(result!.is_recurring).toBe(false);
    expect(result!.raw_date_text).toBe("3 April - 3 May 2026");
  });

  it("parses an em-dash range with no left-side year '2 – 31 May 2026' (Save Our Songbirds)", () => {
    const result = parseMandaiDateLabels(["2 – 31 May 2026"]);
    expect(result).not.toBeNull();
    expect(result!.start_time).toBe("2026-05-01T16:00:00.000Z");
    expect(result!.end_time).toBe("2026-05-30T16:00:00.000Z");
    expect(result!.is_recurring).toBe(false);
  });

  it("parses an em-dash range with left-side year '1 Apr – 31 Jul 2026' (Pango-pup)", () => {
    const result = parseMandaiDateLabels(["1 Apr – 31 Jul 2026"]);
    expect(result!.start_time).toBe("2026-03-31T16:00:00.000Z");
    expect(result!.end_time).toBe("2026-07-30T16:00:00.000Z");
    expect(result!.is_recurring).toBe(false);
  });

  it("parses '&' separated discrete dates '20 Jun & 4 Jul 2026' (PLUME) — REGRESSION: year is 2026, not 2004", () => {
    const result = parseMandaiDateLabels(["20 Jun & 4 Jul 2026"]);
    expect(result).not.toBeNull();
    expect(new Date(result!.start_time).getUTCFullYear()).toBe(2026);
    expect(result!.start_time).toBe("2026-06-19T16:00:00.000Z");
    expect(result!.end_time).toBe("2026-07-03T16:00:00.000Z");
    expect(result!.is_recurring).toBe(true);
    expect(result!.occurrences).toEqual([{ date: "2026-06-20" }, { date: "2026-07-04" }]);
  });

  it("parses '2 – 3 & 9 – 10 May 2026' as 4 occurrences (Songbird Discovery Booth)", () => {
    const result = parseMandaiDateLabels(["2 – 3 & 9 – 10 May 2026"]);
    expect(result).not.toBeNull();
    expect(result!.is_recurring).toBe(true);
    expect(result!.occurrences).toEqual([
      { date: "2026-05-02" },
      { date: "2026-05-03" },
      { date: "2026-05-09" },
      { date: "2026-05-10" },
    ]);
    expect(result!.start_time).toBe("2026-05-01T16:00:00.000Z");
    expect(result!.end_time).toBe("2026-05-09T16:00:00.000Z");
  });

  it("returns null for undefined input", () => {
    expect(parseMandaiDateLabels(undefined)).toBeNull();
  });

  it("returns null for empty array", () => {
    expect(parseMandaiDateLabels([])).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(parseMandaiDateLabels([""])).toBeNull();
  });

  it("returns null for unparseable strings", () => {
    expect(parseMandaiDateLabels(["???"])).toBeNull();
    expect(parseMandaiDateLabels(["TBA"])).toBeNull();
    expect(parseMandaiDateLabels(["20 Jun &"])).toBeNull();
  });

  it("produces identical output across TZ=UTC and TZ=Asia/Singapore environments", () => {
    const inputs: (string | string[])[] = [
      ["3 May 2026"],
      ["3 April - 3 May 2026"],
      ["20 Jun & 4 Jul 2026"],
    ];

    const originalTZ = process.env.TZ;
    try {
      process.env.TZ = "UTC";
      const utcResults = inputs.map((d) => parseMandaiDateLabels(d));
      process.env.TZ = "Asia/Singapore";
      const sgtResults = inputs.map((d) => parseMandaiDateLabels(d));
      expect(JSON.stringify(utcResults)).toBe(JSON.stringify(sgtResults));
    } finally {
      process.env.TZ = originalTZ;
    }
  });

  it("parses 'Daily' as today 00:00 SGT, recurring, no end_time, with 30 forward occurrences", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-01T03:30:00Z"));
    try {
      const result = parseMandaiDateLabels(["Daily"]);
      expect(result).not.toBeNull();
      expect(result!.start_time).toBe("2026-04-30T16:00:00.000Z");
      expect(result!.end_time).toBeNull();
      expect(result!.is_recurring).toBe(true);
      expect(result!.raw_date_text).toBe("Daily");
      // Web Q2 reads event_occurrences for is_recurring events, so Daily must
      // emit forward occurrences or it disappears from every date filter.
      expect(result!.occurrences).toHaveLength(30);
      expect(result!.occurrences![0]).toEqual({ date: "2026-05-01" });
      expect(result!.occurrences![29]).toEqual({ date: "2026-05-30" });
    } finally {
      vi.useRealTimers();
    }
  });
});
