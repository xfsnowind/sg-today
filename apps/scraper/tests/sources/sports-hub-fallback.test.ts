/**
 * #293 — a sportshub run without the listing's data blob is fed by a parser of the cards
 * on a page: of the current listing, or of the one before the site was rebuilt. That one
 * names a stored show by another id, and an upsert under a new id is a second row of the
 * show on the site. So such a run writes only rows that are stored already, and says what
 * it left out.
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
import { visit } from "../helpers/stub-site.js";

afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  db.reset();
  clearRuleCache();
});

interface Show {
  title: string;
  href: string;
}
const current = (slug: string) => `/en/things-to-do/events/${slug}.html`;

const BTS = "bts-world-tour--arirang--in-singapore";
const bts = { title: "BTS World Tour 'ARIRANG' In Singapore", href: current(BTS) };
const btsBefore = { ...bts, href: "/events/bts-world-tour-arirang-singapore" };
const lany = { title: "LANY: Soft World Tour", href: current("lany-soft-world-tour") };

const NO_CARDS = "<html><body>no listing</body></html>";
const blob = (...shows: Show[]) => {
  const cardList = shows.map(({ title, href }) => ({
    title,
    webDetailPath: href,
    dates: ["2027-03-06"],
    displayDate: "6 Mar 2027",
  }));
  const props = JSON.stringify({ cardList }).replaceAll('"', "&quot;");
  return `<div data-cmp-is="cardListing" data-props="${props}"></div>`;
};
const cards = (...shows: Show[]) =>
  shows
    .map(
      ({ title, href }) => `
        <div class="event-card col-lg-4">
          <a class="event-card__title" href="${href}">${title}</a>
          <div class="event-card__time">6 Mar 2027</div>
        </div>`,
    )
    .join("");

async function scrape(site: { listing: string; oldListing?: string; page?: string }) {
  const { listing, oldListing = NO_CARDS, page = kallangPage } = site;
  const run = await visit(
    scrapeSportsHub,
    siteWith({
      [KALLANG]: page,
      [EVENTS_URL]: listing,
      [`${KALLANG}/events`]: oldListing,
      [`${KALLANG}/events/`]: page,
      [`${KALLANG}/events?page=`]: NO_CARDS,
    }),
  );
  return { ...run, leftOut: run.warnings.filter((w) => w.kind === "unwritten") };
}
const storedIds = () => db.rows("events").map((row) => row.source_id);
const leftOut = ({ title, href }: Show, id: string) => ({
  source: "sportshub",
  selector: `${id} from a fallback parser`,
  detail:
    "a show was not written, because only a fallback parser read it and no stored row has " +
    "its id: it is new, or it is stored under another id",
  sample: `${title} (${id})`,
  url: `${KALLANG}${href}`,
  kind: "unwritten",
  count: 1,
});

describe("sportshub, a run that a fallback parser fed (#293)", () => {
  it("updates the stored row of a card on the current listing", async () => {
    await scrape({ listing: blob(bts) });
    expect(storedIds()).toEqual([BTS]);

    const run = await scrape({ listing: cards({ ...bts, title: "BTS: ARIRANG" }) });

    expect(run.outcome).toEqual({ found: 1, created: 0, updated: 1 });
    expect(db.rows("events")).toMatchObject([{ source_id: BTS, title: "BTS: ARIRANG" }]);
    expect(run.leftOut).toEqual([]);
  });

  it("writes no second row for a show that the old listing names by another id", async () => {
    await scrape({ listing: blob(bts) });
    const before = structuredClone(db.rows("events"));

    const run = await scrape({ listing: NO_CARDS, oldListing: cards(btsBefore) });

    expect(run.outcome).toEqual({ found: 1, created: 0, updated: 0 });
    expect(db.rows("events")).toEqual(before);
    expect(run.leftOut).toEqual([leftOut(btsBefore, "bts-world-tour-arirang-singapore")]);
  });

  it("leaves out a new show, says so, and writes it when the blob is back", async () => {
    await scrape({ listing: blob(bts) });

    const run = await scrape({ listing: cards(bts, lany) });

    expect(run.outcome).toEqual({ found: 2, created: 0, updated: 1 });
    expect(storedIds()).toEqual([BTS]);
    expect(run.leftOut).toEqual([leftOut(lany, "lany-soft-world-tour")]);

    await scrape({ listing: blob(bts, lany) });
    expect(storedIds()).toEqual([BTS, "lany-soft-world-tour"]);
  });

  it("finds the stored row of each match of a series", async () => {
    const mizuho = { title: "Mizuho Blue Challenge", href: current("mizuho-blue-challenge") };
    const page = loadFixture("kallang", "mizuho-detail.html");
    await scrape({ listing: blob(mizuho), page });
    const matches = storedIds();
    expect(matches).toHaveLength(3);

    const run = await scrape({ listing: cards(mizuho), page });

    expect(run.outcome).toEqual({ found: 3, created: 0, updated: 3 });
    expect(storedIds()).toEqual(matches);
    expect(run.leftOut).toEqual([]);
  });

  it("fails, and writes nothing, when the stored ids cannot be read", async () => {
    db.fault = ({ table }) => (table === "events" ? { error: { message: "timeout" } } : undefined);

    const run = await scrape({ listing: cards(bts) });

    expect(run.outcome).toEqual({
      throws: "Error: [sportshub] reading the stored ids failed: timeout",
    });
    expect(storedIds()).toEqual([]);
  });
});
