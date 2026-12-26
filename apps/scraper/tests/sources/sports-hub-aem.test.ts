/**
 * Sports Hub / The Kallang — AEM rebuild (2026-08-24).
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * thekallang.com.sg was rebuilt on Adobe AEM some time before 2026-06-24.
 * The rebuild changed EVERY signal the old scraper depended on:
 *
 *   - listing URL      /events                  → /en/things-to-do/events.html
 *   - detail URL       /events/<slug>           → /en/things-to-do/events/<slug>.html
 *   - listing DOM      .event-card__{title,time,body}  → gone, zero occurrences
 *   - detail JSON-LD   application/ld+json Event      → gone, zero occurrences
 *
 * `parseEventCards` therefore matched nothing and `scrapeSportsHub` returned
 * `{found: 0}` with status `success` for 60 days — a SILENT zero, which is
 * the bug class these tests exist to make loud.
 *
 * WHAT REPLACED IT
 * ----------------
 * The AEM `cardListing` component server-renders the complete event list as
 * an HTML-escaped JSON blob in its `data-props` attribute:
 *
 *   <div data-cmp-is="cardListing" data-component="cardListing"
 *        data-props="{&quot;cardList&quot;:[…],&quot;featuredCardList&quot;:[…]}">
 *
 * `cardList` is the authoritative full list (33 events live on 2026-08-24) and
 * `featuredCardList` is a 2-entry hero duplicate of rows already in `cardList`.
 * Each row carries a machine-readable `dates: string[]` of YYYY-MM-DD days
 * alongside the editor-typed `displayDate` prose — so no date PARSING is
 * needed at the listing level at all. There is no pagination and no client-side
 * fetch: one GET is the whole listing.
 *
 * `dates[]` is preferred over `displayDate` deliberately. The two disagree on
 * real rows (Power Station: displayDate "22 Aug 2026" vs dates ["2026-08-20"];
 * Pokémon RUN: "7 & 8 Nov 2026" vs ["2026-11-06","2026-11-07"]) and only
 * `dates[]` is machine data. `displayDate` is still kept as `raw_date_text`
 * so the rule engine / DeepSeek backstops and the detail-page drift
 * correction in `scrapeSportsHub` keep something to work with.
 */
