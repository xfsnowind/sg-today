import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import { scrapeGBTB, slugFromUrl } from "../../src/sources/gardens-by-the-bay.js";

function makeGBTBResponse(
  items: Record<string, unknown>[],
  opts?: { totalPages?: number; currentPageNum?: number },
): {
  items: Record<string, unknown>[];
  totalPages: number;
  currentPageNum: number;
  resultTotal: number;
} {
  return {
    items,
    totalPages: opts?.totalPages ?? 1,
    currentPageNum: opts?.currentPageNum ?? 1,
    resultTotal: items.length,
  };
}

const sampleItems = [
  {
    title: "Sakura Matsuri",
    detail: "Floral display celebrating cherry blossoms",
    info: '<span class="gbb-event">Fri, 13 Mar - Wed, 15 Apr 2026</span> <span class="gbb-hours">9.00am - 9.00pm</span> <span class="gbb-location">Flower Dome</span>',
    imagePath16x9: "/content/dam/gbtb/sakura-16x9.jpg",
    imagePath1x1: "/content/dam/gbtb/sakura-1x1.jpg",
    url: "/en/things-to-do/calendar-of-events/sakura.html",
    note: "Experience the beauty of cherry blossoms in Flower Dome",
    categoryLabel: "Floral Display",
  },
  {
    title: "Mid-Autumn Festival",
    detail: "Lanterns and mooncakes",
    info: '<span class="gbb-event">20 Sep 2026</span> <span class="gbb-hours">6.00pm - 10.00pm</span> <span class="gbb-location">Supertree Grove</span>',
    imagePath16x9: "/content/dam/gbtb/mid-autumn-16x9.jpg",
    url: "/en/things-to-do/calendar-of-events/mid-autumn.html",
    note: "Celebrate with lantern displays at Supertree Grove. Free admission",
    categoryLabel: "Festival",
  },
];

beforeEach(() => {
  vi.clearAllMocks();
});

