import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

const upsertEventsMock = vi.fn().mockResolvedValue({ created: 9, updated: 0 });
const upsertOccurrencesMock = vi.fn().mockResolvedValue({ created: 0 });

vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: upsertEventsMock,
  upsertOccurrences: upsertOccurrencesMock,
}));
vi.mock("../../src/lib/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({ eq: () => ({ single: async () => ({ data: { id: "x" } }) }) }),
      }),
    }),
  },
}));
vi.mock("../../src/lib/categorize.js", () => ({ categorizeEvent: vi.fn(() => ["family"]) }));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const { scrapeMandai } = await import("../../src/sources/mandai.js");

describe("scrapeMandai integration with real 2026-05-01 fixture", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    upsertEventsMock.mockResolvedValue({ created: 9, updated: 0 });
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
  });
});