import { describe, it, expect, vi } from "vitest";
import { loadFixture } from "../fixtures/_helpers/load.js";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/occurrences/persist-occurrences.js", () => ({
  persistPendingOccurrences: vi.fn().mockResolvedValue(undefined),
}));
// The date pipeline and the DeepSeek backstop are exercised in their own
// suites; here they must not reach the network or invent times.
vi.mock("../../src/lib/dates/date-handler.js", () => ({
  extractDateTime: vi.fn().mockResolvedValue(null),
  scheduleToISO: vi.fn().mockReturnValue(null),
}));
vi.mock("../../src/lib/autofix/date-backstop.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));

import { isSGTMidnight } from "@sg-today/types";
import { EVENTS_URL, scrapeSportsHub } from "../../src/sources/sports-hub.js";
import { sgtDate } from "../../src/lib/dates/sgt-time.js";
import { applyDateAutoFix } from "../../src/lib/autofix/date-backstop.js";
import { upsertEvents } from "../../src/lib/store/upsert.js";
import { parseCardListingJson } from "../../src/lib/handlers/sportshub-listing.js";
import { extractKallangTextCardTime } from "../../src/lib/handlers/sportshub.js";
import { extractKallangPrice } from "../../src/lib/handlers/sportshub-price.js";
import { kallangOthers } from "../helpers/source-pages.js";

const LISTING = "listing-aem-cardlisting-2026-08-24.html";
const DETAIL = "detail-aem-textcard-2026-08-24.html";

describe("sportshub AEM listing (cardListing data-props JSON)", () => {
  it("points the scraper at the new AEM listing URL", () => {
    // The old `/events` path still answers 200 with a content-less shell, so
    // a wrong URL here fails as a silent zero rather than an HTTP error.
    expect(EVENTS_URL).toBe("https://www.thekallang.com.sg/en/things-to-do/events.html");
  });

  it("parses every cardList row out of the escaped data-props blob", () => {
    const events = parseCardListingJson(loadFixture("sportshub", LISTING));
    // 6 representative rows in the fixture; featuredCardList must NOT add a
    // 7th (its single entry duplicates a cardList row by webDetailPath).
    expect(events).toHaveLength(6);
    expect(events.every((e) => e.source === "sportshub")).toBe(true);
  });

  it("uses the machine-readable dates[] array, not the displayDate prose", () => {
    const events = parseCardListingJson(loadFixture("sportshub", LISTING));

    // Days are SGT midnight, the date-only shape (#183; was UTC midnight).
    // Power Station is the documented disagreement: prose says 22 Aug,
    // dates[] says 2026-08-20. dates[] wins; the prose is retained verbatim
    // as raw_date_text for the drift-correction / autofix layers.
    const ps = events.find((e) => e.title.startsWith("Power Station"))!;
    expect(ps.start_time).toBe("2026-08-20T00:00:00+08:00");
    expect(ps.end_time).toBeNull();
    expect(ps.raw_date_text).toBe("22 Aug 2026");

    // A contiguous two-day run spans first→last.
    const pet = events.find((e) => e.title === "Good Pet Fair")!;
    expect(pet.start_time).toBe("2026-08-22T00:00:00+08:00");
    expect(pet.end_time).toBe("2026-08-23T00:00:00+08:00");

    // "7 & 8 Nov 2026" prose vs dates[] 06/07 Nov — again dates[] wins.
    const pkmn = events.find((e) => e.title.startsWith("Pokémon RUN"))!;
    expect(pkmn.start_time).toBe("2026-11-06T00:00:00+08:00");
    expect(pkmn.end_time).toBe("2026-11-07T00:00:00+08:00");
  });

  it("keeps 'Multiple dates' rows as a recurring series with pending occurrences", () => {
    const events = parseCardListingJson(loadFixture("sportshub", LISTING));
    const swap = events.find((e) => e.title.startsWith("Fan Swap Zone"))!;
    // displayDate carries no date at all — dates[] is the ONLY signal, and
    // the days are non-contiguous, so a naive first→last span would invent
    // months of phantom availability. The row becomes a recurring series
    // with one occurrence per listed day instead.
    expect(swap.raw_date_text).toBe("Multiple dates");
    expect(swap.is_recurring).toBe(true);
    expect(swap.start_time).toBe("2026-08-14T00:00:00+08:00");
    const occ = swap._pendingOccurrences ?? [];
    expect(occ.map((o) => o.date)).toEqual([
      "2026-08-14",
      "2026-08-15",
      "2026-10-03",
      "2026-10-17",
      "2026-10-28",
      "2026-10-29",
      "2026-12-17",
      "2026-12-19",
      "2026-12-22",
    ]);
  });

  it("maps priceType Free → is_free and Payable → not free", () => {
    const events = parseCardListingJson(loadFixture("sportshub", LISTING));
    expect(events.find((e) => e.title.startsWith("Fan Swap Zone"))!.is_free).toBe(true);
    expect(events.find((e) => e.title === "Good Pet Fair")!.is_free).toBe(false);
  });

  it("builds source_url / source_id from the new webDetailPath scheme", () => {
    const events = parseCardListingJson(loadFixture("sportshub", LISTING));
    const pet = events.find((e) => e.title === "Good Pet Fair")!;
    expect(pet.source_url).toBe(
      "https://www.thekallang.com.sg/en/things-to-do/events/good-pet-fair.html",
    );
    // The `.html` suffix must not leak into the dedup key — it is part of the
    // AEM URL scheme, not of the event identity.
    expect(pet.source_id).toBe("good-pet-fair");
    expect(pet.ticket_url).toBe(pet.source_url);
  });

  it("carries venue, description and image through from the JSON", () => {
    const events = parseCardListingJson(loadFixture("sportshub", LISTING));
    const tennis = events.find((e) => e.title === "Singapore Tennis Open 2026")!;
    // Venue is appended to the description: EventInsert has no venue_name column.
    expect(tennis.description).toContain("tennis");
    expect(tennis.description).toContain("(OCBC Arena)");
    expect(tennis.image_url).toContain("asset.thekallang.com.sg");
    // The AEM `tag.name` ("Sport") is the CMS's own classification and is fed
    // to categorizeEvent alongside the title.
    expect(tennis.category).toContain("sports");
  });

  it("returns [] — not a throw — when the data-props blob is absent or unparseable", () => {
    expect(parseCardListingJson("<html><body>no card listing here</body></html>")).toEqual([]);
    expect(
      parseCardListingJson('<div data-cmp-is="cardListing" data-props="{not json"></div>'),
    ).toEqual([]);
  });
});

describe("sportshub AEM detail page (tkg-text-card labelled facts)", () => {
  it("lifts the 'Event Time' panel value, not the 'Doors Open Time' one", () => {
    // Both panels are `tkg-text-card` blocks and the doors panel comes FIRST
    // in document order, so a positional or nearest-match reader picks 6PM —
    // an hour early for every concert on the site.
    const html = loadFixture("sportshub", DETAIL);
    expect(extractKallangTextCardTime(html)).toEqual({ hour: 20, minute: 0 });
  });

  it("returns null when no Event Time panel exists", () => {
    expect(extractKallangTextCardTime("<html><body>nothing</body></html>")).toBeNull();
    // A Doors Open panel on its own must NOT be promoted to the show time.
    expect(
      extractKallangTextCardTime(
        `<div class="tkg-text-card__title"><h4>Doors Open Time</h4></div>
         <div class="tkg-text-card__icon-title"><p>6PM</p></div></section>`,
      ),
    ).toBeNull();
  });

  const timePanel = (label: string, value: string) =>
    `<section><div class="tkg-text-card__title"><h4>${label}</h4></div>
     <div class="tkg-text-card__icon-title"><p>${value}</p></div></section>`;

  it.each([
    ["8PM", 20, 0],
    ["7.30pm", 19, 30],
    ["<b>6:15</b>&nbsp;PM", 18, 15],
    ["19:30", 19, 30],
    ["12PM", 12, 0],
    ["12.30am", 0, 30],
  ])("reads %s as a show time", (value, hour, minute) => {
    expect(extractKallangTextCardTime(timePanel("Event Time", value))).toEqual({ hour, minute });
  });

  it.each(["8", "12AM", "00:00", "13PM", "24:00", "8:75PM", "730PM", "8PM - 10PM", "TBA"])(
    "takes no show time from %s, and goes on to the next panel",
    (value) => {
      const html = timePanel("Event Time", value);
      expect(extractKallangTextCardTime(html)).toBeNull();
      expect(extractKallangTextCardTime(html + timePanel("Show Time", "9PM"))).toEqual({
        hour: 21,
        minute: 0,
      });
    },
  );

  it("ignores a non-clock Event Time value instead of guessing", () => {
    // Live example (Singapore Tennis Open): "19 Sep from 11AM, 20 Sep from 12PM".
    // A per-day schedule cannot be reduced to one clock time for the series,
    // so this must decline and let the DeepSeek backstop handle it.
    expect(
      extractKallangTextCardTime(
        `<div class="tkg-text-card__title"><h4>Event Time</h4></div>
         <div class="tkg-text-card__items"><div class="tkg-text-card__icon-title">
         <p>19 Sep from 11AM, 20 Sep from 12PM</p></div></div></section>`,
      ),
    ).toBeNull();
  });

  it("still refuses to read the booking-fee prose as a ticket price", () => {
    // The AEM detail pages carry NO price panel at all — 6 of 6 sampled. What
    // they DO carry is "$10 booking fee per ticket for tickets $301 and above",
    // which is the same fee-noise class as the Stadium's old "non-refundable
    // fee of S$10 per item" credit-card line (audit 2026-04-29). The label
    // anchoring must keep holding on the new markup.
    expect(extractKallangPrice(loadFixture("sportshub", DETAIL))).toBeNull();
  });

  it("finds the panel when its label has markup and line breaks in it", () => {
    expect(
      extractKallangTextCardTime(
        `<section><div class="tkg-text-card__title"><h4>
         <b>Event</b><br>Time </h4></div><div class="tkg-text-card__icon-title"><p>8PM</p></div></section>`,
      ),
    ).toEqual({ hour: 20, minute: 0 });
  });
});

/**
 * End-to-end wiring: the AEM listing + the AEM detail time panel must compose
 * into a real SGT show time, and the "Doors Open Time" panel must not win.
 */
describe("scrapeSportsHub against the AEM pages", () => {
  it("scrapes the AEM listing and lifts the SGT show time from the detail panel", async () => {
    const listing = loadFixture("sportshub", LISTING);
    const detail = loadFixture("sportshub", DETAIL);

    const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
    const { upsertEvents } = await import("../../src/lib/store/upsert.js");
    const fetchMock = vi.fn(async (url: string) => {
      if (url === EVENTS_URL) return { ok: true, text: async () => listing };
      // Every detail page returns the Guns N' Roses capture: doors 6PM,
      // event 8PM. The assertion below is that 20:00 wins.
      return { ok: true, text: async () => detail };
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await scrapeSportsHub();
    expect(result.found).toBe(6);

    const inserted = vi.mocked(upsertEvents).mock.calls.at(-1)![0];
    const ps = inserted.find((e) => e.title.startsWith("Power Station"))!;
    // 20:00 SGT, NOT 18:00 (doors) and NOT a midnight placeholder. The date
    // component comes from the detail page ("Wed, 25 Nov 2026" is > 1 day off
    // the card's 2026-08-20, so the existing drift correction replaces it).
    expect(ps.start_time).toContain("20:00:00+08:00");

    // Only ONE listing request — the AEM blob is not paginated.
    const listingCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes("/events.html"));
    expect(listingCalls).toHaveLength(1);
    // The legacy /events path must NOT be probed once the AEM path produced rows.
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith(".com.sg/events"))).toBe(false);
  });

  it("prefers the structural Event Time panel over the positional prose scan", async () => {
    // The divergence is real and live-shaped. On the AEM detail page the
    // "Doors Open Time" panel comes FIRST and "Event Time" second. The
    // `afterDoorsOpen` strategy grabs a 200-character window after the DOORS
    // label and takes the SECOND clock time in it as the show time. That
    // heuristic held on the old Drupal template where the two times were
    // adjacent; on AEM the window spills into whatever panel follows.
    //
    // Here an editor left "Event Time" blank (it happens — 4 of 6 sampled
    // live pages carry no Event Time panel at all) and the next panel is
    // "Language". `afterDoorsOpen` reads [6PM, 8PM] and stamps 20:00 — a time that
    // belongs to a different field entirely. The structural reader is bounded
    // by each panel's own </section>, finds no Event Time value, and declines,
    // so the event stays a midnight placeholder and is handed to the DeepSeek
    // backstop. A wrong time is worse than an unresolved one: unresolved is
    // visible and repairable, wrong is neither.
    const listing = loadFixture("sportshub", LISTING);
    const detail = `<html><body>
      <div class="tkg-text-card__title"><h4>Doors Open Time</h4></div>
      <div class="tkg-text-card__items"><div class="tkg-text-card__icon-title"><p>6PM</p></div></div>
      </section>
      <div class="tkg-text-card__title"><h4>Event Time</h4></div>
      <div class="tkg-text-card__items"></div>
      </section>
      <div class="tkg-text-card__title"><h4>Language</h4></div>
      <div class="tkg-text-card__items"><div class="tkg-text-card__icon-title"><p>8PM</p></div></div>
      </section></body></html>`;

    const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
    const { upsertEvents } = await import("../../src/lib/store/upsert.js");
    const { applyDateAutoFix } = await import("../../src/lib/autofix/date-backstop.js");
    vi.mocked(upsertEvents).mockClear();
    vi.mocked(applyDateAutoFix).mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === EVENTS_URL
          ? { ok: true, text: async () => listing }
          : { ok: true, text: async () => detail },
      ),
    );

    await scrapeSportsHub();
    const inserted = vi.mocked(upsertEvents).mock.calls.at(-1)![0];
    const ps = inserted.find((e) => e.title.startsWith("Power Station"))!;
    // Neither the doors time nor the neighbouring panel's stray 8PM.
    expect(ps.start_time).not.toContain("18:00");
    expect(ps.start_time).not.toContain("20:00");
    // Unresolved → handed to the DeepSeek backstop, the honest outcome.
    expect(applyDateAutoFix).toHaveBeenCalled();
  });
});

