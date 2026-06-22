import { describe, it, expect } from "vitest";
import { formatSchedulePattern } from "@/lib/schedule-pattern";
import type { SchedulePattern } from "@sg-today/types";

// Stub translator — returns key + values join so assertions can check
// the surface-level shape without exercising the full ICU pipeline.
function makeT(catalog: Record<string, string>) {
  return (key: string, values?: Record<string, string | number>) => {
    let s = catalog[key] ?? key;
    if (values) for (const k of Object.keys(values)) s = s.replace(`{${k}}`, String(values[k]));
    return s;
  };
}

const en = makeT({
  "schedulePattern.weekly": "Every {days}",
  "schedulePattern.fortnightly": "Every other {days}",
  "schedulePattern.monthly": "Monthly · {days}",
  "schedulePattern.daily": "Daily",
});

const zh = makeT({
  "schedulePattern.weekly": "每{days}",
  "schedulePattern.fortnightly": "隔周{days}",
  "schedulePattern.monthly": "每月 · {days}",
  "schedulePattern.daily": "每天",
});

describe("formatSchedulePattern", () => {
  it("returns null for null/undefined pattern", () => {
    expect(formatSchedulePattern(null, "en", en)).toBeNull();
    expect(formatSchedulePattern(undefined, "en", en)).toBeNull();
  });

  it("renders weekly + single weekday + time range (en)", () => {
    const p: SchedulePattern = {
      repeatFrequency: "P1W",
      byDay: ["TU"],
      startTime: "19:00",
      endTime: "21:00",
      scheduleTimezone: "Asia/Singapore",
    };
    const out = formatSchedulePattern(p, "en", en);
    expect(out).toContain("Every Tue");
    expect(out).toMatch(/7\s*[ap]m/i);
    expect(out).toMatch(/9\s*[ap]m/i);
  });

  it("renders weekly + two weekdays with & (en)", () => {
    const p: SchedulePattern = {
      repeatFrequency: "P1W",
      byDay: ["TU", "TH"],
      startTime: "16:00",
      endTime: "18:00",
    };
    const out = formatSchedulePattern(p, "en", en);
    expect(out).toContain("Tue");
    expect(out).toContain("Thu");
    expect(out).toContain("&");
  });

  it("renders daily P1D without byDay", () => {
    const p: SchedulePattern = {
      repeatFrequency: "P1D",
      startTime: "10:00",
      endTime: "18:00",
    };
    const out = formatSchedulePattern(p, "en", en);
    expect(out).toMatch(/^Daily/);
    expect(out).toMatch(/10\s*[ap]m/i);
    expect(out).toMatch(/6\s*[ap]m/i);
  });

  it("renders monthly P1M with weekday", () => {
    const p: SchedulePattern = {
      repeatFrequency: "P1M",
      byDay: ["FR"],
      startTime: "19:00",
    };
    const out = formatSchedulePattern(p, "en", en);
    expect(out).toMatch(/^Monthly/);
    expect(out).toContain("Fri");
  });

  it("renders fortnightly P2W", () => {
    const p: SchedulePattern = {
      repeatFrequency: "P2W",
      byDay: ["SA"],
      startTime: "14:00",
    };
    const out = formatSchedulePattern(p, "en", en);
    expect(out).toMatch(/^Every other/);
    expect(out).toContain("Sat");
  });

  it("renders Chinese locale with Chinese weekday + 24h time", () => {
    const p: SchedulePattern = {
      repeatFrequency: "P1W",
      byDay: ["WE"],
      startTime: "19:00",
      endTime: "21:00",
    };
    const out = formatSchedulePattern(p, "zh", zh);
    // Chinese weekday should appear (周三 / 星期三 depending on locale data)
    expect(out).toMatch(/三/);
    // 24h time should appear (19:00 or similar)
    expect(out).toContain("19");
  });

  it("omits time when both startTime and endTime are absent", () => {
    const p: SchedulePattern = {
      repeatFrequency: "P1W",
      byDay: ["MO"],
    };
    const out = formatSchedulePattern(p, "en", en);
    expect(out).toContain("Mon");
    expect(out).not.toContain("·");
  });

  it("collapses identical start/end to single time", () => {
    const p: SchedulePattern = {
      repeatFrequency: "P1W",
      byDay: ["SU"],
      startTime: "14:00",
      endTime: "14:00",
    };
    const out = formatSchedulePattern(p, "en", en);
    expect(out).toMatch(/2\s*[ap]m/i);
    expect(out).not.toContain("–");
  });
});
