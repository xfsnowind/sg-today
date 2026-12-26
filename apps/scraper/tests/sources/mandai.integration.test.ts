import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

const upsertEventsMock = vi.fn().mockResolvedValue({ created: 9, updated: 0 });
const upsertOccurrencesMock = vi.fn().mockResolvedValue({ created: 0 });

vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: upsertEventsMock,
  upsertOccurrences: upsertOccurrencesMock,
}));
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({ eq: () => ({ single: async () => ({ data: { id: "x" } }) }) }),
      }),
    }),
  },
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const { scrapeMandai } = await import("../../src/sources/mandai.js");

describe("scrapeMandai integration with real 2026-05-01 fixture", () => {
  // The day the page was recorded. An event that is on starts at the SGT midnight of the
  // run's day, which the check below took for `Date.now()` in the first minute of a day.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-05-01T12:00:00+08:00") });
    vi.clearAllMocks();
    upsertEventsMock.mockResolvedValue({ created: 9, updated: 0 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("inserts exactly 9 valid events, drops 5 non-event cards", async () => {
    const html = readFileSync(join(__dirname, "../fixtures/mandai-events-2026-05-01.html"), "utf8");
    mockFetch.mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(html) });

    const result = await scrapeMandai();

    expect(result.found).toBe(9);
    const inserted = upsertEventsMock.mock.calls[0][0];
    expect(inserted).toHaveLength(9);

    const titles = inserted.map((e: { title: string }) => e.title).sort();
    expect(titles).toEqual([
      "AI Robodogs Now at Exploria & Curiosity Cove",
      "It's a Capy Celebration",
      "Leopard Keeper Talk",
      "Meet Our Pango-pup!",
      "Minecraft Experience: Villager Rescue",
      "PLUME Cocktail Masterclass at Crimson",
      "Ranger Buddies Quest",
      "Save Our Songbirds",
      "Songbird Discovery Booth",
    ]);

    for (const ev of inserted) {
      expect(ev.raw_date_text, `${ev.title} missing raw_date_text`).toBeTruthy();
      // DB column events.currency is NOT NULL; passing null/undefined fails the upsert.
      expect(ev.currency, `${ev.title} currency must be a string, not null/undefined`).toBe("SGD");
    }

    const now = Date.now();
    for (const ev of inserted) {
      const ts = new Date(ev.start_time).getTime();
      expect(Math.abs(ts - now), `${ev.title} start_time looks like Date.now()`).toBeGreaterThan(
        60_000,
      );
    }

    const plume = inserted.find((e: { title: string }) => e.title.includes("PLUME"));
    expect(new Date(plume!.start_time).getUTCFullYear()).toBe(2026);
    expect(plume!.price_min).toBe(50);
    expect(plume!.price_max).toBe(50);
    expect(plume!.is_free).toBe(false);

    // Source URL routing: events without their own detail page must NOT fall back
    // to the global events index — they should land on the venue-specific page so
    // users see content related to where the event actually takes place.
    const byTitle = (t: string) => inserted.find((e: { title: string }) => e.title === t)!;

    expect(byTitle("Save Our Songbirds").source_url).toBe(
      "https://www.mandai.com/en/bird-paradise.html",
    );
    expect(byTitle("Songbird Discovery Booth").source_url).toBe(
      "https://www.mandai.com/en/bird-paradise.html",
    );
    expect(byTitle("Leopard Keeper Talk").source_url).toBe(
      "https://www.mandai.com/en/see-and-do/keeper-talks.html",
    );
    // Mandai's own ctaLink for AI Robodogs points to a global ticketing index;
    // the resolver overrides this to the most relevant location landing page.
    expect(byTitle("AI Robodogs Now at Exploria & Curiosity Cove").source_url).toBe(
      "https://www.mandai.com/en/exploria.html",
    );
    // Sanity: events that DO have a real detail page are passed through unchanged.
    expect(byTitle("It's a Capy Celebration").source_url).toBe(
      "https://www.mandai.com/en/discover-mandai/events/river-wonders/welcome-to-the-capy-crew.html",
    );
    expect(byTitle("Meet Our Pango-pup!").source_url).toBe(
      "https://www.mandai.com/en/discover-mandai/events/night-safari/meet-our-pango-pup.html",
    );

    // Nothing should still be falling back to the events index page after this fix.
    for (const ev of inserted) {
      expect(
        ev.source_url,
        `${ev.title} still falls back to events.html — fix the resolver`,
      ).not.toBe("https://www.mandai.com/en/discover-mandai/events.html");
    }
  });
});