/**
 * 2026-08-25: "Fan Swap Zone at Kallang Wave Mall" landed in admin review as a
 * single 3 Oct → 22 Dec 2026 span at 8:00 am, while the detail page lists 9
 * discrete afternoons (12pm–7pm). Three of the four "Multiple dates" rows in
 * that digest had the same shape.
 *
 * `cardToEvent` gets this RIGHT — it reads the machine `dates[]` array and
 * builds a recurring series with one occurrence per listed day (asserted in the
 * listing suite above). The late "Generate occurrences for recurring events"
 * pass then re-derived the same field from `raw_date_text`, which for these
 * rows is the literal prose "Multiple dates". `parseOccurrenceText` cannot
 * reduce that to any day, so the good occurrence list was overwritten with
 * nothing, and `demoteOrphanRecurring` flattened the row to a first→last span —
 * inventing 11 weeks of phantom availability the venue never claimed.
 *
 * The card's `dates[]` is authoritative; a text re-parse must never clobber it.
 */
describe("scrapeSportsHub — dates[]-derived occurrences survive the late pass", () => {
  it("keeps one occurrence per listed day for a 'Multiple dates' row", async () => {
    const listing = loadFixture("sportshub", LISTING);

    const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
    const { upsertEvents } = await import("../../src/lib/store/upsert.js");
    vi.mocked(upsertEvents).mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === EVENTS_URL
          ? { ok: true, text: async () => listing }
          : { ok: true, text: async () => "<html><body>no panels</body></html>" },
      ),
    );

    await scrapeSportsHub();
    const inserted = vi.mocked(upsertEvents).mock.calls.at(-1)![0];
    const swap = inserted.find((e) => e.title.startsWith("Fan Swap Zone"))!;

    // Still a series, and still carrying every day the card listed.
    expect(swap.is_recurring).toBe(true);
    expect(swap._pendingOccurrences?.map((o) => o.date)).toEqual([
      "2026-08-14",
      "2026-08-15",
      "2026-10-03",
      "2026-10-17",
      "2026-10-28",
      "2026-10-29",
      "2026-12-17",
      "2026-12-19",
      "2026-12-22",
    ]);
    // NOT demoted to a contiguous first→last span.
    expect(swap._pendingOccurrences?.length).toBeGreaterThan(1);
  });
});

