/**
 * #293 — a sportshub run that cannot read the listing's data blob. The cards of a page can
 * still name the shows: of the listing itself, or of the one before the site was rebuilt,
 * which gives a stored show another id and says less about it. A row made of such a card
 * was a second row of the show on the site, or took the hours and the price from the
 * stored one. So the run writes nothing, and the digest names the shows with no stored row.
 *
 * The source, the upsert and the database run for real, so these tests look at the rows.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({
    schema: {
      events: {
        unique: [["source", "source_id"]],
        defaults: (n) => ({ id: `row-${n}`, currency: "SGD", status: "active" }),
      },
    },
  });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";
import { EVENTS_URL, scrapeSportsHub } from "../../src/sources/sports-hub.js";
import { loadFixture } from "../fixtures/_helpers/load.js";
import { KALLANG, kallangPage, siteWith } from "../helpers/source-pages.js";
import { visit, type Answer } from "../helpers/stub-site.js";
import { renderHealthDigest } from "../lib/render-digest.js";

afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  db.reset();
  clearRuleCache();
});

const OLD_LISTING = `${KALLANG}/events`;
const NOTHING = "<html><body>no listing</body></html>";
const refused: Answer = () => new Response("", { status: 403 });

const row = (source_id: string, title: string, more: object = {}) => ({
  source: "sportshub",
  source_id,
  title,
  status: "active",
  description: "Two nights, with every hit. (National Stadium)",
  start_time: "2027-03-06T11:00:00+00:00",
  end_time: "2027-03-06T14:00:00+00:00",
  is_free: true,
  price_min: 148,
  ...more,
});
const BTS = row("bts-world-tour--arirang--in-singapore", "BTS World Tour 'ARIRANG' In Singapore");

const card = (href: string, title: string, date = "6 Mar 2027") => `
  <div class="event-card col-lg-4">
    <div class="event-card__banner"><a class="event-card__link" href="${href}"><img src="/x.jpg"></a></div>
    <div class="event-card__body">
      <a class="event-card__title" href="${href}">${title}</a>
      <div class="event-card__time">${date}</div>
    </div>
  </div>`;
const oldBts = card(
  "/events/bts-world-tour-arirang-singapore",
  "BTS WORLD TOUR &#039;ARIRANG&#039; IN SINGAPORE",
);

interface Site {
  listing?: string | Answer;
  /** The pages of the listing before the rebuild. */
  oldListing?: string[];
}
async function scrape({ listing = NOTHING, oldListing = [] }: Site) {
  const oldPages = oldListing.map((html, n) => [`${OLD_LISTING}${n ? `?page=${n}` : ""}`, html]);
  const run = await visit(
    scrapeSportsHub,
    siteWith({
      [KALLANG]: kallangPage,
      [EVENTS_URL]: listing,
      [OLD_LISTING]: NOTHING,
      [`${OLD_LISTING}?page=`]: NOTHING,
      ...Object.fromEntries(oldPages),
    }),
  );
  return { ...run, watched: run.warnings.filter((w) => w.kind === "unwritten") };
}
const seen = (shows: number, notStored: number, names?: string) => ({
  source: "sportshub",
  selector: "event-card",
  detail:
    "this run updated no show, because the AEM listing could not be read; cards on a page " +
    `name ${shows} shows, and ${notStored} of them have no stored row`,
  ...(names && { sample: names }),
  kind: "unwritten",
  count: 1,
});

const CAP_LINE = {
  source: "sportshub",
  selector: "listing pages (MAX_PAGES)",
  detail:
    "read 3 listing pages, and the site does not say how many there are, so the events on the " +
    "rest are not read this run",
  url: OLD_LISTING,
  truncation: "budget",
  count: 1,
};

