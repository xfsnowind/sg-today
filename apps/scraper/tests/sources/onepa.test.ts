import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            single: () => Promise.resolve({ data: null }),
          }),
        }),
      }),
    }),
  },
}));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { scrapeOnePA, sgtFromUtcSlot, stripOnepaHtml } from "../../src/sources/onepa.js";
import { upsertEvents } from "../../src/lib/store/upsert.js";
import {
  drainFetchFailures,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";

const TOKEN = "anonymous.jwt.token";

function mockToken() {
  return {
    ok: true,
    json: () => Promise.resolve({ access_token: TOKEN }),
  };
}

function makeEvent(overrides: Record<string, unknown> = {}) {
  const topLevel: Record<string, unknown> = {};
  const xp: Record<string, unknown> = {};
  // Partition overrides between top-level (shareUrl, ID, Name, Active) and xp
  // so tests can express both shapes cleanly.
  const topLevelKeys = new Set(["ID", "Name", "Description", "Active", "shareUrl"]);
  for (const [k, v] of Object.entries(overrides)) {
    if (topLevelKeys.has(k)) topLevel[k] = v;
    else xp[k] = v;
  }
  return {
    ID: "PA-Event-12345",
    Name: "Yoga at the Park",
    Description: null,
    Active: true,
    // OnePA list API's shareUrl is the only authoritative path to the live
    // detail page; xp.Slug is an internal slug that 404s on the SPA.
    shareUrl: "events/yoga-at-the-park-e12345",
    ...topLevel,
    xp: {
      Outlet: { Id: "abc", Name: "Tampines CC", Phone: "12345678", Email: "x@y" },
      Venue: "Studio A",
      // Note: API encodes SGT in `+00:00` (Timezone="8.0"). Scraper must
      // rewrite the offset to +08:00, NOT shift the wall-clock.
      StartDate: "2026-05-20T10:00:00+00:00",
      EndDate: "2026-05-20T11:30:00+00:00",
      Slug: "yoga-at-the-park-12345",
      ProductCode: 12345,
      CategoriesLevel1: ["Health & Fitness"],
      MinPrice: 12,
      MaxPrice: 12,
      Cancelled: 0,
      Published: 1,
      SummaryBox: "<p>Join us for a relaxing yoga session.</p>",
      Timezone: "8.0",
      ...xp,
    },
  };
}

function mockPage(items: unknown[]) {
  return {
    ok: true,
    json: () =>
      Promise.resolve({
        // No TotalPages: the walk ends at an empty page.
        Meta: { Page: 1, PageSize: items.length },
        Items: items,
      }),
  };
}

function mockEmptyPage() {
  return {
    ok: true,
    json: () =>
      Promise.resolve({
        Meta: { Page: 99, PageSize: 0, TotalCount: 0, TotalPages: 0 },
        Items: [],
      }),
  };
}

describe("sgtFromUtcSlot", () => {
  it("rewrites +00:00 offset to +08:00 without shifting wall clock", () => {
    expect(sgtFromUtcSlot("2026-05-20T10:00:00+00:00")).toBe("2026-05-20T10:00:00+08:00");
  });

  it("rewrites trailing Z to +08:00", () => {
    expect(sgtFromUtcSlot("2026-05-20T10:00:00Z")).toBe("2026-05-20T10:00:00+08:00");
  });

  it("returns null on garbage input", () => {
    expect(sgtFromUtcSlot("not-a-date")).toBe(null);
    expect(sgtFromUtcSlot(null)).toBe(null);
    expect(sgtFromUtcSlot(undefined)).toBe(null);
  });
});

describe("stripOnepaHtml", () => {
  it("strips tags and trims", () => {
    expect(stripOnepaHtml("<p>hello <b>world</b></p>")).toBe("hello world");
  });

  it("decodes &nbsp; and other common entities", () => {
    expect(stripOnepaHtml("a&nbsp;b&amp;c")).toBe("a b&c");
  });
});

describe("scrapeOnePA", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    (upsertEvents as ReturnType<typeof vi.fn>).mockClear();
  });

  it("fetches anonymous token then events; maps fields to ScraperEvent", async () => {
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(mockPage([makeEvent()]))
      .mockResolvedValueOnce(mockEmptyPage());

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted).toHaveLength(1);
    const ev = inserted[0];
    expect(ev.source).toBe("onepa");
    expect(ev.source_id).toBe("PA-Event-12345");
    expect(ev.title).toBe("Yoga at the Park");
    expect(ev.start_time).toBe("2026-05-20T10:00:00+08:00");
    expect(ev.end_time).toBe("2026-05-20T11:30:00+08:00");
    expect(ev.price_min).toBe(12);
    expect(ev.price_max).toBe(12);
    expect(ev.currency).toBe("SGD");
    expect(ev.is_free).toBe(false);
    expect(ev.is_sold_out).toBe(false);
    // Use the shareUrl-derived path (events/{slug}-e{ProductCode}), NOT the
    // legacy /event/{xp.Slug} form which 404s on the live OnePA SPA.
    expect(ev.source_url).toBe("https://www.onepa.gov.sg/events/yoga-at-the-park-e12345");
    expect(ev.description).toContain("relaxing yoga session");
    expect(ev.description).toContain("Tampines CC");
  });

  it("sends Bearer header on events request", async () => {
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(mockPage([makeEvent()]))
      .mockResolvedValueOnce(mockEmptyPage());

    await scrapeOnePA();

    // call 0 = token; call 1 = events page 1
    const eventsCall = mockFetch.mock.calls[1];
    const [, init] = eventsCall;
    const headers = init?.headers ?? {};
    expect(headers["Authorization"]).toBe(`Bearer ${TOKEN}`);
  });

  it("marks MinPrice=0 && MaxPrice=0 as free", async () => {
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(mockPage([makeEvent({ MinPrice: 0, MaxPrice: 0 })]))
      .mockResolvedValueOnce(mockEmptyPage());

    await scrapeOnePA();
    const ev = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    expect(ev.is_free).toBe(true);
    expect(ev.price_min).toBe(0);
    expect(ev.price_max).toBe(0);
  });

  // #869: PA-Event-29128476, a pedal boat for hire. The site calls a price from 0 a free ticket.
  it("leaves the lowest price unknown when it is 0 and the highest is not", async () => {
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(mockPage([makeEvent({ MinPrice: 0, MaxPrice: 12 })]))
      .mockResolvedValueOnce(mockEmptyPage());

    await scrapeOnePA();
    const ev = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    // `null`, not a missing key: the upsert then clears a 0 of an earlier run.
    expect(ev).toMatchObject({ is_free: false, price_min: null, price_max: 12 });
  });

  it("marks Cancelled events with is_sold_out=true", async () => {
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(mockPage([makeEvent({ Cancelled: 1 })]))
      .mockResolvedValueOnce(mockEmptyPage());

    await scrapeOnePA();
    const ev = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    expect(ev.is_sold_out).toBe(true);
  });

  it("paginates until empty page or MAX_PAGES", async () => {
    // ID is the top-level field on the Items entry, not inside xp. Use two
    // distinct IDs across pages so the dedup Set keeps both.
    const pg1 = { ...makeEvent(), ID: "PA-Event-aaa" };
    const pg2 = { ...makeEvent(), ID: "PA-Event-bbb" };
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(mockPage([pg1]))
      .mockResolvedValueOnce(mockPage([pg2]))
      .mockResolvedValueOnce(mockEmptyPage());

    const result = await scrapeOnePA();
    expect(result.found).toBe(2);
    // 1 token + 2 non-empty pages + 1 empty page = 4 fetch calls
    expect(mockFetch).toHaveBeenCalledTimes(4);
  });

  it("dedups events by ID across pages", async () => {
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(mockPage([makeEvent({ ID: "PA-Event-DUP" })]))
      .mockResolvedValueOnce(mockPage([makeEvent({ ID: "PA-Event-DUP" })]))
      .mockResolvedValueOnce(mockEmptyPage());

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
  });

  it("skips events with no ID, no Name, or no StartDate", async () => {
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(
        mockPage([
          makeEvent({ ID: undefined } as Record<string, unknown>),
          makeEvent({ Name: "" } as Record<string, unknown>),
          { ID: "PA-Event-9999", Name: "No xp wrapper" },
          makeEvent({ StartDate: null } as Record<string, unknown>),
          makeEvent(), // 1 good
        ]),
      )
      .mockResolvedValueOnce(mockEmptyPage());

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
  });

  it("returns zeros when token fetch fails (no events fetched)", async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 503 });

    const result = await scrapeOnePA();
    expect(result.found).toBe(0);
    // Only the token request was made — no events fetch.
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  describe("source_url / ticket_url shape", () => {
    it("prefers item.shareUrl when present (the live OnePA detail path)", async () => {
      // 2026-06-05: the live OnePA SPA serves detail pages at
      //   /events/{share-slug}-e{ProductCode}
      // — NOT the legacy /event/{xp.Slug} we used pre-fix. Many xp.Slug values
      // (e.g. "jalan-kayu-youth-network---visit-...-65253391", note the triple
      // hyphen + numeric trailing ID) 404 because they don't match the live
      // slug shape. shareUrl is the only field returned by the list API that
      // OnePA itself uses internally to link to the detail page.
      mockFetch
        .mockResolvedValueOnce(mockToken())
        .mockResolvedValueOnce(
          mockPage([
            makeEvent({
              shareUrl: "events/planet-playlab-tinkerers-e44976856",
              Slug: "planet-playlab-tinkerers-44976856",
              ProductCode: 44976856,
              ID: "PA-Event-44976856",
            }),
          ]),
        )
        .mockResolvedValueOnce(mockEmptyPage());

      await scrapeOnePA();
      const ev = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
      expect(ev.source_url).toBe(
        "https://www.onepa.gov.sg/events/planet-playlab-tinkerers-e44976856",
      );
      expect(ev.ticket_url).toBe(ev.source_url);
    });

    it("falls back to reconstructed events/{slug}-e{ProductCode} when shareUrl is missing", async () => {
      // Defensive: if OnePA ever drops shareUrl from a row, reconstruct the
      // live form from xp.Slug + ProductCode by stripping the numeric trailing
      // ID + triple-hyphen artefacts, and re-attaching the `e{ProductCode}`
      // suffix that the live SPA route expects.
      mockFetch
        .mockResolvedValueOnce(mockToken())
        .mockResolvedValueOnce(
          mockPage([
            makeEvent({
              shareUrl: undefined as unknown as string,
              Slug: "smg-k-ok-may-2026-28211726",
              ProductCode: 28211726,
              ID: "PA-Event-28211726",
            }),
          ]),
        )
        .mockResolvedValueOnce(mockEmptyPage());

      await scrapeOnePA();
      const ev = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
      expect(ev.source_url).toBe("https://www.onepa.gov.sg/events/smg-k-ok-may-2026-e28211726");
    });

    it("collapses triple hyphens in xp.Slug when reconstructing the URL", async () => {
      // xp.Slug for Jalan Kayu events contains "youth-network---visit-..."
      // (three hyphens). The live OnePA URL is "youth-network-visit-..."
      // (single hyphen). Reconstruction must normalise this.
      mockFetch
        .mockResolvedValueOnce(mockToken())
        .mockResolvedValueOnce(
          mockPage([
            makeEvent({
              shareUrl: undefined as unknown as string,
              Slug: "jalan-kayu-youth-network---visit-to-singapore-youth-flying-club-65253391",
              ProductCode: 65253391,
              ID: "PA-Event-65253391",
            }),
          ]),
        )
        .mockResolvedValueOnce(mockEmptyPage());

      await scrapeOnePA();
      const ev = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
      expect(ev.source_url).toBe(
        "https://www.onepa.gov.sg/events/jalan-kayu-youth-network-visit-to-singapore-youth-flying-club-e65253391",
      );
    });

    it("returns null source_url when both shareUrl and ProductCode are missing", async () => {
      // Don't fabricate a half-broken URL; let the row carry null and surface
      // as a no-link card on the frontend.
      mockFetch
        .mockResolvedValueOnce(mockToken())
        .mockResolvedValueOnce(
          mockPage([
            makeEvent({
              shareUrl: undefined as unknown as string,
              Slug: "something-without-id",
              ProductCode: undefined as unknown as number,
            }),
          ]),
        )
        .mockResolvedValueOnce(mockEmptyPage());

      await scrapeOnePA();
      const ev = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
      expect(ev.source_url).toBeNull();
      expect(ev.ticket_url).toBeNull();
    });
  });

  it("uses SummaryBox HTML stripped as description with venue appended", async () => {
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(
        mockPage([
          makeEvent({
            SummaryBox: "<p>An evening of <strong>classical music</strong>.</p><p>By NSO.</p>",
          }),
        ]),
      )
      .mockResolvedValueOnce(mockEmptyPage());

    await scrapeOnePA();
    const ev = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    expect(ev.description).toContain("evening of classical music");
    expect(ev.description).toContain("Tampines CC");
    expect(ev.description.length).toBeLessThanOrEqual(500);
  });

  // #405 — 228 of 281 upcoming rows had "(Kampong Ubi CC)" as their whole
  // description. The 📍 form is the one the event card already reads as a venue.
  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["markup without text", "<p>&nbsp;</p>"],
  ])("writes the venue with a 📍 marker when SummaryBox is %s", async (_case, SummaryBox) => {
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(mockPage([makeEvent({ SummaryBox })]))
      .mockResolvedValueOnce(mockEmptyPage());

    await scrapeOnePA();
    const ev = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    expect(ev.description).toBe("📍 Studio A (Tampines CC)");
  });

  // Outlet is the community club that runs the event, Venue where it is held: a
  // light-up bus tour of Tampines West CC starts in Orchard Rd.
  it.each([
    ["held elsewhere", "Orchard Rd ", "📍 Orchard Rd (Tampines CC)"],
    ["names the club itself", "TAMPINES CC, MPH", "📍 TAMPINES CC, MPH"],
    ["blank", " ", "📍 Tampines CC"],
    ["only a dash", "-", "📍 Tampines CC"],
  ])("writes where the event is held: venue %s", async (_case, Venue, description) => {
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(mockPage([makeEvent({ SummaryBox: undefined, Venue })]))
      .mockResolvedValueOnce(mockEmptyPage());

    await scrapeOnePA();
    const ev = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    expect(ev.description).toBe(description);
  });

  // #853: the bowling of The Frontier CC is in Bukit Batok, and its card named no place at all.
  it.each([
    [
      "Westwood Bowl, Civil Service Club Bukit Batok Clubhouse",
      "📍 Westwood Bowl, Civil Service Club Bukit Batok Clubhouse (Tampines CC) — " +
        "Join us for a relaxing yoga session. (Tampines CC)",
    ],
    [
      "Tampines CC, Level 2",
      "📍 Tampines CC, Level 2 — Join us for a relaxing yoga session. (Tampines CC)",
    ],
    [undefined, "📍 Tampines CC — Join us for a relaxing yoga session. (Tampines CC)"],
  ])("writes the place in front of a summary: venue %s", async (Venue, description) => {
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(mockPage([makeEvent({ Venue })]))
      .mockResolvedValueOnce(mockEmptyPage());

    await scrapeOnePA();
    const ev = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    expect(ev.description).toBe(description);
  });

  it("cuts a long summary, never the place or the club", async () => {
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(mockPage([makeEvent({ SummaryBox: "x".repeat(600) })]))
      .mockResolvedValueOnce(mockEmptyPage());

    await scrapeOnePA();
    const ev = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    const end = " (Tampines CC)";
    expect(ev.description).toBe(
      `📍 Studio A (Tampines CC) — ${"x".repeat(500 - end.length)}${end}`,
    );
  });

  it("keeps the 📍 marker for a venue: a summary that starts with one loses it", async () => {
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(
        mockPage([makeEvent({ SummaryBox: "<p>📍 Meet at the lobby. Lunch included.</p>" })]),
      )
      .mockResolvedValueOnce(mockEmptyPage());

    await scrapeOnePA();
    const ev = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    expect(ev.description).toBe(
      "📍 Studio A (Tampines CC) — Meet at the lobby. Lunch included. (Tampines CC)",
    );
  });

  it("has no description when there is neither a summary nor a venue", async () => {
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(
        mockPage([makeEvent({ SummaryBox: undefined, Outlet: undefined, Venue: undefined })]),
      )
      .mockResolvedValueOnce(mockEmptyPage());

    await scrapeOnePA();
    const ev = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    expect(ev.description).toBeNull();
  });
});

