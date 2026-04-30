import { describe, it, expect } from "vitest";
import { getTimeDisplay } from "@/lib/exhibition-time";

const NOW = new Date("2026-05-01T02:00:00Z"); // 10:00 SGT 2026-05-01

const ev = (start: string, end: string | null) => ({
  start_time: start,
  end_time: end,
});

describe("getTimeDisplay", () => {
  it("future → opens DD MMM", () => {
    const r = getTimeDisplay(ev("2026-05-15T02:00:00Z", "2026-06-30T11:00:00Z"), NOW);
    expect(r.kind).toBe("future");
    expect(r.text).toMatch(/Opens 15 May/);
  });

  it("urgent (≤7 days to end) → Last N days · ends DAY", () => {
    const r = getTimeDisplay(ev("2026-04-01T02:00:00Z", "2026-05-04T11:00:00Z"), NOW);
    expect(r.kind).toBe("urgent");
    expect(r.text).toMatch(/Last 3 days · ends Mon/);
    expect(r.badge?.emoji).toBe("🔥");
  });

  it("ends today → Last 0 days handled gracefully", () => {
    const r = getTimeDisplay(ev("2026-04-01T02:00:00Z", "2026-05-01T11:00:00Z"), NOW);
    expect(r.kind).toBe("urgent");
    expect(r.text).toContain("ends");
  });

  it("new (started <14 days ago) → New · opened Nd ago", () => {
    const r = getTimeDisplay(ev("2026-04-27T02:00:00Z", "2026-08-30T11:00:00Z"), NOW);
    expect(r.kind).toBe("new");
    expect(r.text).toMatch(/New · opened 4d ago/);
    expect(r.badge?.emoji).toBe("✨");
  });

  it("new (started today) → opened today", () => {
    const r = getTimeDisplay(ev("2026-05-01T02:00:00Z", "2026-08-30T11:00:00Z"), NOW);
    expect(r.kind).toBe("new");
    expect(r.text).toBe("New · opened today");
  });

  it("new (started yesterday) → opened yesterday", () => {
    const r = getTimeDisplay(ev("2026-04-30T02:00:00Z", "2026-08-30T11:00:00Z"), NOW);
    expect(r.kind).toBe("new");
    expect(r.text).toBe("New · opened yesterday");
  });

  it("limited (>14 days running, ends within 5 years) → Until DD MMM · Nd left", () => {
    const r = getTimeDisplay(ev("2026-01-01T02:00:00Z", "2026-08-30T11:00:00Z"), NOW);
    expect(r.kind).toBe("limited");
    expect(r.text).toMatch(/Until 30 Aug · \d+d left/);
  });

  it("permanent (no end_time) → Daily", () => {
    const r = getTimeDisplay(ev("2020-01-01T02:00:00Z", null), NOW);
    expect(r.kind).toBe("daily");
    expect(r.text).toBe("Daily");
  });

  it("permanent (end >5 years out) → Daily", () => {
    const r = getTimeDisplay(ev("2020-01-01T02:00:00Z", "2099-12-31T11:00:00Z"), NOW);
    expect(r.kind).toBe("daily");
  });

  it("urgent priority beats new (just-opened pop-up closing in 5 days)", () => {
    const r = getTimeDisplay(ev("2026-04-30T02:00:00Z", "2026-05-05T11:00:00Z"), NOW);
    expect(r.kind).toBe("urgent");
  });
});
