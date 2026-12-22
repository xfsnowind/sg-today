/**
 * Wiring on-sale extraction into the sportshub scrape (#61 Task 6).
 *
 * 🚨 ZERO NEW UPSTREAM REQUESTS. The detail page is already fetched for date
 * and price enrichment; this reads the release ladder out of the SAME html.
 * The plan's rate-limit constraint ("do not double the detail request count")
 * is satisfied by construction, not by budgeting.
 *
 * 🚨 THE GATE RUNS AFTER THE DETAIL LOOP, not inside it (plan finding N4).
 * `event.start_time` is rewritten repeatedly INSIDE that loop — by the Dates
 * panel, JSON-LD, the text card and prose scans — and again after it by
 * `applyDateAutoFix`. The listing card's date can be four months wrong
 * (BIGBANG's `dates[]` said 2027-02-20 for a 17 Oct 2026 show), so gating on
 * `start_time > now()` before panel correction admits or drops the wrong
 * events non-deterministically. BIGBANG is one of the acceptance rows, so
 * that ordering bug would fail acceptance outright.
 *
 * Category is safe to read either side: it is assigned at parse time, before
 * any detail fetch.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { loadFixture } from "../fixtures/_helpers/load.js";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/persist-occurrences.js", () => ({
  persistPendingOccurrences: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/date-handler.js", () => ({
  extractDateTime: vi.fn().mockResolvedValue(null),
  scheduleToISO: vi.fn().mockReturnValue(null),
}));
vi.mock("../../src/lib/inline-autofix.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/abandoned-rows.js", () => ({
  reportAbandonedRows: vi.fn().mockResolvedValue(undefined),
}));

// The cache is exercised in its own suite; here it must not reach the network.
const { getCachedOnSale, putCachedOnSale } = vi.hoisted(() => ({
  getCachedOnSale: vi.fn().mockResolvedValue(null),
  putCachedOnSale: vi.fn().mockResolvedValue({ cached: true }),
}));
vi.mock("../../src/lib/deepseek-onsale-cache.js", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return { ...actual, getCachedOnSale, putCachedOnSale };
});

import { EVENTS_URL } from "../../src/sources/sports-hub.js";

const LISTING = "listing-aem-cardlisting-2026-08-24.html";

/** Serve the listing, then `detail` for every detail page. */
function stubFetch(detail: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url === EVENTS_URL
        ? { ok: true, status: 200, text: async () => loadFixture("sportshub", LISTING) }
        : { ok: true, status: 200, text: async () => detail },
    ),
  );
}

/** Stub fetch with `detailFixture`, run the scrape, return what was upserted. */
async function runScrape(detailFixture: string) {
  stubFetch(loadFixture("kallang", detailFixture));
  const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
  const { upsertEvents } = await import("../../src/lib/upsert.js");
  vi.mocked(upsertEvents).mockClear();
  await scrapeSportsHub();
  return vi.mocked(upsertEvents).mock.calls.at(-1)![0];
}

