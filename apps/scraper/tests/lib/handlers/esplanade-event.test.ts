import { describe, it, expect } from "vitest";
import {
  filterEsplanadeEventUrls,
  isEsplanadeEventUrl,
  parseEsplanadeDate,
  extractEsplanadePrice,
} from "../../../src/lib/handlers/esplanade-event.js";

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

describe("extractEsplanadePrice", () => {
  it("returns null when no 'Tickets from' label is present", () => {
    expect(extractEsplanadePrice("<p>just an event</p>")).toBeNull();
  });

  it("parses 'Tickets from $52.20' (audit sample: Pixar)", () => {
    const html = `<a href="#tickets-and-prices">Tickets from $52.20</a>`;
    expect(extractEsplanadePrice(html)).toEqual({
      min: 52.2,
      max: 52.2,
      currency: "SGD",
    });
  });

  it("parses 'Tickets from $30' (whole number)", () => {
    expect(extractEsplanadePrice("<p>Tickets from $30</p>")).toEqual({
      min: 30,
      max: 30,
      currency: "SGD",
    });
  });

  it("returns the smallest amount when multiple 'Tickets from' labels appear", () => {
    // Mobile + desktop layouts each render their own label.
    const html = `<p>Tickets from $52.20</p><p>Tickets from $48</p>`;
    expect(extractEsplanadePrice(html)?.min).toBe(48);
    expect(extractEsplanadePrice(html)?.max).toBe(48);
  });

  it("returns null when 'Ticket' wording is unrelated (e.g. 'Ticket purchase limit 6')", () => {
    expect(extractEsplanadePrice("<p>Ticket purchase limit 6 per customer</p>")).toBeNull();
  });

  it("ignores out-of-range amounts", () => {
    // Sentinel / typo values must not slip through.
    expect(extractEsplanadePrice("Tickets from $99999")).toBeNull();
  });
});