/**
 * The detail page's Event Information panel outranks the card's `dates[]`.
 *
 * Measured over all 31 live detail pages on 2026-08-26, `dates[]` is wrong on
 * ~10% — and the panel is right in every one of those cases:
 *   - BIGBANG       dates[] 2027-02-20  vs page "Sat, 17 Oct 2026"  (4 months)
 *   - Fan Swap Zone dates[] 28/29 OCT   vs page "28 & 29 Nov", and dates[]
 *                   omits 20 Dec entirely
 *   - Pickleball    dates[] carries two long-expired May days
 * The panel is also the only carrier of the clock time, which is why Fan Swap
 * rendered as an 8:00 am placeholder when its real hours are 12pm-7pm.
 *
 * This is an ADD, not a rewrite: a more specific rule that wins ahead of the
 * existing one. `dates[]` remains the fallback for every page whose panel does
 * not parse, so the Power Station / Pokémon RUN prose-drift corrections above
 * are untouched.
 */
describe("scrapeSportsHub — detail-page Dates panel overrides dates[]", () => {
  it("replaces the card days and lifts the shared clock time", async () => {
    const listing = loadFixture("sportshub", LISTING);
    const panel = loadFixture("sportshub", "detail-panel-multidate-2026-08-26.html");

    const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
    const { upsertEvents } = await import("../../src/lib/store/upsert.js");
    vi.mocked(upsertEvents).mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === EVENTS_URL
          ? { ok: true, text: async () => listing }
          : { ok: true, text: async () => panel },
      ),
    );

    await scrapeSportsHub();
    const inserted = vi.mocked(upsertEvents).mock.calls.at(-1)![0];
    const swap = inserted.find((e) => e.title.startsWith("Fan Swap Zone"))!;

    // 9 days from the panel, NOT the 9 (wrong-month) days from the fixture card.
    const occ = swap._pendingOccurrences?.map((o) => o.date) ?? [];
    expect(occ).toContain("2026-11-28");
    expect(occ).toContain("2026-11-29");
    expect(occ).toContain("2026-12-20");
    // The card's erroneous October pair must be gone.
    expect(occ).not.toContain("2026-10-28");
    expect(occ).not.toContain("2026-10-29");

    // The real time, which dates[] has no field for.
    expect(swap.start_time).toContain("12:00:00+08:00");
  });

  it("keeps the card dates when the panel markup is unrecognisable", async () => {
    // Fallback must be silent-safe: a redesign degrades to dates[]-only rather
    // than dropping the event, and the warning goes to the digest instead.
    const listing = loadFixture("sportshub", LISTING);
    const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
    const { upsertEvents } = await import("../../src/lib/store/upsert.js");
    const { drainStructureWarnings } = await import("../../src/lib/health/structure-warnings.js");
    vi.mocked(upsertEvents).mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === EVENTS_URL
          ? { ok: true, text: async () => listing }
          : { ok: true, text: async () => "<html><body>redesigned</body></html>" },
      ),
    );

    await scrapeSportsHub();
    const inserted = vi.mocked(upsertEvents).mock.calls.at(-1)![0];
    const swap = inserted.find((e) => e.title.startsWith("Fan Swap Zone"))!;
    // Still the card's own 9 days — the event survives.
    expect(swap._pendingOccurrences?.length).toBe(9);
    // And the operator hears about it.
    expect(drainStructureWarnings().length).toBeGreaterThan(0);
  });
});

describe("scrapeSportsHub — never invents an end time (2026-09-04)", () => {
  // Reported from the live site: The Weeknd rendered "8:00 pm – 11:59 pm" for
  // "2 - 3 Oct 2026". Two things were wrong.
  //
  // 1. The 11:59pm is FABRICATED. `?? "23:59"` padded the last day whenever
  //    the panel stated no end time — and the real concert panels carry no
  //    icon-clock entry at all (verified on the live Avenged Sevenfold and
  //    The Weeknd pages), so upstream publishes NO end time for concerts.
  //    9 of 24 future sportshub rows carried a 23:59 end.
  // 2. A multi-night tour is not one continuous event. "2 - 3 Oct" is two 8pm
  //    shows; a first→last span advertises 52 continuous hours.
  //
  // Fix: when the panel gives no endTime, leave end_time null. A null end is
  // already the normal case here (12 of 24 rows) and the UI renders a bare
  // start time for it, which is honest. Spanning behaviour for genuine
  // all-day multi-day runs (Good Pet Fair, Pokémon RUN, the 23-day National
  // Stadium Experience) is unchanged — those come from dates[] or a panel
  // that does state hours.
  it("leaves end_time null when the panel states no end time", async () => {
    const listing = loadFixture("sportshub", LISTING);
    // Must be a panel with NO endTime — the multidate fixture states
    // "12pm to 7pm" and so never reaches the fallback, which made an earlier
    // version of this test pass vacuously.
    const panel = loadFixture("sportshub", "detail-panel-multinight-no-endtime-2026-09-04.html");

    const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
    const { upsertEvents } = await import("../../src/lib/store/upsert.js");
    vi.mocked(upsertEvents).mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === EVENTS_URL
          ? { ok: true, text: async () => listing }
          : { ok: true, text: async () => panel },
      ),
    );

    await scrapeSportsHub();
    const inserted = vi.mocked(upsertEvents).mock.calls.at(-1)![0];

    // No row may carry a 23:59 SGT end time — that value only ever came from
    // the fallback, never from a source.
    const fabricated = inserted.filter(
      (e) => typeof e.end_time === "string" && e.end_time.includes("23:59"),
    );
    expect(
      fabricated.map((e) => e.title),
      "23:59 end times are fabricated, not sourced",
    ).toEqual([]);
  });
});

describe("scrapeSportsHub — a timed contiguous run is a SERIES, not a span", () => {
  // Verified against the live pages 2026-09-04: BIGBANG ("Sat, Sun, 17 & 18
  // Oct 2026"), Westlife ("Sat - Sun, 16 - 17 Jan 2027") and Stray Kids
  // ("Sat & Sun, 6 & 7 Mar 2027") are each TWO separate shows at a fixed
  // hour. The contiguous branch forced `is_recurring = false` and deleted the
  // occurrence list, so the run survived only as a first→last span — and once
  // the fabricated 23:59 end was removed, night 2 vanished from the site
  // entirely (3 shows affected).
  //
  // The discriminator is the clock. A contiguous run WITHOUT a start time is
  // a genuine multi-day event (a fair, a race, the 23-day National Stadium
  // Experience) and must keep spanning. With one, each listed day is its own
  // performance.
  it("emits one occurrence per night when the panel states a start time", async () => {
    const listing = loadFixture("sportshub", LISTING);
    const panel = loadFixture("sportshub", "detail-panel-two-nights-timed-2026-09-04.html");

    const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
    const { upsertEvents } = await import("../../src/lib/store/upsert.js");
    vi.mocked(upsertEvents).mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === EVENTS_URL
          ? { ok: true, text: async () => listing }
          : { ok: true, text: async () => panel },
      ),
    );

    await scrapeSportsHub();
    const inserted = vi.mocked(upsertEvents).mock.calls.at(-1)![0];
    const ev = inserted[0]!;

    // Both nights must be recorded, not just the first.
    expect(ev.is_recurring).toBe(true);
    const dates = ev._pendingOccurrences?.map((o) => o.date) ?? [];
    expect(dates).toEqual(["2027-03-06", "2027-03-07"]);
    // And each night carries the real hours from the panel.
    expect(ev._pendingOccurrences?.[0]?.start_time).toBe("18:00");
    expect(ev._pendingOccurrences?.[0]?.end_time).toBe("22:00");
  });
});

