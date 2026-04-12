import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import { scrapeNatGallery, slugFromRedirectUrl } from "../../src/sources/national-gallery.js";

function makeNGSResponse(
  events: Record<string, unknown>[],
  activities: Record<string, unknown>[] = [],
  total?: number,
): {
  events: Record<string, unknown>[];
  activities: Record<string, unknown>[];
  total: number;
} {
  return {
    events,
    activities,
    total: total ?? events.length + activities.length,
  };
}

const sampleEvents = [
  {
    title: "Impressions of Singapore",
    description: "A major exhibition exploring the nation's art heritage",
    date: "Now till 23 Aug 2026",
    time: "10am - 7pm",
    imgUrl: "/content/dam/ngs/impressions.jpg",
    categories: ["Exhibition"],
    redirectUrl: "https://www.nationalgallery.sg/whats-on/impressions-of-singapore",
  },
  {
    title: "Free Art Talk: Watercolours",
    description: "Complimentary guided tour of watercolour artworks",
    date: "25 Apr 2026",
    time: "2pm - 3pm",
    imgUrl: "https://cdn.nationalgallery.sg/watercolours.jpg",
    categories: ["Talk"],
    redirectUrl: "https://www.nationalgallery.sg/whats-on/art-talk-watercolours",
  },
];

const sampleActivities = [
  {
    title: "Kids Art Workshop",
    description: "Creative art session for children aged 5-12",
    date: "1 Apr - 30 Jun 2026",
    time: "10am - 12pm",
    imgUrl: "/content/dam/ngs/kids-workshop.jpg",
    categories: ["Workshop"],
    redirectUrl: "https://www.nationalgallery.sg/whats-on/kids-art-workshop",
  },
];

beforeEach(() => {
  vi.clearAllMocks();
});

