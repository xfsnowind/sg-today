import { describe, it, expect } from "vitest";
import { getTimeDisplay } from "@/lib/exhibition-time";

const NOW = new Date("2026-05-01T02:00:00Z"); // 10:00 SGT 2026-05-01

const ev = (start: string, end: string | null) => ({
  start_time: start,
  end_time: end,
});

describe("getTimeDisplay", () => {
  it("future → kind + opens date", () => {
    const r = getTimeDisplay(ev("2026-05-15T02:00:00Z", "2026-06-30T11:00:00Z"), NOW);
    expect(r.kind).toBe("future");
    if (r.kind === "future") {
      expect(r.opens.toISOString()).toContain("2026-05-15");
    }
  });

  it("urgent (≤7 days to end) → kind + daysLeft + ends", () => {
    const r = getTimeDisplay(ev("2026-04-01T02:00:00Z", "2026-05-04T11:00:00Z"), NOW);
    expect(r.kind).toBe("urgent");
    if (r.kind === "urgent") {
      expect(r.daysLeft).toBe(3);
      expect(r.ends.toISOString()).toContain("2026-05-04");
    }
  });

  it("ends today → kind urgent, daysLeft 0", () => {
    const r = getTimeDisplay(ev("2026-04-01T02:00:00Z", "2026-05-01T11:00:00Z"), NOW);
    expect(r.kind).toBe("urgent");
    if (r.kind === "urgent") {
      expect(r.daysLeft).toBe(0);
    }
  });

  it("new (started <14 days ago) → kind + daysSinceOpen", () => {
    const r = getTimeDisplay(ev("2026-04-27T02:00:00Z", "2026-08-30T11:00:00Z"), NOW);
    expect(r.kind).toBe("new");
    if (r.kind === "new") {
      expect(r.daysSinceOpen).toBe(4);
    }
  });

  it("new (started today) → daysSinceOpen 0", () => {
    const r = getTimeDisplay(ev("2026-05-01T02:00:00Z", "2026-08-30T11:00:00Z"), NOW);
    expect(r.kind).toBe("new");
    if (r.kind === "new") {
      expect(r.daysSinceOpen).toBe(0);
    }
  });

  it("new (started yesterday) → daysSinceOpen 1", () => {
    const r = getTimeDisplay(ev("2026-04-30T02:00:00Z", "2026-08-30T11:00:00Z"), NOW);
    expect(r.kind).toBe("new");
    if (r.kind === "new") {
      expect(r.daysSinceOpen).toBe(1);
    }
  });

  it("limited (>14 days running, ends within 5 years) → kind + daysLeft + until", () => {
    const r = getTimeDisplay(ev("2026-01-01T02:00:00Z", "2026-08-30T11:00:00Z"), NOW);
    expect(r.kind).toBe("limited");
    if (r.kind === "limited") {
      expect(r.daysLeft).toBeGreaterThan(0);
      expect(r.until.toISOString()).toContain("2026-08-30");
    }
  });

  it("permanent (no end_time) → daily", () => {
    const r = getTimeDisplay(ev("2020-01-01T02:00:00Z", null), NOW);
    expect(r.kind).toBe("daily");
  });

  it("permanent (end >5 years out) → daily", () => {
    const r = getTimeDisplay(ev("2020-01-01T02:00:00Z", "2099-12-31T11:00:00Z"), NOW);
    expect(r.kind).toBe("daily");
  });

  it("counts SGT days, which change at 16:00 UTC", () => {
    const closing = ev("2026-04-01T02:00:00Z", "2026-05-04T15:59:59Z"); // 4 May 23:59 SGT
    const daysLeftAt = (now: string) => {
      const r = getTimeDisplay(closing, new Date(now));
      return r.kind === "urgent" ? r.daysLeft : r.kind;
    };
    expect(daysLeftAt("2026-04-30T15:59:59Z")).toBe(4); // still 30 April in Singapore
    expect(daysLeftAt("2026-04-30T16:00:00Z")).toBe(3); // 1 May, 00:00
    // Closing one second later is closing on 5 May.
    const later = getTimeDisplay(ev("2026-04-01T02:00:00Z", "2026-05-04T16:00:00Z"), NOW);
    expect(later).toMatchObject({ kind: "urgent", daysLeft: 4 });
  });

  it("urgent priority beats new (just-opened pop-up closing in 5 days)", () => {
    const r = getTimeDisplay(ev("2026-04-30T02:00:00Z", "2026-05-05T11:00:00Z"), NOW);
    expect(r.kind).toBe("urgent");
  });
});
