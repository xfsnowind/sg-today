import { describe, it, expect } from "vitest";
import { getSingaporeHour } from "@/lib/event-utils";

describe("getSingaporeHour", () => {
  it("midnight UTC returns 8 (8am SGT)", () => {
    expect(getSingaporeHour("2026-04-15T00:00:00Z")).toBe(8);
  });

  it("noon UTC returns 20 (8pm SGT)", () => {
    expect(getSingaporeHour("2026-04-15T12:00:00Z")).toBe(20);
  });

  it("2am UTC returns 10 (10am SGT)", () => {
    expect(getSingaporeHour("2026-04-15T02:00:00Z")).toBe(10);
  });

  it("16:00 UTC returns 0 (midnight SGT, next day)", () => {
    expect(getSingaporeHour("2026-04-15T16:00:00Z")).toBe(0);
  });

  it("SGT timezone string 14:00+08:00 returns 14", () => {
    expect(getSingaporeHour("2026-04-15T14:00:00+08:00")).toBe(14);
  });
});