describe("scrapeSportsHub — a run of days without a clock in its panel (#499, #516)", () => {
  // The live Jay Chou, Disney On Ice and marathon shape: "8 - 10 Jan 2027" and no
  // clock row. Only DeepSeek filled in the last day, so a run without its answer
  // stored day 1 alone and the site dropped the event on day 2.
  const panel = (days: string, more = "") => `<!doctype html><html><body>
<div class="tkg-detail-card__group-info">
  <p class="group-label">Date</p>
  <ul class="tkg-icon-text"><li><i class="icon icon-calendar"></i><span><p>${days}</p></span></li></ul>
</div>${more}</body></html>`;

  /** The first listed event after a scrape in which every detail page is `html`. */
  async function firstScraped(html: string) {
    const listing = loadFixture("sportshub", LISTING);
    vi.mocked(upsertEvents).mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: true,
        text: async () => (url === EVENTS_URL ? listing : html),
      })),
    );
    await scrapeSportsHub();
    return vi.mocked(upsertEvents).mock.calls.at(-1)![0][0]!;
  }

  it.each([
    ["8 - 10 Jan 2027", "2027-01-08T00:00:00+08:00", "2027-01-10T00:00:00+08:00"],
    ["30 & 31 Jan 2027", "2027-01-30T00:00:00+08:00", "2027-01-31T00:00:00+08:00"],
  ])("%s", async (days, start_time, end_time) => {
    expect(await firstScraped(panel(days))).toMatchObject({
      start_time,
      end_time,
      is_recurring: false,
    });
  });

  it("leaves a single day without an end", async () => {
    const event = await firstScraped(panel("8 Jan 2027"));
    expect(event.start_time).toBe("2027-01-08T00:00:00+08:00");
    expect(event.end_time).toBeNull();
  });

  const eventTime = `<section class="tkg-text-card">
  <div class="tkg-text-card__title"><h4>Event Time</h4></div>
  <div class="tkg-text-card__icon-title"><p>8PM</p></div>
</section>`;

  // Kenshi Yonezu's "29 & 30 Jan 2027": the hour is not in the Dates panel, so the
  // run stayed one event on night 1 and night 2 was never listed.
  it("lists every night of a run whose Event Time card gives the hour", async () => {
    const event = await firstScraped(panel("29 & 30 Jan 2027", eventTime));
    expect(event).toMatchObject({
      start_time: "2027-01-29T20:00:00+08:00",
      end_time: null,
      is_recurring: true,
      _pendingOccurrences: [
        { date: "2027-01-29", start_time: "20:00" },
        { date: "2027-01-30", start_time: "20:00" },
      ],
    });
  });

  // One item per clock, the live Mizuho Blue Challenge markup: the day above, the clock
  // below. Its doors card once has the day of the next item at the bottom of an item.
  const datedCard = (
    ...items: [day: string | null, clock: string, bottom?: string][]
  ) => `<section class="tkg-text-card">
  <div class="tkg-text-card__title"><h4>Event Time</h4></div>
  <div class="tkg-text-card__items">${items
    .map(
      ([day, clock, bottom]) => `<div class="tkg-text-card__item">
    ${day ? `<div class="tkg-text-card__item-desc--top"><p>${day}</p></div>` : ""}
    <div class="tkg-text-card__icon-title"><p>${clock}</p></div>
    ${bottom ? `<div class="tkg-text-card__item-desc"><p>${bottom}</p></div>` : ""}
  </div>`,
    )
    .join("")}</div>
</section>`;

  // Every night used to get the first clock of the card.
  it.each([
    {
      card: "names every night",
      days: "13 & 14 Nov 2027",
      html: datedCard(["13 November 2027", "8PM"], ["14 November 2027", "6:15PM"]),
      nights: ["2027-11-13 20:00", "2027-11-14 18:15"],
    },
    {
      card: "leaves out the year",
      days: "13 & 14 Nov 2027",
      html: datedCard(["13 November", "8PM"], ["14 November", "6:15PM"]),
      nights: ["2027-11-13 20:00", "2027-11-14 18:15"],
    },
    {
      card: "names several nights at once",
      days: "12 - 14 Nov 2027",
      html: datedCard(["12 November 2027", "8PM"], ["13 & 14 November 2027", "6:15PM"]),
      nights: ["2027-11-12 20:00", "2027-11-13 18:15", "2027-11-14 18:15"],
    },
    {
      card: "gives two clocks for one day",
      days: "13 & 14 Nov 2027",
      html: datedCard(["13 November 2027", "8PM"], ["14 November 2027", "2PM"], [null, "8PM"]),
      nights: ["2027-11-13 20:00", "2027-11-14 14:00", "2027-11-14 20:00"],
    },
    {
      card: "does not name the last night, which stays a bare date",
      days: "13 & 14 Nov 2027",
      html: datedCard(["13 November 2027", "8PM"]),
      nights: ["2027-11-13 20:00", "2027-11-14 00:00"],
    },
    {
      card: "does not name the first night, which stays a bare date",
      days: "13 & 14 Nov 2027",
      html: datedCard(["14 November 2027", "6:15PM"]),
      nights: ["2027-11-13 00:00", "2027-11-14 18:15"],
    },
    {
      card: "leaves out the year of a run over New Year",
      days: "31 Dec 2026 - 1 Jan 2027",
      html: datedCard(["31 Dec", "10PM"], ["1 Jan", "7PM"]),
      nights: ["2026-12-31 22:00", "2027-01-01 19:00"],
    },
    ...[
      "13 - 14 Nov",
      "13 & 14 Nov",
      "13 &ndash; 14 Nov 2027",
      "13 and 14 Nov 2027",
      "13th &amp; 14th Nov 2027",
    ].flatMap((label) => [
      {
        card: `writes "${label}" above the clock`,
        days: "12 - 14 Nov 2027",
        html: datedCard(["12 Nov 2027", "8PM"], [label, "6:15PM"]),
        nights: ["2027-11-12 20:00", "2027-11-13 18:15", "2027-11-14 18:15"],
      },
      {
        card: `writes "${label}" before the clock`,
        days: "12 - 14 Nov 2027",
        html: datedCard([null, "12 Nov 2027 : 8PM"], [null, `${label} : 6:15PM`]),
        nights: ["2027-11-12 20:00", "2027-11-13 18:15", "2027-11-14 18:15"],
      },
    ]),
    {
      card: "has a comma between day and clock, as the Dates panel does",
      days: "13 & 14 Nov 2027",
      html: datedCard([null, "13 Nov 2027, 8PM"], [null, "14 Nov 2027, 6:15PM"]),
      nights: ["2027-11-13 20:00", "2027-11-14 18:15"],
    },
    {
      card: "has the last night at the bottom of the item before",
      days: "13 & 14 Nov 2027",
      html: datedCard(["13 November 2027", "8PM", "14 November 2027"], [null, "6:15PM"]),
      nights: ["2027-11-13 20:00", "2027-11-14 18:15"],
    },
    {
      card: "announces the clock of the last night later",
      days: "12 - 14 Nov 2027",
      html: datedCard(["12 Nov 2027", "8PM"], ["13 Nov 2027", "6:15PM"], ["14 Nov 2027", "TBC"]),
      nights: ["2027-11-12 20:00", "2027-11-13 18:15", "2027-11-14 00:00"],
    },
    {
      card: "announces the clock of the last nights later, on one line with the days",
      days: "12 - 14 Nov 2027",
      html: datedCard([null, "12 Nov 2027 : 8PM"], [null, "13 & 14 Nov 2027 : TBC"]),
      nights: ["2027-11-12 20:00", "2027-11-13 00:00", "2027-11-14 00:00"],
    },
    {
      card: "has a comma inside its list of nights",
      days: "12 - 14 Nov 2027",
      html: datedCard(["12, 13 & 14 Nov 2027", "8PM"]),
      nights: ["2027-11-12 20:00", "2027-11-13 20:00", "2027-11-14 20:00"],
    },
    {
      card: "lists the last night first",
      days: "13 & 14 Nov 2027",
      html: datedCard(["14 November 2027", "6:15PM"], ["13 November 2027", "8PM"]),
      nights: ["2027-11-13 20:00", "2027-11-14 18:15"],
    },
  ])("gives each night its own clock when the card $card", async ({ days, html, nights }) => {
    const event = await firstScraped(panel(days, html));
    expect(event._pendingOccurrences?.map((o) => `${o.date} ${o.start_time}`)).toEqual(nights);
    expect(event).toMatchObject({
      start_time: `${nights[0]!.replace(" ", "T")}:00+08:00`,
      end_time: null,
      is_recurring: true,
    });
  });

  // #868. The text of the live card of Disney On Ice, which has no show on 15 to 17 March.
  const DISNEY =
    "<p><b>13, 14, 20 March 2027: </b>10:30AM, 2:30PM, 6:30PM<br />\n" +
    "<b>18, 19, 21 March 2027:</b> 10:30AM, 2:30PM </p>\n<p> </p>\n" +
    "<p><b>Act One:</b> 55 Minutes<br />\n<b>Intermission:</b> 20 Minutes<br />\n" +
    "<b>Act Two:</b> 40 Minutes</p>";
  const textCard = (text: string) => `<section class="tkg-text-card">
  <div class="tkg-text-card__title"> <h4>Event Time</h4> </div>
  <div class="tkg-text-card__items"> <div class="tkg-text-card__item">
    <div class="tkg-text-card__item-description"> ${text} </div>
  </div> </div>
</section>`;

  it("lists every show of a run whose card has the shows of each day", async () => {
    const event = await firstScraped(panel("13 - 21 Mar 2027", textCard(DISNEY)));

    const [two, three] = [
      ["10:30", "14:30"],
      ["10:30", "14:30", "18:30"],
    ];
    const shows = { 13: three, 14: three, 18: two, 19: two, 20: three, 21: two };
    expect(event).toMatchObject({
      start_time: "2027-03-13T10:30:00+08:00",
      end_time: null,
      is_recurring: true,
      _pendingOccurrences: Object.entries(shows).flatMap(([day, clocks]) =>
        clocks.map((start_time) => ({ date: `2027-03-${day}`, start_time })),
      ),
    });
  });

  // Without the whole card nobody knows what a day that it does not name means.
  it.each([
    ["does not name the last day", ["18, 19, 21 March", "18, 19 March"]],
    ["does not name the first day", ["13, 14, 20 March", "14, 20 March"]],
    ["names a day outside the run", ["18, 19, 21 March", "18, 19, 21, 22 March"]],
    ["names a day twice", ["18, 19, 21 March", "18, 19, 20, 21 March"]],
    ["has a list of days that is not read", ["13, 14, 20 March", "13 14, 20 March"]],
    ["has a clock that is not read", ["6:30PM", "evening"]],
    ["has the clocks of a day in another order", ["10:30AM, 2:30PM, 6:30PM", "2:30PM, 10:30AM"]],
    ["says something else", ["<b>Act One:</b> 55 Minutes", "No show at 2:30PM on 18 March"]],
    ["has all days on one line", ["<br />\n<b>18, 19, 21 March 2027:</b>", ", "]],
  ])("keeps the days of a run whose card %s", async (_card, [from, to]) => {
    const html = textCard(DISNEY.replace(from, to));
    expect(html).not.toBe(textCard(DISNEY));

    const event = await firstScraped(panel("13 - 21 Mar 2027", html));

    expect(event).toMatchObject({
      start_time: "2027-03-13T00:00:00+08:00",
      end_time: "2027-03-21T00:00:00+08:00",
      is_recurring: false,
    });
    expect(event._pendingOccurrences).toBeUndefined();
  });

  it("reads the live Jay Chou card, which writes day and clock on one line", async () => {
    const event = await firstScraped(loadFixture("kallang", "jaychou-detail.html"));
    expect(event).toMatchObject({
      start_time: "2027-01-08T20:00:00+08:00",
      end_time: null,
      is_recurring: true,
      _pendingOccurrences: [
        { date: "2027-01-08", start_time: "20:00" },
        { date: "2027-01-09", start_time: "19:30" },
        { date: "2027-01-10", start_time: "19:30" },
      ],
    });
  });

  // A card is read completely or not at all. The first night of a card that is not read
  // keeps the clock it had before cards were read by night, and the others get none.
  it.each([
    ["Day 1 / Day 2", datedCard(["Day 1", "8PM"], ["Day 2", "6:15PM"])],
    ["no label", datedCard([null, "8PM"], [null, "10PM"])],
    ["Doors, below a dated clock", datedCard(["13 Nov 2027", "8PM"], [null, "Doors: 6PM"])],
    [
      "Doors, between dated clocks",
      datedCard(["13 Nov 2027", "8PM"], [null, "Doors: 6PM"], ["14 Nov 2027", "8PM"]),
    ],
    ["Doors, no dates", datedCard([null, "8PM"], [null, "Doors open: 6PM"])],
    ["Doors with a date", datedCard(["13 Nov 2027", "8PM"], ["Doors: 14 Nov 2027", "6PM"])],
    ["a list that is not read", datedCard(["13 Nov 2027", "8PM"], ["13 Nov & 14 Nov", "10PM"])],
    ["Day 2, in a second paragraph", datedCard([null, "8PM</p><p>Day 2: 6:15PM"])],
    [
      "no label in one of two cards",
      datedCard([null, "8PM"]) + datedCard(["13 Nov 2027", "8PM"], ["14 Nov 2027", "6:15PM"]),
    ],
    ["a note above the clock", datedCard(["13 Nov 2027", "8PM", "Second show"], [null, "6PM"])],
    [
      "days below their clocks",
      datedCard([null, "8PM", "13 Nov 2027"], [null, "6:15PM", "14 Nov 2027"]),
    ],
    [
      "days below their clocks, after a day above the first one",
      datedCard(["13 Nov 2027", "8PM"], [null, "9PM", "14 Nov 2027"]),
    ],
    ["a wrong year, on the only clock", datedCard(["13 November 2026", "8PM"])],
    [
      "a wrong year for the first night",
      datedCard(["13 November 2026", "8PM"], ["14 November 2027", "6:15PM"]),
    ],
    [
      "a wrong month for the first night",
      datedCard(["13 October 2027", "8PM"], ["14 November 2027", "6:15PM"]),
    ],
    [
      "days of which one is outside the run",
      datedCard(["13 Nov 2027", "8PM"], ["14 & 15 Nov", "6:15PM"]),
    ],
    [
      "Doors open, below an undated clock",
      datedCard(["13 Nov 2027", "8PM"], [null, "9PM", "Doors open"], ["14 Nov 2027", "8PM"]),
    ],
    [
      "Doors open, below a dated clock",
      datedCard(
        ["13 Nov 2027", "8PM", "Show"],
        ["13 Nov 2027", "6PM", "Doors open"],
        ["14 Nov 2027", "8PM", "Show"],
      ),
    ],
    [
      "missing on a clock before the one above it",
      datedCard(["13 Nov 2027", "8PM"], [null, "6PM"], ["14 Nov 2027", "8PM"]),
    ],
    [
      "missing on a clock that repeats the one above it",
      datedCard(["13 Nov 2027", "8PM"], [null, "8PM"], ["14 Nov 2027", "8PM"]),
    ],
    [
      "missing on the first clock",
      datedCard([null, "8PM"], ["13 Nov 2027", "9PM"], ["14 Nov 2027", "6:15PM"]),
    ],
    [
      "a night that another label names too",
      datedCard(["13 & 14 Nov 2027", "8PM"], ["14 Nov 2027", "9PM"]),
    ],
    [
      "missing in the second of two cards",
      datedCard(["13 Nov 2027", "8PM"], ["14 Nov 2027", "6:15PM"]) +
        datedCard([null, "9PM"]).replace("Event Time", "Show Time"),
    ],
    ["a time after the day", datedCard(["13 Nov 2027", "8PM"], ["14 Nov 2027, from 2pm", "6PM"])],
    ["Day 1, on the only clock", datedCard(["Day 1", "8PM"])],
    ["a weekday behind the day, on the only clock", datedCard(["13 Nov 2027 (Sat)", "8PM"])],
    ["the month before the day, on the only clock", datedCard(["Nov 13, 2027", "8PM"])],
    ["Day 1 / Day 2, with the same clock", datedCard(["Day 1", "8PM"], ["Day 2", "8PM"])],
    ["a list that is not read, on the only clock", datedCard(["13 Nov & 14 Nov 2027", "8PM"])],
  ])("gives only the first night a clock when a label is %s", async (_label, html) => {
    const event = await firstScraped(panel("13 & 14 Nov 2027", html));
    expect(event).toMatchObject({
      start_time: "2027-11-13T20:00:00+08:00",
      end_time: null,
      is_recurring: true,
      _pendingOccurrences: [
        { date: "2027-11-13", start_time: "20:00" },
        { date: "2027-11-14", start_time: "00:00" },
      ],
    });
  });

  // `parseDateLine` skips "12 13", so the clock went to 14 Nov alone.
  it("gives only the first night a clock when a list of nights lacks a comma", async () => {
    const html = datedCard(["12 13 & 14 Nov 2027", "8PM"]);
    const event = await firstScraped(panel("12 - 14 Nov 2027", html));
    expect(event._pendingOccurrences).toEqual([
      { date: "2027-11-12", start_time: "20:00" },
      { date: "2027-11-13", start_time: "00:00" },
      { date: "2027-11-14", start_time: "00:00" },
    ]);
  });

  const jsonLd = `<script type="application/ld+json">${JSON.stringify({
    "@type": "Event",
    name: "Concert",
    startDate: "2027-11-13T20:00:00+08:00",
  })}</script>`;

  it.each([
    ["does not name it", [["14 Nov 2027", "8PM"]], "20:00"],
    [
      "has no clock for it yet",
      [
        ["13 Nov 2027", "TBC"],
        ["14 Nov 2027", "6PM"],
      ],
      "00:00",
    ],
    [
      "has another clock for it",
      [
        ["13 Nov 2027", "7PM"],
        ["14 Nov 2027", "7PM"],
      ],
      "00:00",
    ],
  ] as [string, [string, string][], string][])(
    "keeps the hour of the structured data for the first night when the card %s",
    async (_card, items, lastNight) => {
      const html = panel("13 & 14 Nov 2027", jsonLd + datedCard(...items));
      expect((await firstScraped(html))._pendingOccurrences).toEqual([
        { date: "2027-11-13", start_time: "20:00" },
        { date: "2027-11-14", start_time: lastNight },
      ]);
    },
  );

  it("starts with the first show when the structured data names a later one of that night", async () => {
    const card = datedCard(["13 Nov 2027", "3PM", "8PM"], ["14 Nov 2027", "3PM"]);
    const event = await firstScraped(panel("13 & 14 Nov 2027", jsonLd + card));
    expect(event.start_time).toBe("2027-11-13T15:00:00+08:00");
    expect(event._pendingOccurrences).toEqual([
      { date: "2027-11-13", start_time: "15:00" },
      { date: "2027-11-13", start_time: "20:00" },
      { date: "2027-11-14", start_time: "15:00" },
    ]);
  });

  /** The first listed event when DeepSeek answers `start_time` and `end_time` for its text. */
  async function firstScrapedWithAnswer(html: string, start_time: string, end_time?: string) {
    vi.mocked(applyDateAutoFix).mockImplementation(async (event) => {
      event.start_time = start_time;
      if (end_time) event.end_time = end_time;
    });
    try {
      return await firstScraped(html);
    } finally {
      vi.mocked(applyDateAutoFix).mockReset().mockResolvedValue(undefined);
    }
  }

  // Every stored answer for a run of days ends on its last day, and a bare date comes
  // back from the cache as SGT midnight in UTC.
  it.each([
    ["and the last day", "2027-01-29T16:00:00+00:00"],
    ["and no end", undefined],
  ])("lists every night of a run when DeepSeek reads an hour %s", async (_answer, end_time) => {
    const start_time = "2027-01-29T11:30:00+00:00";
    const event = await firstScrapedWithAnswer(panel("29 & 30 Jan 2027"), start_time, end_time);
    expect(Date.parse(event.start_time)).toBe(Date.parse(start_time));
    expect(event).toMatchObject({
      end_time: null,
      is_recurring: true,
      _pendingOccurrences: [
        { date: "2027-01-29", start_time: "19:30" },
        { date: "2027-01-30", start_time: "19:30" },
      ],
    });
  });

  it.each([
    ["the first night", datedCard(["29 Jan 2027", "TBC"], ["30 Jan 2027", "6PM"])],
    ["the whole run", datedCard([null, "TBC"])],
  ])("gives only the first night DeepSeek's hour when %s is TBC", async (_what, html) => {
    const start_time = "2027-01-29T11:30:00+00:00";
    const event = await firstScrapedWithAnswer(panel("29 & 30 Jan 2027", html), start_time);
    expect(event._pendingOccurrences).toEqual([
      { date: "2027-01-29", start_time: "19:30" },
      { date: "2027-01-30", start_time: "00:00" },
    ]);
  });

  // The listing text and the panel disagree, and an end taken from the panel could lie
  // before the start.
  it.each([
    ["start day", "2027-02-19T16:00:00+00:00", undefined],
    ["start day and hour", "2027-02-20T11:30:00+00:00", undefined],
    ["last day", "2027-01-16T11:30:00+00:00", "2027-01-17T16:00:00+00:00"],
  ])("leaves a run alone when DeepSeek reads another %s", async (_answer, start, end) => {
    const event = await firstScrapedWithAnswer(panel("16 - 17 Jan 2027"), start, end);
    expect(event).toMatchObject({
      start_time: start,
      end_time: end ?? null,
      is_recurring: false,
    });
    expect(event._pendingOccurrences).toBeUndefined();
  });

  it("keeps the hours DeepSeek reads", async () => {
    expect(
      await firstScrapedWithAnswer(
        panel("8 - 10 Jan 2027"),
        "2027-01-08T10:00:00+08:00",
        "2027-01-10T22:00:00+08:00",
      ),
    ).toMatchObject({
      start_time: "2027-01-08T10:00:00+08:00",
      end_time: "2027-01-10T22:00:00+08:00",
      is_recurring: false,
    });
  });
});

