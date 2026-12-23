import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null }) }) }),
      }),
    }),
  },
}));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/category/categorize.js", () => ({
  categorizeEvent: vi.fn().mockReturnValue(["others"]),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/store/upsert.js";
import {
  parseMuseumCards,
  parseFestCards,
  maxFestPage,
  normalizeMediaUrl,
  scrapeHeritageMuseum,
} from "../../src/sources/heritage.js";
import type { EventInsert } from "@sg-today/types";

const MUSEUM_CARD = `
<div class="card">
  <div class="card__image">
    <img data-desktop="/changichapelmuseum/-/media/ccm2021/common/changi-chapel-courtyard.jpg?w=450" src="/changichapelmuseum/-/media/ccm2021/common/changi-chapel-courtyard.jpg?w=450" />
  </div>
  <div class="card__desc">
    <a class='title' href='/changichapelmuseum/whats-on/exhibitions/changi-chapel'>Changi Chapel </a>
    <p class="text">This chapel is modelled after St George's Church.</p>
  </div>
</div>
<div class="card">
  <div class="card__image">
    <img data-desktop="/changichapelmuseum/-/media/ccm2021/exhibition/the-interned.jpg?w=450" />
  </div>
  <div class="card__desc">
    <a class="title" href="/changichapelmuseum/whats-on/exhibitions/the-interned">The Interned</a>
    <p class="text">Life as a prisoner of war.</p>
  </div>
</div>`;

const FEST_CARD = `
<div class="card-body">
  <h4>A Bump Through Time <i class="fas fa-star"></i></h4>
  <p><strong>9, 16, 23 May • 03:30pm<span hidden> •  <i class="fa fa-map-marker-alt"></i></strong></span></p>
  <p class="line-clamp-4">Blending performance, play and place.</p>
  <a href="/sgheritagefest/programmes/a-bump-through-time" class="btn">Find out more</a>
</div>`;

const FEST_PAGINATION = `
<ul class="pagination">
  <li class="page-item active"><a class="page-link" href="/sgheritagefest/programmes?page=1">1</a></li>
  <li class="page-item"><a class="page-link" href="/sgheritagefest/programmes?page=2">2</a></li>
  <li class="page-item"><a class="page-link" href="/sgheritagefest/programmes?page=3">3</a></li>
</ul>`;

beforeEach(() => {
  mockFetch.mockReset();
  vi.mocked(upsertEvents).mockClear().mockResolvedValue({ created: 0, updated: 0 });
});

describe("normalizeMediaUrl", () => {
  it("prefixes relative -/media paths with the heritage origin", () => {
    expect(normalizeMediaUrl("/changichapelmuseum/-/media/x.jpg?w=450")).toBe(
      "https://www.heritage.sg/changichapelmuseum/-/media/x.jpg?w=450",
    );
  });
  it("upgrades http to https and leaves absolute https alone", () => {
    expect(normalizeMediaUrl("http://www.heritage.sg/x.png")).toBe("https://www.heritage.sg/x.png");
    expect(normalizeMediaUrl("https://www.heritage.sg/x.png")).toBe(
      "https://www.heritage.sg/x.png",
    );
  });
  it("returns null for empty", () => {
    expect(normalizeMediaUrl("")).toBeNull();
  });
});

describe("parseMuseumCards", () => {
  it("extracts title, detail url, image, description from single- and double-quoted attrs", () => {
    const cards = parseMuseumCards(MUSEUM_CARD, "changichapelmuseum");
    expect(cards).toHaveLength(2);
    expect(cards[0].title).toBe("Changi Chapel");
    expect(cards[0].detailPath).toBe("/changichapelmuseum/whats-on/exhibitions/changi-chapel");
    expect(cards[0].image).toBe(
      "https://www.heritage.sg/changichapelmuseum/-/media/ccm2021/common/changi-chapel-courtyard.jpg?w=450",
    );
    expect(cards[1].title).toBe("The Interned");
  });

  it("tolerates an empty listing (BBB-style) with no cards", () => {
    expect(parseMuseumCards("<title>Exhibitions</title><div></div>", "brasbasahbugis")).toEqual([]);
  });
});

describe("parseFestCards", () => {
  it("extracts title, date prose, description, detail url", () => {
    const cards = parseFestCards(FEST_CARD);
    expect(cards).toHaveLength(1);
    expect(cards[0].title).toBe("A Bump Through Time");
    expect(cards[0].dateProse).toContain("9, 16, 23 May");
    expect(cards[0].detailPath).toBe("/sgheritagefest/programmes/a-bump-through-time");
  });
});

describe("maxFestPage", () => {
  it("returns the highest ?page=N across pagination links", () => {
    expect(maxFestPage(FEST_PAGINATION)).toBe(3);
  });
  it("returns 1 when no pagination present", () => {
    expect(maxFestPage("<div>no pages</div>")).toBe(1);
  });
});

describe("scrapeHeritageMuseum", () => {
  it("fetches each museum sub-site and upserts all-day exhibitions tagged heritage-museum", async () => {
    // 3 museum sub-sites are fetched; return the same card markup for each.
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      text: () => Promise.resolve(MUSEUM_CARD),
    });
    const res = await scrapeHeritageMuseum();
    expect(res.found).toBeGreaterThan(0);
    expect(upsertEvents).toHaveBeenCalled();
    const upserted = vi.mocked(upsertEvents).mock.calls[0][0] as EventInsert[];
    expect(upserted.every((e) => e.source === "heritage-museum")).toBe(true);
    // All-day: no end_time, not recurring.
    expect(upserted.every((e) => e.end_time == null)).toBe(true);
    expect(upserted.every((e) => e.is_recurring !== true)).toBe(true);
  });

  it("does not throw on a fetch error for one sub-site", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500, text: () => Promise.resolve("") });
    const res = await scrapeHeritageMuseum();
    expect(res.found).toBe(0);
  });
});
