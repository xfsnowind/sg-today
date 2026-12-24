import { describe, it, expect, beforeEach } from "vitest";
import {
  filterEsplanadeEventUrls,
  isEsplanadeEventUrl,
  parseEsplanadeDate,
} from "../../../src/lib/handlers/esplanade-event.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../../src/lib/health/structure-warnings.js";

describe("isEsplanadeEventUrl", () => {
  it("accepts /whats-on/<year>/<slug> URLs", () => {
    expect(isEsplanadeEventUrl("https://www.esplanade.com/whats-on/2026/pixar-in-concert")).toBe(
      true,
    );
  });

  it("accepts festival URLs '/whats-on/festivals-and-series/<festival>/<year>/<slug>'", () => {
    expect(
      isEsplanadeEventUrl(
        "https://www.esplanade.com/whats-on/festivals-and-series/festivals/2026/a-tapestry-of-sacred-music",
      ),
    ).toBe(true);
  });

  it("rejects non-event URLs", () => {
    expect(isEsplanadeEventUrl("https://www.esplanade.com/")).toBe(false);
    expect(isEsplanadeEventUrl("https://www.esplanade.com/visit-esplanade/venues")).toBe(false);
    expect(isEsplanadeEventUrl("https://www.esplanade.com/whats-on")).toBe(false);
    expect(isEsplanadeEventUrl("https://www.esplanade.com/whats-on/2026")).toBe(false);
  });
});

describe("filterEsplanadeEventUrls", () => {
  it("keeps only events from minYear onwards", () => {
    const urls = [
      "https://www.esplanade.com/whats-on/2023/old-event",
      "https://www.esplanade.com/whats-on/2026/current-event",
      "https://www.esplanade.com/whats-on/2027/future-event",
      "https://www.esplanade.com/visit-esplanade/venues",
    ];
    expect(filterEsplanadeEventUrls(urls, 2026)).toEqual([
      "https://www.esplanade.com/whats-on/2026/current-event",
      "https://www.esplanade.com/whats-on/2027/future-event",
    ]);
  });

  it("keeps festival/series URLs that pass the year cutoff", () => {
    const urls = [
      "https://www.esplanade.com/whats-on/festivals-and-series/festivals/2025/old-festival",
      "https://www.esplanade.com/whats-on/festivals-and-series/festivals/2026/flipside",
    ];
    expect(filterEsplanadeEventUrls(urls, 2026)).toEqual([
      "https://www.esplanade.com/whats-on/festivals-and-series/festivals/2026/flipside",
    ]);
  });
});

describe("parseEsplanadeDate", () => {
  it("parses '6/25/2026 12:00:00 AM +08:00' (audit sample: Pixar in Concert)", () => {
    expect(parseEsplanadeDate("6/25/2026 12:00:00 AM +08:00")).toBe(
      "2026-06-25T00:00:00.000+08:00",
    );
  });

  it("parses afternoon time with PM: '12/3/2026 7:30:00 PM +08:00'", () => {
    expect(parseEsplanadeDate("12/3/2026 7:30:00 PM +08:00")).toBe("2026-12-03T19:30:00.000+08:00");
  });

  it("parses single-digit month and day: '1/5/2026 9:00:00 AM +08:00'", () => {
    expect(parseEsplanadeDate("1/5/2026 9:00:00 AM +08:00")).toBe("2026-01-05T09:00:00.000+08:00");
  });

  it("handles '12:00:00 AM' as 00:00 (midnight)", () => {
    expect(parseEsplanadeDate("3/15/2026 12:00:00 AM +08:00")).toBe(
      "2026-03-15T00:00:00.000+08:00",
    );
  });

  it("handles '12:00:00 PM' as 12:00 (noon)", () => {
    expect(parseEsplanadeDate("3/15/2026 12:00:00 PM +08:00")).toBe(
      "2026-03-15T12:00:00.000+08:00",
    );
  });

  it("returns null on null/undefined input", () => {
    expect(parseEsplanadeDate(null)).toBeNull();
    expect(parseEsplanadeDate(undefined)).toBeNull();
  });

  it("returns null on malformed input", () => {
    expect(parseEsplanadeDate("not a date")).toBeNull();
    expect(parseEsplanadeDate("2026-06-25")).toBeNull();
  });
});

/** #598: "2/30/2027" was written as "2027-02-30T…", which Postgres refuses with the whole batch. */
describe("parseEsplanadeDate: a day that is not on the calendar", () => {
  beforeEach(() => resetStructureWarnings());
  const named = () => drainStructureWarnings().map((w) => [w.source, w.kind, w.detail, w.sample]);

  it.each([["2/30/2027 7:30:00 PM +08:00"], ["4/31/2027 7:30:00 PM +08:00"]])(
    "gives no start for '%s'",
    (raw) => {
      expect(parseEsplanadeDate(raw)).toBeNull();
      expect(named()).toEqual([]);
      parseEsplanadeDate(raw, { source: "visitsg", event: "SOLO" });
      expect(named()).toEqual([
        ["visitsg", "unwritten", expect.stringContaining("no date was read"), `SOLO: ${raw}`],
      ]);
    },
  );

  it("ends a run on the last day of that month", () => {
    const raw = "4/31/2027 10:00:00 PM +08:00";
    expect(parseEsplanadeDate(raw, { end: true, source: "esplanade", event: "SOLO" })).toBe(
      "2027-04-30T22:00:00.000+08:00",
    );
    expect(named()).toEqual([
      ["esplanade", "unwritten", expect.stringContaining("ends on 2027-04-30"), `SOLO: ${raw}`],
    ]);
  });

  it("reads 29 Feb of a leap year", () => {
    const raw = "2/29/2028 7:30:00 PM +08:00";
    expect(parseEsplanadeDate(raw)).toBe("2028-02-29T19:30:00.000+08:00");
    expect(parseEsplanadeDate(raw, { end: true })).toBe("2028-02-29T19:30:00.000+08:00");
  });
});