// The listing fixture is the 2026-08-24 page. The scraper drops events whose
// start has passed, so on the real clock every fixture row aged out and this
// suite started failing in October with nothing changed. Pin the clock to
// the day the fixture was captured; fake Date only, so timers still run.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-08-24T12:00:00+08:00"));
  getCachedOnSale.mockReset().mockResolvedValue(null);
  putCachedOnSale.mockReset().mockResolvedValue({ cached: true });
  delete process.env.ON_SALE_COLUMN;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("sportshub on-sale wiring", () => {
  it("persists on_sale_at and the full ladder from the detail page", async () => {
    const inserted = await runScrape("weeknd-detail.html");
    const withTiers = inserted.filter((e) => (e.on_sale_tiers?.length ?? 0) > 0);

    expect(withTiers.length).toBeGreaterThan(0);
    // The Weeknd's page carries five tiers; every music row served this
    // fixture must get all five.
    expect(withTiers[0].on_sale_tiers).toHaveLength(5);
    expect(withTiers[0].on_sale_tiers![0].startsAt).toBe("2026-05-18T02:00:00.000Z");
  });

  it("issues no extra upstream request — the html is already fetched", async () => {
    stubFetch(loadFixture("kallang", "weeknd-detail.html"));
    const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
    await scrapeSportsHub();

    const { upsertEvents } = await import("../../src/lib/upsert.js");
    const upserted = vi.mocked(upsertEvents).mock.calls.at(-1)![0];
    const requested = vi.mocked(globalThis.fetch).mock.calls.map(([u]) => String(u));
    // The listing once, then one detail page per event enriched (all 6 rows of
    // the listing fixture reach the upsert), exactly as before this feature.
    expect(upserted).toHaveLength(6);
    expect(requested).toEqual([
      EVENTS_URL,
      ...[
        "kwm-fan-swap-zone",
        "power-station-life-goes-on-world-tour-singapore",
        "good-pet-fair",
        "singapore-tennis-open-2026",
        "pokemon-run-30-singapore-edition",
        "my-chemical-romance-live-in-singapore-2026",
      ].map((slug) => `https://www.thekallang.com.sg/en/things-to-do/events/${slug}.html`),
    ]);
  });

  it("leaves on_sale_tiers absent for a page with no ladder", async () => {
    // 🚨 A fun run genuinely publishes no ladder. It must not be given an
    // empty-but-present value that looks like a failed extraction, nor a
    // borrowed one from the promo carousel.
    const inserted = await runScrape("pokemon-detail.html");
    for (const e of inserted) {
      expect(e.on_sale_at ?? null).toBeNull();
      expect(e.on_sale_tiers ?? null).toBeNull();
    }
  });

  it("writes nothing when the column is not deployed yet", async () => {
    // Mirrors `onSaleColumnEnabled` (#60): an upsert carrying an unknown
    // column does NOT degrade — PostgREST rejects the WHOLE request and the
    // entire batch is lost. Verified in production 2026-08-11.
    process.env.ON_SALE_TIERS_COLUMN = "0";
    try {
      const inserted = await runScrape("weeknd-detail.html");
      for (const e of inserted) expect(e.on_sale_tiers).toBeUndefined();
    } finally {
      delete process.env.ON_SALE_TIERS_COLUMN;
    }
  });

  it("still records on_sale_at when only the tiers column is disabled", async () => {
    // The two columns ship in different migrations, so the flags are separate.
    process.env.ON_SALE_TIERS_COLUMN = "0";
    try {
      const inserted = await runScrape("brunomars-detail.html");
      // Bruno Mars' artist presale is in the future, so on_sale_at is set.
      expect(inserted.some((e) => e.on_sale_at != null)).toBe(true);
    } finally {
      delete process.env.ON_SALE_TIERS_COLUMN;
    }
  });

  // 🚨 THE N4 CONCERN: the gate must not read `start_time` while the detail
  // loop is still rewriting it.
  //
  // The listing card's date can be months wrong — BIGBANG's `dates[]` said
  // 2027-02-20 for a 17 Oct 2026 show — and the detail page corrects it. So an
  // event whose CARD date is past but CORRECTED date is future must still be
  // extracted, and BIGBANG is a named acceptance row.
  //
  // ⚠️ HONEST LIMIT OF THIS TEST. It pins the OUTCOME, not the ordering. I
  // tried to make it discriminate by moving the gate into the detail loop and
  // it still passed — because a JSON-LD/prose drift correction earlier in the
  // same iteration has ALREADY fixed `start_time` by the time the signature is
  // stashed. So on this fixture both placements happen to work, and no
  // behavioural test here can tell them apart.
  //
  // The gate is therefore placed after the loop on the ARGUMENT rather than on
  // a red test: `start_time` is assigned EIGHT times inside that loop —
  // sports-hub.ts:585 (card drift), :638 (Dates panel), :709 (JSON-LD), :730
  // (text card) and :773/:800/:826/:849 (prose scans) — and once more by
  // applyDateAutoFix after it. Reading it mid-loop means reading a value that
  // has not settled, which is a correctness hazard whether or not today's
  // fixtures expose it.
  it("extracts an event whose card date is past but corrected date is future", async () => {
    const futureYear = new Date().getUTCFullYear() + 2;
    const listing = loadFixture("sportshub", LISTING)
      // My Chemical Romance is a music row; push its card date well past.
      .replaceAll("2026-11-10", "2020-01-01")
      .replaceAll("2026-11-11", "2020-01-02");

    const detail = `<html><body>
      <div class="tkg-detail-card__group-info">
        <p class="group-label">Date</p>
        <ul class="tkg-icon-text"><li><i class="icon icon-calendar"></i><span><p>17 Oct ${futureYear}, 8pm</p></span></li></ul>
      </div>
      <div class="cmp-text__wrapper">
        <h3>General Sale</h3>
        <p><b>Start:</b> 13 Aug ${futureYear} : 10AM</p>
      </div>
      </body></html>`;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === EVENTS_URL
          ? { ok: true, status: 200, text: async () => listing }
          : { ok: true, status: 200, text: async () => detail },
      ),
    );

    const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
    const { upsertEvents } = await import("../../src/lib/upsert.js");
    vi.mocked(upsertEvents).mockClear();
    await scrapeSportsHub();
    const inserted = vi.mocked(upsertEvents).mock.calls.at(-1)![0];

    const mcr = inserted.find((e) => e.title?.startsWith("My Chemical Romance"))!;
    expect(mcr.start_time).toContain(String(futureYear));
    expect(mcr.on_sale_tiers?.length ?? 0).toBeGreaterThan(0);
  });

  it("does not let one event's extraction failure abort the scrape", async () => {
    // A release time we cannot read is a missing badge; an exception here
    // would lose the whole batch.
    getCachedOnSale.mockRejectedValue(new Error("cache down"));
    const inserted = await runScrape("weeknd-detail.html");
    expect(inserted.length).toBeGreaterThan(0);
  });
});
