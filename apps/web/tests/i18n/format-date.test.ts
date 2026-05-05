import { describe, expect, it } from "vitest";
import { formatDateRange, formatMonthDay, formatRelativeDays } from "@/lib/format-date";

describe("formatMonthDay", () => {
  it("renders English month/day", () => {
    expect(formatMonthDay(new Date("2026-06-23T00:00:00+08:00"), "en")).toBe("23 Jun");
  });
  it("renders Chinese month/day", () => {
    expect(formatMonthDay(new Date("2026-06-23T00:00:00+08:00"), "zh")).toBe("6月23日");
  });
});

describe("formatDateRange", () => {
  it("renders English range", () => {
    expect(
      formatDateRange(
        new Date("2026-06-23T00:00:00+08:00"),
        new Date("2026-06-30T00:00:00+08:00"),
        "en",
      ),
    ).toBe("23 Jun → 30 Jun");
  });
  it("renders Chinese range", () => {
    expect(
      formatDateRange(
        new Date("2026-06-23T00:00:00+08:00"),
        new Date("2026-06-30T00:00:00+08:00"),
        "zh",
      ),
    ).toBe("6月23日 → 6月30日");
  });
});

describe("formatRelativeDays", () => {
  it("English: 'opened 3d ago'", () => {
    expect(formatRelativeDays(3, "en", "opened")).toBe("opened 3d ago");
  });
  it("Chinese: '3 天前开放'", () => {
    expect(formatRelativeDays(3, "zh", "opened")).toBe("3 天前开放");
  });
  it("English: 'opens in 5d'", () => {
    expect(formatRelativeDays(-5, "en", "opens")).toBe("opens in 5d");
  });
});