describe("sportshub, a run without the listing's blob (#293)", () => {
  it.each<[string, Site]>([
    [
      "the listing, under the stored id",
      { listing: card(`/en/things-to-do/events/${BTS.source_id}.html`, "BTS: ARIRANG") },
    ],
    ["the old listing, under another id", { oldListing: [oldBts] }],
    ["the old listing, while the listing is refused", { listing: refused, oldListing: [oldBts] }],
  ])("leaves the stored row of a card on %s as it is", async (_where, site) => {
    db.reset({ events: [BTS] });
    const before = structuredClone(db.rows("events"));

    const run = await scrape(site);

    expect(run.outcome).toEqual({ found: 0, created: 0, updated: 0 });
    expect(db.rows("events")).toEqual(before);
    expect(run.watched).toEqual([seen(1, 0)]);
    expect(run.asked.filter((r) => r.includes("/events/"))).toEqual([]);
  });

  it("names every show that has no stored row, in one warning", async () => {
    db.reset({ events: [BTS, row("lany-soft-world-tour", "LANY", { status: "cancelled" })] });
    const linkOnly = card("/events/gone", "").replace(/<a [^>]*__title[^]*?<\/a>/, "");

    const cards = [
      oldBts,
      card("/events/lany-soft-world-tour", "LANY"),
      card("/events/fan-swap-zone", "Fan Swap Zone", "Multiple dates"),
      linkOnly,
    ];

    const run = await scrape({ oldListing: [cards.join("")] });

    expect(db.rows("events")).toHaveLength(2);
    expect(run.watched).toEqual([seen(4, 3, "LANY; Fan Swap Zone; gone")]);
  });

  it("does not take last year's edition for the show of a card with its title", async () => {
    const over = { start_time: "2025-03-06T02:00:00+00:00", end_time: "2025-03-07T10:00:00+00:00" };
    db.reset({ events: [row("good-pet-fair", "Good Pet Fair", over)] });

    const run = await scrape({ listing: card("/events/good-pet-fair-2027.html", "Good Pet Fair") });

    expect(run.watched).toEqual([seen(1, 1, "Good Pet Fair")]);
  });

  it("finds a series by the row of one of its matches", async () => {
    const mizuho = "Mizuho Blue Challenge";
    db.reset({ events: [row("mizuho-blue-challenge-2026-11-14", `${mizuho}: Japan vs Brazil`)] });

    const run = await scrape({ listing: card("/events/mizuho-blue-challenge.html", mizuho) });

    expect(run.watched).toEqual([seen(1, 0)]);
  });

  it("reads the cards of the recorded old listing", async () => {
    db.reset({ events: [row("futsal-finals-2026", "FUTSAL FINALS 2026")] });

    const run = await scrape({
      oldListing: [loadFixture("sportshub", "listing-multi-card-2026-06-21.html")],
    });

    expect(run.watched).toEqual([seen(3, 2, "Major Concert Night; Sports Day Out")]);
  });

  it("reads three pages at most, and counts a show once", async () => {
    const run = await scrape({ oldListing: [oldBts, oldBts, oldBts, oldBts] });

    expect(run.asked).toEqual([
      `GET ${EVENTS_URL}`,
      `GET ${OLD_LISTING}`,
      `GET ${OLD_LISTING}?page=1`,
      `GET ${OLD_LISTING}?page=2`,
    ]);
    expect(run.watched).toEqual([seen(1, 1, "BTS WORLD TOUR 'ARIRANG' IN SINGAPORE")]);
  });

  it.each([
    ["says that the old listing can go on after the third page", 3, [CAP_LINE]],
    ["says nothing of a cap when the old listing ends before the third page", 2, []],
  ])("%s", async (_what, pages, lines) => {
    const run = await scrape({ oldListing: Array.from({ length: pages }, () => oldBts) });

    expect(run.warnings.filter((w) => w.truncation)).toEqual(lines);
  });

  it("fails when the stored shows cannot be read", async () => {
    db.fault = ({ table }) => (table === "events" ? { error: { message: "timeout" } } : undefined);

    const run = await scrape({ oldListing: [oldBts] });

    expect(run.outcome).toEqual({
      throws: "Error: [sportshub] reading the stored shows failed: timeout",
    });
    // The broken listing is in the digest all the same.
    expect(run.warnings).toMatchObject([{ selector: "cardListing data-props cardList" }]);
  });

  // Without the line on the skipped check, the rows it reported before read as cleared.
  it.each<[string, Site]>([
    ["has no card either", {}],
    ["is refused", { listing: refused }],
  ])("says that the abandoned rows were not checked when the listing %s", async (_what, site) => {
    const run = await scrape(site);

    expect(run.outcome).toEqual({ found: 0, created: 0, updated: 0 });
    expect(run.warnings).toContainEqual(
      expect.objectContaining({
        detail: expect.stringContaining(
          "abandoned-row check skipped (read 0 of 1 AEM cardListing blob)",
        ),
      }),
    );
  });

  it.each<[string, Site, string]>([
    ["has no blob", {}, "its cardListing blob yielded 0 events"],
    ["is refused", { listing: refused }, "HTTP 403"],
  ])("asks for action on the first day that the listing %s", async (_what, site, cause) => {
    const run = await scrape({ ...site, oldListing: [card("/events/new-show", "New Show")] });

    const { subject, text } = await renderHealthDigest({
      zeroFoundSources: ["sportshub"],
      zeroStreaks: { sportshub: 1 },
      fetchFailures: run.failures,
      structureWarnings: run.warnings,
    });
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain(cause);
    expect(text).toContain("name 1 shows, and 1 of them have no stored row: New Show.");
    expect(text).toContain("abandoned-row check skipped (read 0 of 1 AEM cardListing blob)");
  });
});