/**
 * #339 — the listing mixes two record shapes in one walk: the recording of
 * 2026-12-22 has `"Cancelled": false, "Published": true` on pages 1-4 and 6,
 * and `"Cancelled": 0, "Published": 1` on page 5. A cancelled event in the
 * boolean shape (`true`) was written as an ordinary bookable one.
 */
describe("scrapeOnePA — a cancelled event in either record shape", () => {
  const RECORDED = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/recorded/onepa");

  function recordedItem(file: string, id: string): { xp: Record<string, unknown> } {
    const body = JSON.parse(readFileSync(join(RECORDED, file), "utf-8"));
    return body.Items.find((i: { ID: string }) => i.ID === id);
  }
  const booleanShape = () =>
    recordedItem(
      "002-www-onepa-gov-sg-api-carousels-recommendation-commerce-tile.json",
      "PA-Event-58886172",
    );
  const numericShape = () =>
    recordedItem(
      "006-www-onepa-gov-sg-api-carousels-recommendation-commerce-tile.json",
      "PA-Event-38307536",
    );

  async function writtenSoldOut(item: { xp: Record<string, unknown> }, cancelled: unknown) {
    item.xp.Cancelled = cancelled;
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(mockPage([item]))
      .mockResolvedValueOnce(mockEmptyPage());
    await scrapeOnePA();
    return (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0].is_sold_out;
  }

  beforeEach(() => {
    mockFetch.mockReset();
    (upsertEvents as ReturnType<typeof vi.fn>).mockClear();
  });

  it("the recorded items are the two shapes", () => {
    expect(booleanShape().xp).toMatchObject({ Cancelled: false, Published: true });
    expect(numericShape().xp).toMatchObject({ Cancelled: 0, Published: 1 });
  });

  it("flags Cancelled: true in the boolean shape", async () => {
    expect(await writtenSoldOut(booleanShape(), true)).toBe(true);
  });

  it("keeps Cancelled: false in the boolean shape bookable", async () => {
    expect(await writtenSoldOut(booleanShape(), false)).toBe(false);
  });

  it("flags Cancelled: 1 in the numeric shape, as before", async () => {
    expect(await writtenSoldOut(numericShape(), 1)).toBe(true);
  });

  it("keeps Cancelled: 0 in the numeric shape bookable, as before", async () => {
    expect(await writtenSoldOut(numericShape(), 0)).toBe(false);
  });
});

