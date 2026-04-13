import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));
vi.mock("../../src/lib/categorize.js", () => ({
  categorizeEvent: vi.fn().mockReturnValue("nightlife"),
}));
vi.mock("../../src/lib/handlers/zouk.js", () => ({
  parseDateFromEveId: vi.fn((url: string) => {
    const m = url.match(/EVE\d+?(\d{8})(?:\/|$)/);
    if (m) {
      return `${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6, 8)}`;
    }
    const m2 = url.match(/\/EVE(\d+)/);
    if (m2 && m2[1].length >= 8) {
      const digits = m2[1];
      const datePart = digits.slice(-8);
      return `${datePart.slice(0, 4)}-${datePart.slice(4, 6)}-${datePart.slice(6, 8)}`;
    }
    return null;
  }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import {
  scrapeZouk,
  parseVenue,
  parseEventName,
  slugToTitle,
  buildStartTime,
} from "../../src/sources/zouk.js";

function makeZoukHtml(links: string[], images: string[] = []) {
  let html = "<html><body>";
  for (const link of links) {
    html += `<a href="${link}">Event</a>`;
  }
  for (const img of images) {
    html += `<img src="${img}" />`;
  }
  html += "</body></html>";
  return html;
}

describe("scrapeZouk", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("extracts events from HTML with EVE links", async () => {
    const html = makeZoukHtml(
      [
        "https://zoukgroup.com/singapore/zouk/event/EVE00120260418/dj-night",
        "https://zoukgroup.com/singapore/phuture/event/EVE00220260425/techno-friday",
      ],
      [
        "https://venueeventartist.com/imateq/event/img1.jpg",
        "https://venueeventartist.com/imateq/event/img2.jpg",
      ],
    );

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const result = await scrapeZouk();

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(2);

    // Verify first event shape
    const evt1 = insertedEvents[0];
    expect(evt1.title).toBe("Dj Night");
    expect(evt1.source).toBe("zouk");
    expect(evt1.source_id).toContain("EVE001");
    expect(evt1.is_free).toBe(false);
    expect(evt1.image_url).toBe("https://venueeventartist.com/imateq/event/img1.jpg");
    expect(evt1.source_url).toContain("zoukgroup.com");

    // Second event - venue should be parsed from URL
    const evt2 = insertedEvents[1];
    expect(evt2.title).toBe("Techno Friday");
    expect(evt2.image_url).toBe("https://venueeventartist.com/imateq/event/img2.jpg");
  });

  it("deduplicates identical links", async () => {
    const link = "https://zoukgroup.com/singapore/zouk/event/EVE00120260418/dj-night";
    const html = makeZoukHtml([link, link]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const result = await scrapeZouk();

    // Should deduplicate to 1 event
    expect(result.found).toBe(1);
  });

  it("returns zeros for empty HTML with no EVE links", async () => {
    const html = "<html><body><p>No events today</p></body></html>";

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const result = await scrapeZouk();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("returns zeros on HTTP error", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 503,
    });

    const result = await scrapeZouk();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("returns zeros on network failure", async () => {
    mockFetch.mockRejectedValueOnce(new Error("Connection refused"));

    const result = await scrapeZouk();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("skips links where date cannot be parsed from EVE id", async () => {
    // This link has no valid 8-digit date pattern
    const html = makeZoukHtml([
      "https://zoukgroup.com/singapore/zouk/event/EVE99/bad-link",
      "https://zoukgroup.com/singapore/zouk/event/EVE00120260501/good-link",
    ]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const result = await scrapeZouk();

    // Only the link with a valid date should be included
    expect(result.found).toBe(1);
    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].title).toBe("Good Link");
  });

  it("returns zeros when all links fail date parsing", async () => {
    // All links have EVE IDs that can't be parsed into a valid date
    const html = makeZoukHtml([
      "https://zoukgroup.com/singapore/zouk/event/EVE99/bad-date-1",
      "https://zoukgroup.com/singapore/zouk/event/EVE88/bad-date-2",
    ]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const result = await scrapeZouk();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("fetches from the correct URL with browser headers", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve("<html></html>"),
    });

    await scrapeZouk();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe("https://zoukgroup.com/singapore/events/");
    expect(options.headers["User-Agent"]).toContain("Mozilla");
  });

  it("sets start_time to 22:00 SGT for all events", async () => {
    const html = makeZoukHtml([
      "https://zoukgroup.com/singapore/zouk/event/EVE00120260418/friday-night",
    ]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    await scrapeZouk();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // 22:00 SGT = 14:00 UTC
    const startTime = new Date(insertedEvents[0].start_time);
    expect(startTime.getUTCHours()).toBe(14);
    expect(startTime.getUTCMinutes()).toBe(0);
  });
});

describe("parseVenue", () => {
  it('returns "Zouk Phuture" for phuture path', () => {
    expect(parseVenue("https://zoukgroup.com/singapore/phuture/event/EVE001")).toBe("Zouk Phuture");
  });

  it('returns "Zouk Capital" for capital path', () => {
    expect(parseVenue("https://zoukgroup.com/singapore/capital/event/EVE001")).toBe("Zouk Capital");
  });

  it("returns capitalized venue for unknown path", () => {
    expect(parseVenue("https://zoukgroup.com/singapore/redtail/event/EVE001")).toBe("Zouk Redtail");
  });

  it('returns "Zouk Singapore" when path does not match', () => {
    expect(parseVenue("https://zoukgroup.com/other/path")).toBe("Zouk Singapore");
  });
});

describe("parseEventName", () => {
  it("extracts and title-cases slug after EVE id", () => {
    expect(
      parseEventName("https://zoukgroup.com/singapore/zouk/event/EVE00120260418/dj-night"),
    ).toBe("Dj Night");
  });

  it("falls back to last path segment when no slug after EVE id", () => {
    expect(parseEventName("https://zoukgroup.com/singapore/zouk/event/EVE00120260418")).toBe(
      "EVE00120260418",
    );
  });
});

describe("slugToTitle", () => {
  it("converts hyphenated slug to title case", () => {
    expect(slugToTitle("my-cool-event")).toBe("My Cool Event");
  });
});

describe("buildStartTime", () => {
  it("returns ISO string for 22:00 SGT on the given date", () => {
    const result = buildStartTime("2026-04-20");
    const d = new Date(result);
    // 22:00 SGT (+08:00) = 14:00 UTC
    expect(d.getUTCFullYear()).toBe(2026);
    expect(d.getUTCMonth()).toBe(3); // April is 0-indexed month 3
    expect(d.getUTCDate()).toBe(20);
    expect(d.getUTCHours()).toBe(14);
    expect(d.getUTCMinutes()).toBe(0);
    expect(d.getUTCSeconds()).toBe(0);
  });
});
