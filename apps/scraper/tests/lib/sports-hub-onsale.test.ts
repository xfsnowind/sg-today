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

// The real date pipeline, release-ladder parser and answer cache run over the
// in-memory database; only the write of the scraped rows is stood in for.
const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({
    schema: { deepseek_onsale_cache: { unique: [["source", "raw_text_hash"]] } },
  });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));
vi.mock("../../src/lib/onsale/onsale-extract.js", async (original) => {
  const actual = await original<typeof import("../../src/lib/onsale/onsale-extract.js")>();
  return { ...actual, extractOnSale: vi.fn(actual.extractOnSale) };
});

import { takeUpserted } from "../helpers/upsert-capture.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { extractOnSale } from "../../src/lib/onsale/onsale-extract.js";
import { EVENTS_URL, scrapeSportsHub } from "../../src/sources/sports-hub.js";
import { renderHealthDigest } from "./render-digest.js";

const LISTING = loadFixture("sportshub", "listing-aem-cardlisting-2026-08-24.html");
// The three of the listing's six events that categorise as music.
const MUSIC = [
  "kwm-fan-swap-zone",
  "power-station-life-goes-on-world-tour-singapore",
  "my-chemical-romance-live-in-singapore-2026",
];

/** Scrape `listing` with `detail` served for every detail page; the rows handed to the write. */
async function scrape(detail: string, listing = LISTING) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => new Response(url === EVENTS_URL ? listing : detail)),
  );
  await scrapeSportsHub();
  return takeUpserted();
}

const kallang = (fixture: string) => loadFixture("kallang", fixture);