/**
 * #404 — the card reads `is_sold_out`, but JSON-LD availability, the static
 * list and the markdown read it only when `is_sold_out_known` is set. A
 * cancelled event left the key out, so the card said "Sold out" while the
 * crawler-facing outputs listed it as bookable with its price. Cancelled is
 * an observation; not cancelled says nothing about places left, so it must
 * not claim a known "available" (InStock) either.
 */
describe("onepa Cancelled is a known sold-out state (#404)", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    (upsertEvents as ReturnType<typeof vi.fn>).mockClear();
  });

  async function written(xp: Record<string, unknown>) {
    const item = makeEvent(xp) as { xp: Record<string, unknown> };
    for (const [k, v] of Object.entries(xp)) if (v === undefined) delete item.xp[k];
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(mockPage([item]))
      .mockResolvedValueOnce(mockEmptyPage());
    await scrapeOnePA();
    return (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
  }

  it.each([1, true])("marks a cancelled event (Cancelled: %s) known sold out", async (flag) => {
    const ev = await written({ Cancelled: flag });
    expect(ev.is_sold_out).toBe(true);
    expect(ev.is_sold_out_known).toBe(true);
  });

  it.each([0, false])(
    "does not claim a bookable event (Cancelled: %s) known available, and clears a stale cancel",
    async (flag) => {
      const ev = await written({ Cancelled: flag });
      expect(ev.is_sold_out).toBe(false);
      expect(ev.is_sold_out_known).not.toBe(true);
      // The listing was read, so a stored "known sold out" from an earlier
      // cancellation is stale and upsertEvents must not keep it.
      expect(ev._soldOutObserved).toBe(true);
    },
  );

  it("keeps a stored state when the listing row has no Cancelled field", async () => {
    const ev = await written({ Cancelled: undefined });
    expect(ev.is_sold_out).toBe(false);
    expect(ev._soldOutObserved).toBeUndefined();
  });

  // A JSON null is no reading of the flag either: it must not clear a stored
  // cancellation the way an explicit 0/false does.
  it("keeps a stored state when Cancelled is null", async () => {
    const ev = await written({ Cancelled: null });
    expect(ev.is_sold_out).toBe(false);
    expect(ev._soldOutObserved).toBeUndefined();
  });
});

