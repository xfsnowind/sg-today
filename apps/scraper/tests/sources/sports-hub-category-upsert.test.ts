/**
 * #86 — the Kallang CMS tag reaches the STORED category.
 *
 * sportshub classifies a card by its CMS tag (`Entertainment`, `Sport`, ...),
 * and the 6f5b37c2 arena rule depends on it: an Entertainment card at an arena
 * is a show even when the title only names the artist. `upsertEvents`
 * recomputes every category, and it used to do so from the bare title, so the
 * tag never reached a row. That rule's own tests call `categorizeEvent`
 * directly, which is why they stayed green while no row ever got it.
 *
 * Real `parseCardListingJson` / `parseEventCards`, `categorizeEvent` and
 * `upsertEvents`. Offline: supabase and the category caches are mocked and
 * nothing calls fetch.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockUpsert } = vi.hoisted(() => ({ mockUpsert: vi.fn() }));

vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: vi.fn().mockImplementation(() => ({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ in: vi.fn().mockResolvedValue({ data: [], error: null }) }),
      }),
      upsert: mockUpsert,
    })),
  },
}));
vi.mock("../../src/lib/category/category-keyword-cache.js", () => ({
  loadCategoryKeywords: vi.fn().mockResolvedValue([]),
  touchCategoryKeywords: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/category/category-fix-buffer.js", () => ({
  enqueueSuspicious: vi.fn(),
  flushAll: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/deepseek/deepseek-category-cache.js", () => ({
  getCachedDeepSeekCategory: vi.fn().mockResolvedValue(null),
}));
vi.mock("../../src/lib/autofix/date-backstop.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/occurrences/occurrence-backstop.js", () => ({
  applyOccurrenceAutoFix: vi.fn().mockResolvedValue(undefined),
}));

import { parseCardListingJson, parseEventCards } from "../../src/sources/sports-hub.js";
import { upsertEvents } from "../../src/lib/store/upsert.js";

function aemListing(cards: Record<string, unknown>[]): string {
  const escaped = JSON.stringify({ cardList: cards })
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;");
  return `<html><body><div data-cmp-is="cardListing" data-props="${escaped}"></div></body></html>`;
}

async function storedCategory(events: Parameters<typeof upsertEvents>[0]): Promise<string[]> {
  await upsertEvents(events);
  const rows = mockUpsert.mock.calls[0][0] as Array<{ category: string[] }>;
  return rows[0].category;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockUpsert.mockImplementation(() => ({
    select: vi.fn().mockResolvedValue({ data: [], error: null }),
  }));
});

describe("sportshub CMS tag survives upsertEvents (#86)", () => {
  it("an Entertainment card at an arena is stored as music, with no keyword in the text", async () => {
    const events = parseCardListingJson(
      aemListing([
        {
          title: "Maroon 5 Asia 2027",
          description: "Maroon 5 returns to Singapore.",
          dates: ["2027-02-14"],
          venue: "National Stadium",
          tag: { name: "Entertainment" },
          webDetailPath: "/en/things-to-do/events/maroon-5-asia-2027.html",
        },
      ]),
    );

    expect(await storedCategory(events)).toContain("music");
  });

  it("a Sport card is stored as sports — HSBC SVNS was stored as ['workshops'] on 2026-12-19", async () => {
    // Title and description copied from the live listing, 2026-12-20.
    const events = parseCardListingJson(
      aemListing([
        {
          title: "HSBC SVNS Singapore 2027",
          description:
            "Get ready for two days of world-class rugby action as HSBC SVNS Singapore returns to the National Stadium at The Kallang on 30 and 31 January 2027!",
          dates: ["2027-01-30", "2027-01-31"],
          venue: "National Stadium",
          priceType: "Payable",
          tag: { name: "Sport" },
          webDetailPath: "/en/things-to-do/events/hsbc-svns-singapore-2027.html",
        },
      ]),
    );

    expect(await storedCategory(events)).toContain("sports");
  });

  it("the legacy listing's tag is honoured the same way", async () => {
    const events = parseEventCards(`
      <div class="event-card col-lg-4">
        <div class="event-card__banner"><span class="tags__item events">Sport</span></div>
        <div class="event-card__body">
          <a class="event-card__title" href="/events/hsbc-svns-singapore-2027">HSBC SVNS Singapore 2027</a>
          <div class="event-card__location">National Stadium</div>
          <div class="event-card__time">30 Jan 2027</div>
          <div class="event-card__desc">Two days of world-class rugby action.</div>
        </div>
      </div>`);

    expect(await storedCategory(events)).toContain("sports");
  });
});

/**
 * #259 — the venue is stored at the end of the description and nowhere else in the
 * row, and the arena rule reads it there. The cut at 500 characters took it off every
 * long text: 9 of 107 stored rows on 2026-12-23, six of them concerts.
 */
describe("sportshub's venue survives a long description (#259)", () => {
  // No tour, live, concert or band, as on the real Maroon 5 card.
  const LONG = "Get ready for a night with all the hits that fans know by heart. "
    .repeat(10)
    .trim();
  const VENUE = "Singapore Indoor Stadium";

  const aemCard = (description: string, venue = VENUE) =>
    parseCardListingJson(
      aemListing([
        {
          title: "Maroon 5 Asia 2027",
          description,
          dates: ["2027-02-14"],
          venue,
          tag: { name: "Entertainment" },
          webDetailPath: "/en/things-to-do/events/maroon-5-asia-2027.html",
        },
      ]),
    );
  const legacyCard = (description: string) =>
    parseEventCards(`
      <div class="event-card col-lg-4">
        <div class="event-card__banner"><span class="tags__item events">Entertainment</span></div>
        <div class="event-card__body">
          <a class="event-card__title" href="/events/maroon-5-asia-2027">Maroon 5 Asia 2027</a>
          <div class="event-card__location">${VENUE}</div>
          <div class="event-card__time">14 Feb 2027</div>
          <div class="event-card__desc">${description}</div>
        </div>
      </div>`);

  it.each([
    ["the AEM listing", aemCard],
    ["the legacy listing", legacyCard],
  ])("%s: the text makes room for it, and the show is stored as music", async (_from, read) => {
    const events = read(LONG);
    const { description } = events[0];
    expect(description).toHaveLength(500);
    expect(description).toMatch(/^Get ready .+ \(Singapore Indoor Stadium\)$/);
    expect(await storedCategory(events)).toContain("music");
  });

  it("does not cut an emoji in half to make room", () => {
    const [event] = aemCard("🎤".repeat(300));
    expect(event.description).toBe(`${"🎤".repeat(236)} (${VENUE})`);
  });

  it.each([
    ["with", LONG],
    ["without", ""],
  ])("keeps to 500 characters %s a text when the venue field holds a longer one", (_w, text) => {
    const [event] = aemCard(text, "Gate 5, then left. ".repeat(40));
    expect(event.description).toHaveLength(500);
  });

  it("leaves a text alone that fits with its venue, to the last character", () => {
    const fits = LONG.slice(0, 500 - ` (${VENUE})`.length);
    expect(aemCard(fits)[0].description).toBe(`${fits} (${VENUE})`);
  });
});