// The listing fixture is the 2026-08-24 page. The scraper drops events whose
// start has passed, so on the real clock every fixture row aged out and this
// suite started failing in October with nothing changed. Pin the clock to
// the day the fixture was captured; fake Date only, so timers still run.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-08-24T12:00:00+08:00"));
  db.reset();
  resetStructureWarnings();
  takeUpserted();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("sportshub on-sale wiring", () => {
  it("persists on_sale_at and the full ladder of every music event", async () => {
    const rows = await scrape(kallang("weeknd-detail.html"));

    expect(rows.filter((e) => e.on_sale_tiers).map((e) => e.source_id)).toEqual(MUSIC);
    for (const e of rows.filter((r) => MUSIC.includes(r.source_id))) {
      expect(e.on_sale_at).toBe("2026-05-21T04:00:00.000Z");
      expect(e.on_sale_tiers!.map((t) => [t.label, t.startsAt])).toEqual([
        ["Ticket release", "2026-05-18T02:00:00.000Z"],
        ["VISA Presale", "2026-05-19T04:00:00.000Z"],
        ["Trip.com Presale", "2026-05-20T04:00:00.000Z"],
        ["Live Nation Presale", "2026-05-20T06:00:00.000Z"],
        ["General Sale", "2026-05-21T04:00:00.000Z"],
      ]);
    }
  });

  it("issues no extra upstream request — the html is already fetched", async () => {
    const rows = await scrape(kallang("weeknd-detail.html"));

    // The listing once, then one detail page per event, exactly as before this
    // feature.
    const requested = vi.mocked(globalThis.fetch).mock.calls.map(([u]) => String(u));
    expect(rows).toHaveLength(6);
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
    const rows = await scrape(kallang("pokemon-detail.html"));

    expect(rows).toHaveLength(6);
    expect(rows.filter((e) => e.on_sale_at != null || e.on_sale_tiers != null)).toEqual([]);
  });

  // Mirrors `onSaleColumnEnabled` (#60): an upsert carrying an unknown column
  // does NOT degrade — PostgREST rejects the WHOLE request and the entire batch
  // is lost. Verified in production 2026-08-11. The two columns ship in
  // different migrations, so the flags are separate and on_sale_at still goes.
  it("sends no on_sale_tiers, and still on_sale_at, while that column is not deployed", async () => {
    vi.stubEnv("ON_SALE_TIERS_COLUMN", "0");
    // Bruno Mars' artist presale is in the future, so on_sale_at is set.
    const rows = await scrape(kallang("brunomars-detail.html"));

    expect(rows.filter((e) => "on_sale_tiers" in e)).toEqual([]);
    expect(rows.filter((e) => e.on_sale_at != null).map((e) => e.source_id)).toEqual(MUSIC);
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
    const listing = LISTING
      // My Chemical Romance is a music row; push its card date well past.
      .replaceAll("2026-11-10", "2020-01-01")
      .replaceAll("2026-11-11", "2020-01-02");
    expect(listing).not.toBe(LISTING);

    const rows = await scrape(
      `<html><body>
      <div class="tkg-detail-card__group-info">
        <p class="group-label">Date</p>
        <ul class="tkg-icon-text"><li><i class="icon icon-calendar"></i><span><p>17 Oct 2028, 8pm</p></span></li></ul>
      </div>
      <div class="cmp-text__wrapper">
        <h3>General Sale</h3>
        <p><b>Start:</b> 13 Aug 2028 : 10AM</p>
      </div>
      </body></html>`,
      listing,
    );

    const mcr = rows.find((e) => e.source_id === "my-chemical-romance-live-in-singapore-2026")!;
    expect(mcr.start_time).toBe("2028-10-17T20:00:00+08:00");
    expect(mcr.on_sale_tiers).toEqual([
      { label: "General Sale", startsAt: "2028-08-13T02:00:00.000Z", endsAt: null, showDate: null },
    ]);
  });

  // The regex reads this page without the cache, so a cache that is down costs no
  // release time. Until #708 it cost every one, and only the run log said so.
  it.each([
    {
      op: "select",
      selector: "on-sale answer cache read",
      detail:
        "stored release times not read — a page that only DeepSeek can read gets none this run",
    },
    {
      op: "upsert",
      selector: "on-sale answer cache write",
      detail:
        "release times not cached — a later run reads the page again, and may pay DeepSeek again",
    },
  ])(
    "keeps every release time when the cache's $op fails, and the digest says so once",
    async ({ op, selector, detail }) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      db.fault = (r) =>
        r.table === "deepseek_onsale_cache" && r.op === op
          ? { error: { message: "" }, status: 502 }
          : undefined;

      const rows = await scrape(kallang("weeknd-detail.html"));

      expect(rows.filter((e) => e.on_sale_tiers).map((e) => e.source_id)).toEqual(MUSIC);
      const warnings = drainStructureWarnings().filter((w) => w.kind === "database");
      expect(warnings).toEqual([
        {
          source: "sportshub",
          selector,
          detail,
          sample: `deepseek_onsale_cache ${op} failed: HTTP 502`,
          kind: "database",
          count: MUSIC.length,
        },
      ]);
      const { text } = await renderHealthDigest({ structureWarnings: warnings });
      expect(text).toContain("database step failed: sportshub");
    },
  );

  it("does not let one event's extraction failure abort the scrape, and reports it", async () => {
    // A release time we cannot read is a missing badge, named in the log; an
    // exception here would lose the whole batch.
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(extractOnSale).mockRejectedValueOnce(new Error("no such label"));

    const rows = await scrape(kallang("weeknd-detail.html"));

    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining('"Fan Swap Zone at Kallang Wave Mall": '),
    );
    expect(rows).toHaveLength(6);
    expect(rows.filter((e) => e.on_sale_tiers)).toHaveLength(MUSIC.length - 1);
    expect(drainStructureWarnings().filter((w) => w.kind === "database")).toEqual([
      {
        source: "sportshub",
        selector: "on-sale extraction",
        detail:
          "the on-sale extraction threw — a music event gets no release time from it this run",
        sample: "no such label",
        kind: "database",
        count: 1,
      },
    ]);
  });
});