describe("scrapeGBTB", () => {
  it("scrapes events successfully and calls upsertEvents with correct shape", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse(sampleItems),
    });

    const result = await scrapeGBTB();

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted).toHaveLength(2);

    // Verify first event shape
    const ev1 = inserted[0];
    expect(ev1.title).toBe("Sakura Matsuri");
    expect(ev1.source).toBe("gbtb");
    expect(ev1.source_id).toBe("sakura");
    expect(ev1.start_time).toContain("2026-03-13");
    expect(ev1.start_time).toContain("09:00:00+08:00");
    expect(ev1.end_time).toContain("2026-04-15");
    expect(ev1.end_time).toContain("21:00:00+08:00");
    expect(ev1.is_free).toBe(false);
    expect(ev1.is_sold_out).toBe(false);
    expect(ev1.image_url).toBe(
      "https://www.gardensbythebay.com.sg/content/dam/gbtb/sakura-16x9.jpg",
    );
    expect(ev1.source_url).toContain("gardensbythebay.com.sg");
    expect(ev1.ticket_url).toBe(ev1.source_url);
    expect(ev1.description).toContain("cherry blossoms");
    expect(Array.isArray(ev1.category)).toBe(true);
    expect(ev1.raw_date_text).toBeTruthy();

    // Verify second event — single date, free event
    const ev2 = inserted[1];
    expect(ev2.title).toBe("Mid-Autumn Festival");
    expect(ev2.source_id).toBe("mid-autumn");
    expect(ev2.start_time).toContain("2026-09-20");
    expect(ev2.start_time).toContain("18:00:00+08:00");
    expect(ev2.is_free).toBe(true); // "Free" in note
  });

  it("returns zeros when no events found", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([]),
    });

    const result = await scrapeGBTB();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("handles HTTP error gracefully", async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
    });

    const result = await scrapeGBTB();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("handles network failure gracefully", async () => {
    mockFetch.mockRejectedValue(new Error("DNS resolution failed"));

    const result = await scrapeGBTB();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("paginates through multiple pages", async () => {
    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return {
          ok: true,
          json: async () =>
            makeGBTBResponse([sampleItems[0]], { totalPages: 2, currentPageNum: 1 }),
        };
      }
      if (callCount === 2) {
        return {
          ok: true,
          json: async () =>
            makeGBTBResponse([sampleItems[1]], { totalPages: 2, currentPageNum: 2 }),
        };
      }
      return {
        ok: true,
        json: async () => makeGBTBResponse([]),
      };
    });

    const result = await scrapeGBTB();

    expect(result.found).toBe(2);
    expect(callCount).toBe(2);
  });

  it("falls back to searchResults when items is empty", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [],
        searchResults: sampleItems,
        totalPages: 1,
        currentPageNum: 1,
        resultTotal: 2,
      }),
    });

    const result = await scrapeGBTB();

    expect(result.found).toBe(2);
  });

  it("uses imagePath1x1 when imagePath16x9 is not available", async () => {
    const itemWithout16x9 = {
      ...sampleItems[0],
      imagePath16x9: undefined,
      imagePath1x1: "/content/dam/gbtb/sakura-1x1.jpg",
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([itemWithout16x9]),
    });

    const result = await scrapeGBTB();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].image_url).toContain("sakura-1x1.jpg");
  });

  it("uses absolute image URL from item.image when imagePath fields are missing", async () => {
    const itemWithAbsoluteImage = {
      title: "Light Show",
      info: '<span class="gbb-event">20 May 2026</span>',
      imagePath16x9: undefined,
      imagePath1x1: undefined,
      image: "https://cdn.example.com/light-show.jpg",
      url: "/en/things-to-do/calendar-of-events/light-show.html",
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([itemWithAbsoluteImage]),
    });

    const result = await scrapeGBTB();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].image_url).toBe("https://cdn.example.com/light-show.jpg");
  });

  it("uses relative image URL from item.image with BASE_URL prefix", async () => {
    const itemWithRelativeImage = {
      title: "Garden Rhapsody",
      info: '<span class="gbb-event">25 May 2026</span>',
      imagePath16x9: undefined,
      imagePath1x1: undefined,
      image: "/content/dam/gbtb/rhapsody.jpg",
      url: "/en/things-to-do/calendar-of-events/garden-rhapsody.html",
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([itemWithRelativeImage]),
    });

    const result = await scrapeGBTB();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].image_url).toBe(
      "https://www.gardensbythebay.com.sg/content/dam/gbtb/rhapsody.jpg",
    );
  });

  it("generates slug from title when url is missing", async () => {
    const itemWithoutUrl = {
      title: "Special Night Event",
      info: '<span class="gbb-event">15 Apr 2026</span>',
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([itemWithoutUrl]),
    });

    const result = await scrapeGBTB();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].source_id).toBe("special-night-event");
  });

  it("falls back to parseDateRange when extractDateTime pipeline returns null", async () => {
    // info text too short (< 3 chars after stripping HTML) makes extractDateTime return null
    const itemWithNoDate = {
      title: "Mystery Event",
      info: "",
      url: "/en/things-to-do/calendar-of-events/mystery.html",
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([itemWithNoDate]),
    });

    const result = await scrapeGBTB();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].title).toBe("Mystery Event");
    // parseDateRange falls back to today's date when no date pattern is found
    expect(inserted[0].start_time).toBeTruthy();
    expect(inserted[0].source_id).toBe("mystery");
  });
});

describe("slugFromUrl", () => {
  it("extracts slug from a standard GBTB page path", () => {
    expect(slugFromUrl("/en/things-to-do/calendar-of-events/sakura.html")).toBe("sakura");
  });

  it("strips .html extension", () => {
    expect(slugFromUrl("/en/events/mid-autumn.html")).toBe("mid-autumn");
  });

  it("returns last path segment for paths without .html", () => {
    expect(slugFromUrl("/en/things-to-do/calendar-of-events/some-event")).toBe("some-event");
  });

  it("handles single segment path", () => {
    expect(slugFromUrl("/sakura.html")).toBe("sakura");
  });

  it("handles path with trailing slash segments filtered out", () => {
    expect(slugFromUrl("/en/events/night-lights.html")).toBe("night-lights");
  });

  it("falls back to sanitized string when path segments are empty", () => {
    // An empty string yields no segments after filter(Boolean), so pop() returns undefined
    // Then fallback: replace non-alphanumeric with dash, slice to 80
    const result = slugFromUrl("");
    expect(typeof result).toBe("string");
  });
});
