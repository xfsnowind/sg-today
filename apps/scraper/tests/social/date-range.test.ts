import { describe, it, expect } from "vitest";
import { dateRangeOf } from "../../src/social/theme-window.js";

const ev = (start_time: string) => ({ start_time });

describe("dateRangeOf", () => {
  it("spans the earliest to the latest start, in SGT, whatever the order", () => {
    expect(
      dateRangeOf([
        ev("2027-04-13T12:00:00+00:00"),
        ev("2026-10-07T11:00:00+00:00"),
        ev("2026-12-03T12:00:00+00:00"),
      ]),
    ).toBe("7 Oct — 13 Apr");
  });

  it("uses the SGT calendar day, not the UTC one", () => {
    // 2026-10-06T17:00Z is 1am on 7 Oct in Singapore.
    expect(dateRangeOf([ev("2026-10-06T17:00:00+00:00")])).toBe("7 Oct");
  });

  it("collapses a single day and is empty for no events", () => {
    expect(dateRangeOf([ev("2026-10-07T11:00:00+00:00"), ev("2026-10-07T13:00:00+00:00")])).toBe(
      "7 Oct",
    );
    expect(dateRangeOf([])).toBe("");
  });
});