/**
 * #183. A row that no detail page can time keeps the days of its card. The repo
 * stores a day without a clock as SGT midnight, and the site and the reports ask
 * `isSGTMidnight` for it. The card wrote UTC midnight, which is 08:00 SGT: the
 * site showed "8:00 am", and a day without an end was over at 11:00.
 */
describe("scrapeSportsHub — a row that no detail page can time (#183)", () => {
  /** The rows of a scrape whose detail pages answer `detail(url)`; null is a 403. */
  async function scraped(detail: (url: string) => string | null) {
    const listing = loadFixture("sportshub", LISTING);
    vi.mocked(upsertEvents).mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const body = url === EVENTS_URL ? listing : detail(url);
        return { ok: body !== null, status: body === null ? 403 : 200, text: async () => body };
      }),
    );
    await scrapeSportsHub();
    const rows = vi.mocked(upsertEvents).mock.calls.at(-1)![0];
    for (const { title, start_time, end_time } of rows) {
      expect(isSGTMidnight(start_time), `${title} starts ${start_time}`).toBe(true);
      if (end_time) expect(isSGTMidnight(end_time), `${title} ends ${end_time}`).toBe(true);
    }
    return (title: string) => {
      const { start_time, end_time } = rows.find((e) => e.title.startsWith(title))!;
      return [sgtDate(start_time), end_time && sgtDate(end_time)];
    };
  }

  it("is stored at SGT midnight on the days of its card", async () => {
    const days = await scraped(() => null);

    expect(days("Power Station")).toEqual(["2026-08-20", null]);
    expect(days("Good Pet Fair")).toEqual(["2026-08-22", "2026-08-23"]);
    expect(days("Fan Swap Zone")).toEqual(["2026-08-14", "2026-12-22"]);
  });

  it("stays at SGT midnight when its page corrects the days", async () => {
    const days = await scraped((url) =>
      url.includes("pet-fair")
        ? `<p>Date: 29 Aug 2026 - 31 Aug 2026</p>${kallangOthers}`
        : url.includes("power-station")
          ? `<p>Date: 22 Aug 2026</p>${kallangOthers}`
          : null,
    );

    expect(days("Power Station")).toEqual(["2026-08-22", null]);
    expect(days("Good Pet Fair")).toEqual(["2026-08-29", "2026-08-31"]);
  });
});