/**
 * 2026-08-25: onepa reported `found: 0` in the digest with an EMPTY failure
 * section, so an operator could not tell an upstream rejection from a genuinely
 * quiet listing. Every failure path in onepa.ts returned `[]`/`null` after only
 * a console.warn — the exact `catch { return null }` shape that hid heritage's
 * CloudFront 403 for 41 days (see lib/health/fetch-failure-stats.ts).
 *
 * A token 503 and a page 403 need OPPOSITE fixes from a selector break, so all
 * four rejection paths must reach `drainFetchFailures()`.
 */
describe("scrapeOnePA — fetch failures must reach the digest", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    (upsertEvents as ReturnType<typeof vi.fn>).mockClear();
    resetFetchFailures();
  });

  it("records a non-OK token response", async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 503 });

    const result = await scrapeOnePA();
    expect(result.found).toBe(0);

    const [f, ...rest] = drainFetchFailures();
    expect(rest).toHaveLength(0);
    expect(f.source).toBe("onepa");
    expect(f.status).toBe(503);
    expect(f.url).toContain("anonymous-token");
  });

  it("records a thrown token error (timeout / DNS)", async () => {
    mockFetch.mockRejectedValueOnce(new Error("The operation was aborted due to timeout"));

    const result = await scrapeOnePA();
    expect(result.found).toBe(0);

    const [f] = drainFetchFailures();
    expect(f.source).toBe("onepa");
    expect(f.error).toContain("timeout");
    expect(f.status).toBeUndefined();
  });

  it("records a non-OK events page response", async () => {
    mockFetch.mockResolvedValueOnce(mockToken()).mockResolvedValueOnce({ ok: false, status: 403 });

    const result = await scrapeOnePA();
    expect(result.found).toBe(0);

    const [f] = drainFetchFailures();
    expect(f.source).toBe("onepa");
    expect(f.status).toBe(403);
  });

  it("records a thrown events-page error", async () => {
    mockFetch.mockResolvedValueOnce(mockToken()).mockRejectedValueOnce(new Error("socket hang up"));

    const result = await scrapeOnePA();
    expect(result.found).toBe(0);

    const [f] = drainFetchFailures();
    expect(f.source).toBe("onepa");
    expect(f.error).toContain("socket hang up");
  });

  it("stops paginating on a page rejection instead of burning MAX_PAGES retries", async () => {
    // A 403 on page 2 is an access decision, not an end-of-listing marker:
    // page 1's events must still be kept, and we must not hammer the rest.
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(mockPage([makeEvent({ ID: "PA-Event-keep" })]))
      .mockResolvedValueOnce({ ok: false, status: 403 });

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
    // 1 token + page 1 + rejected page 2 = 3. No page 3.
    expect(mockFetch).toHaveBeenCalledTimes(3);

    const [f] = drainFetchFailures();
    expect(f.status).toBe(403);
  });

  it("keeps the first page when the second holds no list, and says so", async () => {
    resetStructureWarnings();
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(mockPage([makeEvent({ ID: "PA-Event-keep" })]))
      .mockResolvedValueOnce(Response.json({ Items: {} }));

    await scrapeOnePA();

    const written = vi.mocked(upsertEvents).mock.calls.flatMap(([rows]) => rows);
    expect(written.map((e) => e.source_id)).toEqual(["PA-Event-keep"]);
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(drainStructureWarnings()).toMatchObject([
      { source: "onepa", selector: "Items" },
      { source: "onepa", selector: "listing pages", kind: "unwritten" },
    ]);
    expect(drainFetchFailures()).toEqual([]);
  });

  it("records nothing on a clean run", async () => {
    mockFetch
      .mockResolvedValueOnce(mockToken())
      .mockResolvedValueOnce(mockPage([makeEvent()]))
      .mockResolvedValueOnce(mockEmptyPage());

    await scrapeOnePA();
    expect(drainFetchFailures()).toEqual([]);
  });
});