describe("scrapeNatGallery", () => {
  it("scrapes events and activities, calls upsertEvents with correct shape", async () => {
    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return {
          ok: true,
          json: async () => makeNGSResponse(sampleEvents, sampleActivities, 3),
        };
      }
      // Page 2 returns empty
      return {
        ok: true,
        json: async () => makeNGSResponse([], [], 3),
      };
    });

    const result = await scrapeNatGallery();

    expect(result.found).toBe(3);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted).toHaveLength(3);

    // Verify first event — "Now till" date pattern
    const ev1 = inserted[0];
    expect(ev1.title).toBe("Impressions of Singapore");
    expect(ev1.source).toBe("natgallery");
    expect(ev1.source_id).toBe("impressions-of-singapore");
    expect(ev1.end_time).toContain("2026-08-23");
    expect(ev1.is_free).toBe(false);
    expect(ev1.is_sold_out).toBe(false);
    expect(ev1.image_url).toContain("impressions.jpg");
    expect(ev1.source_url).toContain("nationalgallery.sg");
    expect(ev1.description).toContain("art heritage");
    expect(ev1.raw_date_text).toBe("Now till 23 Aug 2026");
    expect(Array.isArray(ev1.category)).toBe(true);

    // Verify second event — free event detected from description
    const ev2 = inserted[1];
    expect(ev2.title).toBe("Free Art Talk: Watercolours");
    expect(ev2.start_time).toContain("2026-04-25");
    expect(ev2.is_free).toBe(true); // "Free" in title + "Complimentary" in desc
    expect(ev2.image_url).toBe("https://cdn.nationalgallery.sg/watercolours.jpg");

    // Verify activity (from activities array)
    const ev3 = inserted[2];
    expect(ev3.title).toBe("Kids Art Workshop");
    expect(ev3.source_id).toBe("kids-art-workshop");
  });

  it("returns zeros when no events found", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeNGSResponse([], [], 0),
    });

    const result = await scrapeNatGallery();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("handles HTTP error gracefully", async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
    });

    const result = await scrapeNatGallery();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("handles network failure gracefully", async () => {
    mockFetch.mockRejectedValue(new Error("Network error"));

    const result = await scrapeNatGallery();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("skips events without a date field", async () => {
    const noDateEvent = [
      {
        title: "TBD Event",
        description: "Date to be announced",
        // No date field
        imgUrl: "/images/tbd.jpg",
      },
    ];

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeNGSResponse(noDateEvent, [], 1),
    });

    const result = await scrapeNatGallery();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("deduplicates events by source_id", async () => {
    const duplicateEvents = [sampleEvents[0], sampleEvents[0]];

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return {
          ok: true,
          json: async () => makeNGSResponse(duplicateEvents, [], 2),
        };
      }
      return { ok: true, json: async () => makeNGSResponse([], [], 2) };
    });

    const result = await scrapeNatGallery();

    expect(result.found).toBe(1); // Only one unique event
  });

  it("paginates through multiple pages", async () => {
    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        // Return exactly PAGE_SIZE (20) items to trigger next page fetch
        const manyEvents = Array.from({ length: 20 }, (_, i) => ({
          title: `Event ${i + 1}`,
          description: `Description ${i + 1}`,
          date: `${i + 1} Apr 2026`,
          redirectUrl: `https://www.nationalgallery.sg/whats-on/event-${i + 1}`,
        }));
        return {
          ok: true,
          json: async () => makeNGSResponse(manyEvents, [], 25),
        };
      }
      if (callCount === 2) {
        const moreEvents = Array.from({ length: 5 }, (_, i) => ({
          title: `Event ${21 + i}`,
          description: `Description ${21 + i}`,
          date: `${21 + i} May 2026`,
          redirectUrl: `https://www.nationalgallery.sg/whats-on/event-${21 + i}`,
        }));
        return {
          ok: true,
          json: async () => makeNGSResponse(moreEvents, [], 25),
        };
      }
      return { ok: true, json: async () => makeNGSResponse([], [], 25) };
    });

    const result = await scrapeNatGallery();

    expect(result.found).toBe(25);
    expect(callCount).toBe(2);
  });

  it("resolves relative image URLs", async () => {
    const relativeImageEvent = [
      {
        title: "Art Show",
        date: "10 May 2026",
        imgUrl: "/content/dam/ngs/art-show.jpg",
        redirectUrl: "https://www.nationalgallery.sg/whats-on/art-show",
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, json: async () => makeNGSResponse(relativeImageEvent, [], 1) };
      }
      return { ok: true, json: async () => makeNGSResponse([], [], 1) };
    });

    const result = await scrapeNatGallery();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].image_url).toBe(
      "https://www.nationalgallery.sg/content/dam/ngs/art-show.jpg",
    );
  });
});

describe("slugFromRedirectUrl", () => {
  it("extracts last path segment from a valid URL", () => {
    expect(
      slugFromRedirectUrl(
        "https://www.nationalgallery.sg/whats-on/impressions-of-singapore",
        "fallback",
      ),
    ).toBe("impressions-of-singapore");
  });

  it("extracts slug from a URL with deeper path", () => {
    expect(
      slugFromRedirectUrl(
        "https://www.nationalgallery.sg/whats-on/exhibitions/art-show",
        "fallback",
      ),
    ).toBe("art-show");
  });

  it("truncates slug to 120 characters", () => {
    const longSlug = "a".repeat(200);
    expect(slugFromRedirectUrl(`https://example.com/${longSlug}`, "fallback")).toHaveLength(120);
  });

  it("falls back to sanitized title when URL is invalid", () => {
    expect(slugFromRedirectUrl("not-a-url", "Art Exhibition 2026")).toBe("art-exhibition-2026");
  });

  it("falls back to sanitized title when URL is empty", () => {
    expect(slugFromRedirectUrl("", "My Art Show")).toBe("my-art-show");
  });

  it("strips leading and trailing dashes from fallback", () => {
    expect(slugFromRedirectUrl("", "---Hello World---")).toBe("hello-world");
  });

  it("truncates fallback to 120 characters", () => {
    const longTitle = "word ".repeat(50);
    const result = slugFromRedirectUrl("", longTitle);
    expect(result.length).toBeLessThanOrEqual(120);
  });

  it("replaces non-alphanumeric characters with dashes in fallback", () => {
    expect(slugFromRedirectUrl("", "Art & Design: Exhibition!")).toBe("art-design-exhibition");
  });
});
