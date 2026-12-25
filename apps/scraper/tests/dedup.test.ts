/**
 * dedup over an in-memory `events` table. The site lists `active` rows only, so
 * each test asserts the status that every row is left with.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { db, trigger } = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("./helpers/supabase-fake.js");
  // The `events_updated_at` trigger: every row that an update touches gets the
  // time of the write. `batches` holds the ids that each update request wrote.
  const trigger = { now: "", batches: [] as unknown[][] };
  const db = fakeSupabase({
    schema: {
      events: {
        onUpdate: (row) => {
          row.updated_at = trigger.now;
          (trigger.batches[db.requests.length] ??= []).push(row.id);
        },
      },
    },
  });
  return { db, trigger };
});
vi.mock("../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { dedup } from "../src/dedup.js";
import { getScraperSchedules } from "../src/lib/run/scraper-schedule.js";

type EventRow = { id: string; start_time: string; updated_at: string | null } & Record<
  string,
  unknown
>;

function makeEvent(overrides: Partial<EventRow> = {}): EventRow {
  return {
    id: "evt-1",
    title: "Test Event",
    source: "sistic",
    start_time: "2026-04-20T10:00:00.000Z",
    status: "active",
    source_url: null,
    // The keeper of a same-source pair is picked by this column. One value for
    // every row is a tie, so the row that starts first is kept.
    updated_at: "2026-09-04T00:00:00.000Z",
    ...overrides,
  };
}

const READ_TIMEOUT = { message: "canceling statement due to statement timeout" };

const statuses = () => Object.fromEntries(db.rows("events").map((r) => [r.id, r.status]));
const table = () => db.rows("events").map((r) => ({ ...r }));
/** How many rows each update request wrote, in the order of the requests. */
const batchSizes = () => trigger.batches.filter(Boolean).map((ids) => ids.length);

/** Fails the `nth` (1-based) update request. */
function failWrite(nth: number) {
  let writes = 0;
  db.fault = ({ op }) =>
    op === "update" && ++writes === nth ? { error: READ_TIMEOUT } : undefined;
}

async function statusesAfterDedup(...events: EventRow[]) {
  db.reset({ events });
  await dedup();
  return statuses();
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  db.reset();
  trigger.now = "2026-09-05T19:10:00.000Z";
  trigger.batches = [];
});
afterEach(() => vi.restoreAllMocks());

describe("dedup", () => {
  it("hides the lower-priority source of two equal titles on one day", async () => {
    const title = "Jazz Concert at Esplanade";
    expect(
      await statusesAfterDedup(
        makeEvent({ id: "a1", title, source: "sistic" }),
        makeEvent({ id: "a2", title, source: "eventbrite" }),
      ),
    ).toEqual({ a1: "active", a2: "duplicate" });
  });

  it("marks cross-source duplicates that share a canonical URL despite different titles", async () => {
    // Real-world case: GBTB's tulipmania page is republished by visitsg under
    // a longer title. Title-based comparison fails (Jaccard < 0.8) but the
    // source_url collapses to the same canonical URL after stripping utm_*.
    const page =
      "https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/tulipmania-2026.html?utm_source=sgtoday&utm_medium=event_card";
    expect(
      await statusesAfterDedup(
        makeEvent({
          id: "gbtb-1",
          title: "Tulipmania 2026",
          source: "gbtb",
          source_url: `${page}&utm_campaign=gbtb`,
        }),
        makeEvent({
          id: "visitsg-1",
          title: "Tulipmania at Gardens by the Bay",
          source: "visitsg",
          source_url: `${page}&utm_campaign=visitsg`,
        }),
      ),
    ).toEqual({ "gbtb-1": "active", "visitsg-1": "duplicate" });
  });

  // Canonical-URL matching must NOT be fenced by the start-date bucket: two
  // sources often disagree on the day a long run opens. "Meet Our Pango-pup!"
  // showed twice on /exhibitions (2026-07-07) despite identical canonical URLs.
  it("marks same-canonical-URL duplicates even when start dates differ (Pango-pup case)", async () => {
    const page =
      "https://www.mandai.com/en/discover-mandai/events/night-safari/meet-our-pango-pup.html?utm_source=sgtoday&utm_medium=event_card";
    expect(
      await statusesAfterDedup(
        makeEvent({
          id: "mandai-1",
          title: "Meet Our Pango-pup!",
          source: "mandai",
          start_time: "2026-03-31T16:00:00.000Z", // SGT midnight 1 Apr
          source_url: `${page}&utm_campaign=mandai`,
        }),
        makeEvent({
          id: "visitsg-1",
          title: "Meet Our Pango-pup! at Night Safari",
          source: "visitsg",
          start_time: "2026-04-02T00:00:00.000Z", // the SGT day after
          source_url: `${page}&utm_campaign=visitsg`,
        }),
      ),
    ).toEqual({ "mandai-1": "active", "visitsg-1": "duplicate" });
  });

  it("keeps only the top-priority row when 3+ sources share one canonical URL", async () => {
    const page = "https://www.minecraftexperience.com/singapore/?utm_campaign=";
    expect(
      await statusesAfterDedup(
        makeEvent({
          id: "onepa-1",
          source: "onepa",
          start_time: "2026-04-20T02:00:00.000Z",
          source_url: `${page}onepa`,
        }),
        makeEvent({
          id: "mandai-1",
          source: "mandai",
          start_time: "2026-04-23T16:00:00.000Z",
          source_url: `${page}mandai`,
        }),
        makeEvent({
          id: "visitsg-1",
          source: "visitsg",
          start_time: "2026-04-24T00:00:00.000Z",
          source_url: `${page}visitsg`,
        }),
      ),
    ).toEqual({ "onepa-1": "duplicate", "mandai-1": "active", "visitsg-1": "duplicate" });
  });

  it("does NOT fold same-source rows via the global URL pass", async () => {
    // Two rows from ONE source sharing a URL are a scraper-side concern
    // (UNIQUE(source, source_id) / venue-suffix pass), so the cross-source
    // URL pass must leave them alone.
    expect(
      await statusesAfterDedup(
        makeEvent({
          id: "m1",
          title: "Ranger Buddies Quest",
          source: "mandai",
          start_time: "2026-04-01T16:00:00.000Z",
          source_url: "https://www.mandai.com/rbq.html?utm_campaign=a",
        }),
        makeEvent({
          id: "m2",
          title: "Ranger Buddies Quest — Holiday Edition",
          source: "mandai",
          start_time: "2026-06-01T16:00:00.000Z",
          source_url: "https://www.mandai.com/rbq.html?utm_campaign=b",
        }),
      ),
    ).toEqual({ m1: "active", m2: "active" });
  });

  it("hides one of two equal titles on one day although their URLs differ", async () => {
    expect(
      await statusesAfterDedup(
        makeEvent({
          id: "x1",
          title: "Yoga in the Park",
          source: "gbtb",
          source_url: "https://example.com/yoga-east",
        }),
        makeEvent({
          id: "x2",
          title: "Yoga in the Park",
          source: "visitsg",
          source_url: "https://example.com/yoga-west",
        }),
      ),
    ).toEqual({ x1: "active", x2: "duplicate" });
  });

  it("does not hide a listing behind one that a third source has hidden", async () => {
    // The short title is in both others, which have little in common.
    expect(
      await statusesAfterDedup(
        makeEvent({
          id: "y1",
          title: "Beach Yoga Morning with Breakfast Buffet and Music",
          source: "sistic",
        }),
        makeEvent({ id: "y2", title: "Beach Yoga Morning", source: "visitsg" }),
        makeEvent({
          id: "y3",
          title: "Kids Beach Yoga Morning Class Level One",
          source: "nparks",
        }),
      ),
    ).toEqual({ y1: "active", y2: "duplicate", y3: "active" });
  });

  it("luma wins over meetup when same canonical URL (luma > meetup despite Meetup syndication)", async () => {
    expect(
      await statusesAfterDedup(
        makeEvent({
          id: "luma-2",
          title: "Singapore AI Builders Meetup",
          source: "luma",
          source_url: "https://luma.com/sg-ai-builders?utm_source=sgtoday",
          start_time: "2026-07-15T19:00:00.000Z",
        }),
        makeEvent({
          id: "meetup-2",
          title: "SG AI Builders — Monthly",
          source: "meetup",
          source_url: "https://luma.com/sg-ai-builders?utm_medium=meetup_x",
          start_time: "2026-07-15T19:00:00.000Z",
        }),
      ),
    ).toEqual({ "luma-2": "active", "meetup-2": "duplicate" });
  });

  it("natgallery wins over visitsg when same canonical URL (canonical-venue rule applies via URL match)", async () => {
    // Real-world case from 2026-06-20 audit: visitsg's "He Xiangning: Ink &
    // Intent ... at National Gallery Singapore" links to the same natgallery
    // detail URL as the natgallery row. Without this rule, visitsg syndication
    // was winning over the canonical natgallery row.
    const page =
      "https://www.nationalgallery.sg/sg/en/exhibitions/he-xiangning-ink-intent.html?utm_source=sgtoday&utm_medium=event_card";
    expect(
      await statusesAfterDedup(
        makeEvent({
          id: "ng-1",
          title: "He Xiangning: Ink & Intent",
          source: "natgallery",
          source_url: `${page}&utm_campaign=natgallery`,
          start_time: "2026-04-01T02:00:00.000Z",
        }),
        makeEvent({
          id: "vsg-3",
          title: "He Xiangning: Ink & Intent at National Gallery Singapore",
          source: "visitsg",
          source_url: `${page}&utm_campaign=visitsg`,
          start_time: "2026-04-01T02:00:00.000Z",
        }),
      ),
    ).toEqual({ "ng-1": "active", "vsg-3": "duplicate" });
  });

  it("does not let a stale cancelled higher-priority row bury an active lower-priority row (M5)", async () => {
    // sistic is the highest-priority source. If a stale sistic row is
    // `cancelled` (e.g. its event 404'd) but still shares a canonical URL with
    // an active visitsg row, keeper selection (by priority only) would pick
    // the cancelled sistic and mark the active visitsg as duplicate, hiding a
    // valid event. Only active rows must participate.
    const shared = { title: "Some Show", source_url: "https://example.com/e/1" };
    expect(
      await statusesAfterDedup(
        makeEvent({ id: "sis-dead", source: "sistic", status: "cancelled", ...shared }),
        makeEvent({ id: "vsg-live", source: "visitsg", ...shared }),
      ),
    ).toEqual({ "sis-dead": "cancelled", "vsg-live": "active" });
  });

  it.each([
    ["the same time of the next day", "2026-04-20T10:00:00.000Z", "2026-04-21T10:00:00.000Z"],
    ["the next minute, past SGT midnight", "2026-01-01T15:59:00.000Z", "2026-01-01T16:00:00.000Z"],
  ])("does not mark events on different dates as duplicates: %s", async (_when, one, other) => {
    expect(
      await statusesAfterDedup(
        makeEvent({ id: "b1", title: "Jazz Concert", source: "sistic", start_time: one }),
        makeEvent({ id: "b2", title: "Jazz Concert", source: "eventbrite", start_time: other }),
      ),
    ).toEqual({ b1: "active", b2: "active" });
  });

  // A day without a clock is stored as SGT midnight, which is 16:00 UTC the day before (#183).
  it("compares the titles of one SGT day from its first minute to its last", async () => {
    expect(
      await statusesAfterDedup(
        makeEvent({ id: "b1", source: "sistic", start_time: "2025-12-31T16:00:00.000Z" }),
        makeEvent({ id: "b2", source: "eventbrite", start_time: "2026-01-01T15:59:00.000Z" }),
      ),
    ).toEqual({ b1: "active", b2: "duplicate" });
  });

  it("marks one source's rows as duplicates when only the name of the place differs", async () => {
    expect(
      await statusesAfterDedup(
        makeEvent({
          id: "c1",
          title: "This Is Home - Voice & Keyboard @ Novena Square",
          source: "onepa",
        }),
        makeEvent({
          id: "c2",
          title: "This Is Home - Voice & Keyboard @ Velocity Novena Square",
          source: "onepa",
          start_time: "2026-04-20T11:00:00.000Z",
        }),
      ),
    ).toEqual({ c1: "active", c2: "duplicate" });
  });

  it("marks same-source same-start_time near-duplicate titles as duplicates", async () => {
    const start_time = "2026-04-29T02:30:00.000Z";
    expect(
      await statusesAfterDedup(
        makeEvent({
          id: "rp1",
          title: "Botanical Postcard Design & Painting with Watercolour Illustration",
          source: "eventbrite",
          start_time,
        }),
        makeEvent({
          id: "rp2",
          title: "Botanical Postcard Design & Painting w. Watercolour Illustration",
          source: "eventbrite",
          start_time,
        }),
      ),
    ).toEqual({ rp1: "active", rp2: "duplicate" });
  });

  it("does NOT mark same-source near-duplicate titles at different start_times", async () => {
    // The pair above, the second one four hours later: two sessions of a series.
    expect(
      await statusesAfterDedup(
        makeEvent({
          id: "ms1",
          title: "Botanical Postcard Design & Painting with Watercolour Illustration",
          source: "eventbrite",
          start_time: "2026-04-29T02:30:00.000Z",
        }),
        makeEvent({
          id: "ms2",
          title: "Botanical Postcard Design & Painting w. Watercolour Illustration",
          source: "eventbrite",
          start_time: "2026-04-29T06:30:00.000Z",
        }),
      ),
    ).toEqual({ ms1: "active", ms2: "active" });
  });

  it("does nothing when only one event per date", async () => {
    expect(
      await statusesAfterDedup(
        makeEvent({ id: "d1", title: "Solo Event", start_time: "2026-04-20T10:00:00.000Z" }),
        makeEvent({ id: "d2", title: "Another Event", start_time: "2026-04-21T10:00:00.000Z" }),
      ),
    ).toEqual({ d1: "active", d2: "active" });
  });
});

describe("which source keeps an event that two sources list", () => {
  /** Lists one event at both sources, and `first` is read first. */
  const pair = (id: string, first: string, second: string) => {
    // Three words of their own per pair, so that only the two rows of a pair match.
    const title = `Show${id} by band${id} at hall${id}`;
    return [
      makeEvent({ id: `${id}:${first}`, title, source: first }),
      makeEvent({ id: `${id}:${second}`, title, source: second }),
    ];
  };

  it.each([
    ["sistic", "eventbrite", "sistic is the ticketing source"],
    ["sistic", "luma", "sistic is the ticketing source"],
    ["luma", "eventbrite", "luma is the canonical AI/tech meetup host"],
    ["luma", "meetup", "luma is the canonical AI/tech meetup host"],
    ["heritage-fest", "visitsg", "NHB organises HeritageFest"],
    ["heritage-museum", "visitsg", "the NHB sub-sites are canonical for museum exhibits"],
    ["natgallery", "visitsg", "the gallery organises its own exhibitions"],
    ["esplanade", "visitsg", "esplanade owns its venue programmes"],
    ["mandai", "visitsg", "mandai owns its zoo, river-wonders and bird-paradise events"],
    ["sentosa", "visitsg", "sentosa owns the events on its island"],
    ["onepa", "activesg", "activesg is ranked lowest"],
    ["activesg", "not-a-source", "a source without a rank loses to every ranked one"],
  ])("%s over %s, whichever is read first: %s", async (keeper, other) => {
    expect(
      await statusesAfterDedup(...pair("1", keeper, other), ...pair("2", other, keeper)),
    ).toEqual({
      [`1:${keeper}`]: "active",
      [`1:${other}`]: "duplicate",
      [`2:${other}`]: "duplicate",
      [`2:${keeper}`]: "active",
    });
  });

  // Without a rank a new source loses every tie, and nothing says so.
  it("ranks every source of the daily run", async () => {
    const daily = getScraperSchedules()
      .filter(({ group }) => group !== "disabled")
      .map(({ source }) => source);
    expect(daily).toContain("sistic");

    const after = await statusesAfterDedup(
      ...daily.flatMap((source, i) => pair(String(i), "not-a-source", source)),
    );

    expect(after).toEqual(
      Object.fromEntries(
        daily.flatMap((source, i) => [
          [`${i}:not-a-source`, "duplicate"],
          [`${i}:${source}`, "active"],
        ]),
      ),
    );
  });
});

describe("same-source keeper: the row the source still lists (#60 audit)", () => {
  // WHY THIS EXISTS. `keeping first` picked whichever row sorted earliest by
  // `start_time`, which carries NO information about which upstream slug is
  // still live. Measured 2026-09-05 over all 13,246 active rows: of the 18
  // same-source venue-variant pairs, "keep first" chose the STALER row
  // 18 times out of 18. Not occasionally wrong: systematically inverted.
  //
  // The signal is `events.updated_at`, maintained by the DB trigger
  // `events_updated_at` (initial_schema.sql:80), not by scraper code. Every
  // upsert is ON CONFLICT DO UPDATE, so a row the source re-lists has its
  // timestamp advanced; a row the source has abandoned keeps the timestamp
  // it had when the slug changed.
  //
  // Real case behind these fixtures (onepa slug migration): bare numeric
  // source_ids ("10710480") vs prefixed ("PA-Event-10710480"). dedup kept the
  // bare ones, so the live row was marked duplicate and the dead row stayed on
  // the site with a frozen image, date and price.
  const STALE = "2026-06-15T00:00:00.000Z"; // slug changed here, never touched again
  const FRESH = "2026-09-04T00:00:00.000Z"; // source re-listed it yesterday

  const tampines = (overrides: Partial<EventRow>) =>
    makeEvent({
      title: "This Is Home - Voice & Keyboard @ Tampines",
      source: "onepa",
      start_time: "2026-04-20T10:00:00.000Z",
      ...overrides,
    });
  const plaza = (overrides: Partial<EventRow>) =>
    makeEvent({
      title: "This Is Home - Voice & Keyboard @ Tampines Plaza",
      source: "onepa",
      start_time: "2026-04-20T11:00:00.000Z",
      ...overrides,
    });

  it("marks the STALE row, not whichever sorts first", async () => {
    // The abandoned row sorts first by start_time, so the old rule kept it.
    expect(
      await statusesAfterDedup(
        tampines({ id: "dead", updated_at: STALE }),
        plaza({ id: "live", updated_at: FRESH }),
      ),
    ).toEqual({ dead: "duplicate", live: "active" });
  });

  it("marks the STALE row when it sorts second too", async () => {
    expect(
      await statusesAfterDedup(
        tampines({ id: "live", updated_at: FRESH }),
        plaza({ id: "dead", updated_at: STALE }),
      ),
    ).toEqual({ live: "active", dead: "duplicate" });
  });

  it("falls back to the OLD keep-first rule when timestamps are within a day", async () => {
    // PINS THE OLD BEHAVIOUR ON PURPOSE (CLAUDE.md four-step audit, step 4).
    // Two rows written by the SAME scrape differ by milliseconds; `updated_at`
    // genuinely cannot rank them, and inventing a winner there would be noise.
    // Below the threshold the pre-#60 rule stands unchanged.
    const start_time = "2026-04-29T02:30:00.000Z";
    expect(
      await statusesAfterDedup(
        makeEvent({
          id: "first",
          title: "Botanical Postcard Design & Painting with Watercolour Illustration",
          source: "eventbrite",
          start_time,
          updated_at: "2026-09-04T03:00:00.000Z",
        }),
        makeEvent({
          id: "second",
          title: "Botanical Postcard Design & Painting w. Watercolour Illustration",
          source: "eventbrite",
          start_time,
          updated_at: "2026-09-04T03:00:02.000Z",
        }),
      ),
    ).toEqual({ first: "active", second: "duplicate" });
  });

  it.each([
    ["both", null, null],
    ["the first", null, FRESH],
    ["the second", FRESH, null],
  ])("treats a missing updated_at of %s as no signal and keeps first", async (_which, a, b) => {
    // Defensive: a null from the DB must not make the other row win by default.
    expect(
      await statusesAfterDedup(
        tampines({ id: "first", updated_at: a }),
        plaza({ id: "second", updated_at: b }),
      ),
    ).toEqual({ first: "active", second: "duplicate" });
  });

  it("keeps the pair as the last run left it when timestamps are within a day", async () => {
    // CHANGES THE KEEP-FIRST FALLBACK ON PURPOSE (four-step audit, step 4).
    // Keep-first would hide "second" and show "first" again. But "first"
    // looks fresh only because hiding it fired `events_updated_at`.
    const rows = [
      tampines({ id: "first", status: "duplicate", updated_at: "2026-09-04T19:10:00.000Z" }),
      plaza({ id: "second", updated_at: "2026-09-05T19:00:00.000Z" }),
    ];
    db.reset({ events: rows });

    await dedup();

    expect(table()).toEqual(rows);
  });

  it("keeps the abandoned row hidden on every later daily run", async () => {
    // dedup's own status write fires `events_updated_at`, so the row it
    // just hid looks re-listed for the next day. Nine days of the daily
    // job: the scrape re-lists only the live slug at 03:00 SGT, dedup runs
    // ten minutes later.
    db.reset({ events: [tampines({ id: "dead", updated_at: STALE }), plaza({ id: "live" })] });

    const deadShown: number[] = [];
    for (let day = 5; day <= 13; day++) {
      const scrape = Date.UTC(2026, 8, day, 19, 0);
      db.rows("events")[1].updated_at = new Date(scrape).toISOString();
      trigger.now = new Date(scrape + 10 * 60_000).toISOString();
      await dedup();
      if (statuses().dead === "active") deadShown.push(day);
    }

    expect(deadShown).toEqual([]);
  });
});

describe("a row of one source that is hidden hides no other (#768)", () => {
  it("leaves the freshest of a series whose neighbours were written less than a day apart", async () => {
    // Each scrape started five minutes earlier than the one of the day before. Two
    // neighbours tie and the first is kept, but the last one outdates the first.
    const session = (id: string, place: string, updated_at: string) =>
      makeEvent({ id, source: "onepa", title: `Weekend Pottery Workshop @ ${place}`, updated_at });
    expect(
      await statusesAfterDedup(
        session("a", "Tampines", "2026-09-03T20:00:00.000Z"),
        session("b", "Tampines Plaza", "2026-09-04T19:55:00.000Z"),
        session("c", "Tampines Plaza 2", "2026-09-05T19:50:00.000Z"),
      ),
    ).toEqual({ a: "duplicate", b: "duplicate", c: "active" });
  });

  // Three parties of 2026-09-25 at three places. One title names none, so it is like both others.
  const party = (id: string, title: string, status = "active") =>
    makeEvent({ id, source: "onepa", title, status });

  it("shows an event that is like a hidden one, but not like the one that is shown", async () => {
    expect(
      await statusesAfterDedup(
        party("a", "KYRN Mid-Autumn Festival 2026"),
        party("b", "Mid-Autumn Festival"),
        party("c", "Pasir Ris Elias CC Mid-Autumn Festival 2026"),
      ),
    ).toEqual({ a: "active", b: "duplicate", c: "active" });
  });

  it("shows such an event again that an earlier run hid", async () => {
    expect(
      await statusesAfterDedup(
        party("a", "KYRN Mid-Autumn Festival 2026"),
        party("b", "Pasir Ris Elias CC Mid-Autumn Festival 2026", "duplicate"),
        party("c", "Mid-Autumn Festival"),
      ),
    ).toEqual({ a: "active", b: "active", c: "duplicate" });
  });
});

/**
 * A run of the source that lists `listed`, and then dedup. It stores each event ten
 * seconds after the one before, as a run does that sends several requests.
 */
async function run(started_at: string, listed: EventRow[], outcome: object = {}) {
  const after = (seconds: number) =>
    new Date(Date.parse(started_at) + seconds * 1000).toISOString();
  for (const [i, row] of listed.entries()) {
    const updated_at = after(10 + 10 * i);
    const stored = db.rows("events").find(({ id }) => id === row.id);
    if (stored) stored.updated_at = updated_at;
    else db.rows("events").push({ ...row, created_at: updated_at, updated_at });
  }
  db.rows("scraper_runs").push({
    id: started_at,
    source: listed[0]?.source ?? "nlb",
    started_at,
    finished_at: after(60),
    events_found: listed.length,
    status: "success",
    ...outcome,
  });
  trigger.now = after(300);
  await dedup();
  return statuses();
}
/** Dedup once more on the same day, twenty minutes later. */
async function dedupAgain() {
  trigger.now = new Date(Date.parse(trigger.now) + 20 * 60_000).toISOString();
  await dedup();
  return statuses();
}

describe("the ticket that the card of a conference shows (#866)", () => {
  /** The pages of three conferences in the catalogue of 2026-12-25, with the text each pair shares. */
  const ticket = (id: string, title: string, description: string, price: object) =>
    makeEvent({
      id,
      source: "eventbrite",
      title,
      description,
      start_time: "2027-03-23T00:00:00+00:00",
      end_time: "2027-03-24T10:00:00+00:00",
      is_free: false,
      currency: "SGD",
      ...price,
    });
  const trials = "Asia’s Foremost Clinical Trials Conference Uniting Clinical Trials Leaders";
  const vendor = ticket(
    "vendor",
    "Clinical Trials Festival Asia 2027 (#CTFA) | Solution Provider",
    trials,
    { price_min: 4895 },
  );
  const visitor = ticket(
    "visitor",
    "Clinical Trials Festival Asia 2027 (#CTFA) | BioPharma | Outside Asia",
    trials,
    { price_min: 2595 },
  );
  const peptides = "Don't miss out on Oligos & Peptides World Asia 2027!";
  const genes = "Don't miss out on the 11th Annual Cell & Gene Therapy World Asia 2027!";
  const conferences: [string, EventRow, EventRow][] = [
    ["Clinical Trials Festival", vendor, visitor],
    [
      "Oligos & Peptides World",
      ticket("vendor", "Oligos & Peptides World Asia 2027 (#OPWA) | Solution Provider", peptides, {
        price_min: 4895,
      }),
      ticket("visitor", "Oligos & Peptides World Asia 2027 (#OPWA) | Biopharma | Asia", peptides, {
        price_min: 2095,
      }),
    ],
    [
      "Cell & Gene Therapy World",
      ticket("vendor", "Cell & Gene Therapy World Asia 2027 (#CGTWA) | Solution Provider", genes, {
        price_min: 4895,
      }),
      ticket(
        "visitor",
        "Cell & Gene Therapy World Asia 2027 (#CGTWA) | Biopharma | Outside Asia",
        genes,
        { price_min: 2595 },
      ),
    ],
  ];
  const card = { vendor: "duplicate", visitor: "active" };
  const now = (row: EventRow, status: string, change: object = {}) => ({
    ...row,
    status,
    ...change,
  });

  const states = conferences.flatMap(([name, ...tickets]) =>
    [
      { shown: "both", was: ["active", "active"] },
      { shown: "the vendor's", was: ["active", "duplicate"] },
      { shown: "its own", was: ["duplicate", "active"] },
    ].map(({ shown, was }) => ({
      name,
      shown,
      listed: tickets.map((row, i) => now(row, was[i])),
    })),
  );
  it.each(states)("is the visitor's: $name, after a day with $shown", async ({ listed }) => {
    expect(await run("2026-12-25T19:00:00Z", listed)).toEqual(card);
    expect(await dedupAgain()).toEqual(card);
    expect(await run("2026-12-26T19:00:00Z", listed)).toEqual(card);
  });

  it("is the visitor's too when the source listed only the vendor's today", async () => {
    await run("2026-12-24T19:00:00Z", [vendor, visitor]);
    expect(await run("2026-12-25T19:00:00Z", [vendor])).toEqual(card);
  });

  it("is a free one before any other (made up)", async () => {
    const free = now(visitor, "active", { is_free: true, price_min: null });
    expect(await run("2026-12-25T19:00:00Z", [vendor, free])).toEqual(card);
  });

  it("is the cheaper of two whose titles hardly differ, which the older pass folds (made up)", async () => {
    const title = "Biologics Manufacturing Asia 2027 (#BMA) | BioPharma | Asia";
    const listed = [
      now(vendor, "active", { title: `${title} (SG)` }),
      now(visitor, "duplicate", { title }),
    ];
    expect(await run("2026-12-25T19:00:00Z", listed)).toEqual(card);
    expect(await dedupAgain()).toEqual(card);
  });

  // The order without the prices: the one that the site shows, else the first.
  it.each([
    ["a price that is not known", { price_min: null }],
    ["prices in two currencies", { currency: "USD" }],
    ["one price for both", { price_min: 4895 }],
  ])("stays the one that it was with %s", async (_what, change) => {
    for (const status of [
      { vendor: "active", visitor: "duplicate" },
      { vendor: "duplicate", visitor: "active" },
    ]) {
      db.reset();
      const listed = [now(vendor, status.vendor), now(visitor, status.visitor, change)];
      expect(await run("2026-12-25T19:00:00Z", listed)).toEqual(status);
      expect(await dedupAgain()).toEqual(status);
    }
  });

  it("is the vendor's when the visitor's is sold out", async () => {
    const gone = now(visitor, "active", { is_sold_out: true });
    const other = { vendor: "active", visitor: "duplicate" };
    expect(await run("2026-12-25T19:00:00Z", [gone, vendor])).toEqual(other);
    expect(await dedupAgain()).toEqual(other);
  });

  it("asks for prices only when one conference has two tickets", async () => {
    const reads = async (...listed: EventRow[]) => {
      db.reset();
      await run("2026-12-25T19:00:00Z", listed);
      return db.requests.filter(({ op, table }) => op === "select" && table === "events").length;
    };
    const alone = await reads(vendor, now(visitor, "active", { description: "Another text" }));
    expect(await reads(vendor, visitor)).toBe(alone + 1);
  });

  it("fails and changes no row when the prices cannot be read", async () => {
    db.reset({ events: [now(vendor, "active"), now(visitor, "duplicate")] });
    let reads = 0;
    db.fault = ({ op, table }) =>
      op === "select" && table === "events" && ++reads === 3 ? { error: READ_TIMEOUT } : undefined;
    await expect(dedup()).rejects.toThrow("Failed to fetch the prices");
    expect(statuses()).toEqual({ vendor: "active", visitor: "duplicate" });
  });
});

describe("two sessions of one source with one title on one UTC day (#789)", () => {
  const event = (id: string, start_time: string, overrides: Partial<EventRow> = {}) =>
    makeEvent({
      id,
      source: "nlb",
      title: "原来我也很厉害！| Read Chinese",
      start_time,
      ...overrides,
    });
  const noon = event("noon", "2027-01-16T04:00:00+00:00");
  const three = event("three", "2027-01-16T07:00:00+00:00");

  const both = { noon: "active", three: "active" };

  it("shows both on the day they are new, and on the days after", async () => {
    expect(await run("2026-12-18T19:01:13Z", [noon, three])).toEqual(both);
    expect(vi.mocked(console.log)).toHaveBeenCalledWith(
      `[dedup] Kept both on 2027-01-16 (two sessions): "${noon.title}" (nlb/noon and nlb/three)`,
    );
    expect(await dedupAgain()).toEqual(both);
    expect(await run("2026-12-19T19:01:06Z", [noon, three])).toEqual(both);
  });

  it("shows both when another source's run ends between the two writes", async () => {
    // All sources run at once: this one ends 15 seconds in, the events are stored at 10 and 20.
    const started_at = "2026-12-18T19:01:13Z";
    const finished_at = "2026-12-18T19:01:28Z";
    db.rows("scraper_runs").push({ id: "other", source: "mandai", started_at, finished_at });
    expect(await run(started_at, [noon, three])).toEqual(both);
  });

  it("shows the one again that an earlier run hid", async () => {
    const created_at = "2026-12-18T19:01:26Z";
    const updated_at = "2026-12-18T19:06:23Z";
    db.reset({
      events: [
        { ...noon, created_at, updated_at },
        { ...three, created_at, updated_at, status: "duplicate" },
      ],
    });
    expect(await run("2026-12-19T19:01:06Z", [noon, three])).toEqual(both);
    expect(await dedupAgain()).toEqual(both);
  });

  it("shows both when a listing leaves one out of a daily run", async () => {
    // A meetup pair of 2026-12-25: the run of 10am on the 23rd found only the later one.
    await run("2026-12-22T19:01:06Z", [noon, three]);
    expect(await run("2026-12-23T02:03:33Z", [three])).toEqual(both);
    expect(await run("2026-12-23T19:01:10Z", [three])).toEqual(both);
    expect(await run("2026-12-24T19:01:10Z", [noon, three])).toEqual(both);
  });

  it("shows both when a run fails after it stored one, and when a run finds nothing", async () => {
    await run("2026-12-18T19:01:13Z", [noon, three]);
    expect(await run("2026-12-19T19:01:06Z", [three], { status: "failed" })).toEqual(both);
    expect(await run("2026-12-20T19:01:10Z", [], { status: "failed" })).toEqual(both);
    expect(await run("2026-12-21T19:01:10Z", [])).toEqual(both);
  });

  // A source that changes its ids (#60) stores the event a second time, here with another
  // start. The old row was never listed together with the new one.
  it.each([
    ["starts first", noon, three],
    ["starts last", three, noon],
  ])("hides the row of an old id on every run, when it %s", async (_, old, current) => {
    const hidden = { [old.id]: "duplicate", [current.id]: "active" };
    await run("2026-12-18T19:01:13Z", [old]);
    // The first is seconds short of a day after the last one that listed the old row.
    // The second comes 43 minutes later, soon after dedup wrote to that row.
    for (const started of [
      "2026-12-19T19:01:06Z",
      "2026-12-19T19:43:56Z",
      "2026-12-20T19:01:10Z",
      "2026-12-21T19:01:10Z",
      "2026-12-22T19:01:06Z",
    ]) {
      expect(await run(started, [current]), started).toEqual(hidden);
      expect(await dedupAgain(), `again after ${started}`).toEqual(hidden);
    }
  });

  it("hides the one that the source has dropped, for good", async () => {
    await run("2026-12-18T19:01:13Z", [noon, three]);
    const hidden = { noon: "duplicate", three: "active" };
    for (const day of [20, 21, 22, 23]) {
      expect(await run(`2026-12-${day}T19:01:10Z`, [three])).toEqual(hidden);
      expect(await dedupAgain()).toEqual(hidden);
    }
  });

  it.each([
    ["with one start", three.title, three.title, three.start_time],
    [
      "whose titles have two names of one place",
      "Pottery Workshop @ Bedok",
      "Pottery Workshop @ Bedok Reservoir",
      noon.start_time,
    ],
  ])("still shows one of two %s", async (_, title, otherTitle, start_time) => {
    expect(
      await run("2026-12-18T19:01:13Z", [
        event("a", start_time, { title: title }),
        event("b", three.start_time, { title: otherTitle }),
      ]),
    ).toEqual({ a: "active", b: "duplicate" });
  });

  it("writes nothing when it cannot read the runs", async () => {
    await run("2026-12-18T19:01:13Z", [noon]);
    db.rows("events").push({ ...noon, id: "again" });
    db.fault = ({ table: name }) => (name === "scraper_runs" ? { error: READ_TIMEOUT } : undefined);
    await expect(dedup()).rejects.toThrow(READ_TIMEOUT.message);
    expect(statuses()).toEqual({ noon: "active", again: "active" });
  });
});

describe("status writes (#78)", () => {
  // sistic outranks eventbrite, so the eventbrite row is the one hidden.
  const keeper = (overrides: Partial<EventRow> = {}) =>
    makeEvent({ id: "keeper", title: "Jazz Night at Esplanade", source: "sistic", ...overrides });
  const hidden = (overrides: Partial<EventRow> = {}) =>
    makeEvent({
      id: "hidden",
      title: "Jazz Night at Esplanade",
      source: "eventbrite",
      status: "duplicate",
      ...overrides,
    });
  // The previously hidden row outranks the visible one (luma > eventbrite).
  const changedKeeper = (overrides: Partial<EventRow> = {}) => [
    makeEvent({ id: "eb", title: "AI Builders Meetup", source: "eventbrite", ...overrides }),
    makeEvent({
      id: "lu",
      title: "AI Builders Meetup",
      source: "luma",
      status: "duplicate",
      ...overrides,
    }),
  ];

  it("rejects and leaves every row as it was when a page read fails", async () => {
    // Page 1 reads fine, page 2 times out: no pass may act on half a table. The
    // daily run records the rejection as dedupFailed.
    const rows = [keeper(), hidden()];
    db.reset({ events: rows });
    db.maxRows = 1;
    db.fault = ({ n }) => (n === 2 ? { error: READ_TIMEOUT } : undefined);

    await expect(dedup()).rejects.toThrow(/statement timeout/);

    expect(table()).toEqual(rows);
  });

  it("rejects when a status write fails, so the daily run records dedupFailed", async () => {
    // A newly found pair: both rows active, so dedup has to write the hide.
    // The failed write used to be logged and the run reported success,
    // leaving the pair on the site twice with a green job (#129).
    db.reset({ events: [keeper(), hidden({ status: "active" })] });
    failWrite(1);

    await expect(dedup()).rejects.toThrow(/statement timeout/);
  });

  it("stops before reviving when a hide fails, so the pair still shows once", async () => {
    // Hide eb, then show lu. Showing lu after eb's hide failed would put the
    // pair on the site twice.
    db.reset({ events: changedKeeper() });
    failWrite(1);

    await expect(dedup()).rejects.toThrow(/statement timeout/);

    expect(statuses()).toEqual({ eb: "active", lu: "duplicate" });
  });

  /** `n` events that sistic and `other` both list, all of them shown twice. */
  const shownTwice = (n: number, other: string) =>
    Array.from({ length: n }, (_, i) => [
      makeEvent({ id: `s-${i}`, title: `Event ${i}`, source: "sistic" }),
      makeEvent({ id: `e-${i}`, title: `Event ${i}`, source: other }),
    ]).flat();

  it("still writes the later hide batches when a middle one fails, and skips the revives", async () => {
    // 250 newly found pairs plus a keeper change (eb hidden, lu revived),
    // dated a day later so eb is the last hide: 251 hides in batches of
    // 100, 100, 51. One timeout on batch 2 must not leave batch 3's pairs
    // on the site twice until tomorrow.
    db.reset({
      events: [
        ...shownTwice(250, "eventbrite"),
        ...changedKeeper({ start_time: "2026-04-21T10:00:00.000Z" }),
      ],
    });
    failWrite(2);

    await expect(dedup()).rejects.toThrow(/statement timeout/);

    expect(batchSizes()).toEqual([100, 51]);
    expect(statuses()).toMatchObject({ eb: "duplicate", lu: "duplicate" });
  });

  it("asks for at most 100 ids per request, which keeps the URL short", async () => {
    db.reset({ events: shownTwice(150, "activesg") });

    await dedup();

    expect(batchSizes()).toEqual([100, 50]);
    expect(Object.values(statuses()).filter((s) => s === "duplicate")).toHaveLength(150);
  });

  it("writes nothing when the table is already deduplicated", async () => {
    // Every status write fires the `events_updated_at` trigger, and
    // same-source keeper selection reads `updated_at`. An unchanged pair
    // must not be rewritten.
    const rows = [keeper(), hidden()];
    db.reset({ events: rows });

    await dedup();

    expect(table()).toEqual(rows);
  });

  it.each([
    ["when the table is empty", undefined],
    ["when the answer has no rows at all", { error: null as never, status: 200 }],
  ])("ends quietly %s", async (_when, answer) => {
    db.fault = () => answer;

    await expect(dedup()).resolves.toBeUndefined();

    expect(db.requests.map((r) => r.op)).toEqual(["select"]);
  });

  it("shows a hidden duplicate again once its keeper is no longer active (F7)", async () => {
    // The mark used to be sticky forever: once the keeper delisted, the
    // still-valid duplicate stayed hidden from the site permanently.
    expect(await statusesAfterDedup(keeper({ status: "cancelled" }), hidden())).toEqual({
      keeper: "cancelled",
      hidden: "active",
    });
  });

  it("hides a new duplicate and shows the old one when the keeper changes", async () => {
    expect(await statusesAfterDedup(...changedKeeper())).toEqual({ eb: "duplicate", lu: "active" });
  });

  it("leaves a row cancelled between the read and the write cancelled", async () => {
    // A cleanup or repair can cancel rows while dedup decides. A revive
    // would put a cancelled event back on the site; a hide would hand it
    // to the next run, which revives duplicates.
    db.reset({ events: changedKeeper() });
    db.fault = ({ op }) => {
      if (op === "update") for (const row of db.rows("events")) row.status = "cancelled";
      return undefined;
    };

    await dedup();

    expect(statuses()).toEqual({ eb: "cancelled", lu: "cancelled" });
  });
});

// The rows are those of the 2026-12 catalogue that a listing elsewhere hid.
describe("events that share a title and not a place (#728)", () => {
  it("shows a venue's own event next to one with its title at another place", async () => {
    expect(
      await statusesAfterDedup(
        makeEvent({
          id: "esplanade",
          source: "esplanade",
          title: "Countdown to 2027",
          status: "duplicate",
          start_time: "2026-12-31T09:30:00+00:00",
        }),
        makeEvent({
          id: "changi",
          source: "eventbrite",
          title: "Countdown to 2027 at Canopy Changi Village!",
          start_time: "2026-12-31T13:00:00+00:00",
        }),
      ),
    ).toEqual({ esplanade: "active", changi: "active" });
  });

  it("shows the neighbourhood parties of a festival that has a page of its own", async () => {
    const party = (id: string, title: string, start_time: string) =>
      makeEvent({ id, title, start_time, source: "onepa", status: "duplicate" });
    expect(
      await statusesAfterDedup(
        makeEvent({
          id: "festival",
          source: "visitsg",
          title: "Mid Autumn Festival",
          start_time: "2026-09-25T00:00:00+00:00",
        }),
        party("z5", "Z5 Mid Autumn Festival 2026", "2026-09-25T10:30:00+00:00"),
        party("plain", "Mid-Autumn Festival", "2026-09-25T11:00:00+00:00"),
      ),
    ).toEqual({ festival: "active", z5: "active", plain: "active" });
  });

  it("hides a listing that names the venue its other source is", async () => {
    expect(
      await statusesAfterDedup(
        makeEvent({
          id: "gallery",
          source: "natgallery",
          title: "When Art Meets Nature",
          start_time: "2026-10-01T02:00:00+00:00",
        }),
        makeEvent({
          id: "visitsg",
          source: "visitsg",
          title: "When Art Meets Nature at National Gallery",
          start_time: "2026-10-01T00:00:00+00:00",
        }),
      ),
    ).toEqual({ gallery: "active", visitsg: "duplicate" });
  });

  it("logs a pair that it keeps apart, with the reason", async () => {
    await statusesAfterDedup(
      makeEvent({ id: "a", source: "sentosa", title: "BTS THE CITY ARIRANG @ AltitudeX" }),
      makeEvent({ id: "b", source: "mandai", title: "BTS THE CITY ARIRANG at the Mandai Reserve" }),
    );
    expect(vi.mocked(console.log).mock.calls.map(([line]) => String(line))).toContainEqual(
      expect.stringMatching(/different places.*AltitudeX.*\(sentosa\).*Mandai Reserve.*\(mandai\)/),
    );
  });
});

describe("events with a title in Chinese (#781)", () => {
  it("shows two events of one source that share only an English label", async () => {
    // 2026-12-27, 15:00: one in Chinatown Library, the other in Geylang East Library.
    const reading = (id: string, title: string) => makeEvent({ id, source: "nlb", title });
    expect(
      await statusesAfterDedup(
        reading("a", "随笔南洋读书会导读《老子论：从无到有》| Read Chinese"),
        reading("b", "亲子故事会 | Read Chinese"),
      ),
    ).toEqual({ a: "active", b: "active" });
  });

  it("hides the second of two titles that differ only in how their letters are encoded", async () => {
    const title = "Anime Music Live ガンダム";
    expect(
      await statusesAfterDedup(
        makeEvent({ id: "a", source: "sistic", title }),
        makeEvent({ id: "b", source: "visitsg", title: title.normalize("NFD") }),
      ),
    ).toEqual({ a: "active", b: "duplicate" });
  });
});

describe("dedup compares two sources' rows by SGT day, one source's by UTC day (#183)", () => {
  it.each([
    ["joins a date-only row with the evening show of its day", "2026-08-20", "duplicate"],
    ["does not join it with the evening show of the day before", "2026-08-19", "active"],
  ])("%s", async (_, day, dateOnly) => {
    const title = "SING Live 2026";
    expect(
      await statusesAfterDedup(
        makeEvent({
          id: "date-only",
          source: "sportshub",
          title,
          start_time: "2026-08-19T16:00:00+00:00",
        }),
        makeEvent({ id: "show", source: "sistic", title, start_time: `${day}T12:00:00+00:00` }),
      ),
    ).toEqual({ "date-only": dateOnly, show: "active" });
  });

  // One source's rows with one title are its sessions: the UTC day joins some of them,
  // and an SGT day would hide more (a 5am and a 9am screening are two matches).
  it("leaves the rows of one source in the days they had", async () => {
    const screening = (id: string, title: string, start_time: string) =>
      makeEvent({ id, title, start_time, source: "onepa" });
    expect(
      await statusesAfterDedup(
        screening("5am", "World Cup Screening 2026 @ Leng Kee CC - 5AM", "2026-07-11T20:00:00Z"),
        screening("9am", "World Cup Screening 2026 @ Leng Kee CC - 9AM", "2026-07-12T00:00:00Z"),
      ),
    ).toEqual({ "5am": "active", "9am": "active" });
  });

  it("does not hide another source's listing behind a session that is hidden itself", async () => {
    const workshop = (id: string, source: string, place: string, start_time: string) =>
      makeEvent({ id, source, title: `Weekend Pottery Workshop @ ${place}`, start_time });
    expect(
      await statusesAfterDedup(
        workshop("tampines", "eventbrite", "Tampines Plaza", "2026-08-20T02:00:00+00:00"),
        workshop("plaza", "eventbrite", "Plaza", "2026-08-20T06:00:00+00:00"),
        workshop("meetup", "meetup", "Plaza Singapura", "2026-08-20T06:00:00+00:00"),
      ),
    ).toEqual({ tampines: "active", plaza: "duplicate", meetup: "active" });
  });
});

// The digest is sent before dedup runs, so only the log says why a row is hidden.
describe("the log", () => {
  it("has a line with the reason for each decision, and a second run writes nothing", async () => {
    const gbtb = "gardensbythebay.com.sg/tulipmania.html";
    const listings: Partial<EventRow>[] = [
      { id: "a1", source: "eventbrite", title: "Jazz Night in Town" },
      { id: "a2", source: "sistic", title: "Jazz Night in Town" },
      { id: "b1", source: "mandai", title: "BTS THE CITY ARIRANG at the Mandai Reserve" },
      { id: "b2", source: "sentosa", title: "BTS THE CITY ARIRANG @ AltitudeX" },
      { id: "c1", title: "Pottery Workshop @ Bedok", updated_at: "2026-06-15T00:00:00.000Z" },
      { id: "c2", title: "Pottery Workshop @ Bedok Reservoir" },
      { id: "d1", title: "Voice and Keyboard @ Tampines", status: "duplicate" },
      { id: "d2", title: "Voice and Keyboard @ Tampines Plaza" },
      { id: "e1", title: "Botanical Postcard Painting with Watercolour" },
      { id: "e2", title: "Botanical Postcard Painting w. Watercolour" },
      { id: "f1", source: "gbtb", title: "Tulipmania 2026", source_url: `https://www.${gbtb}` },
      { id: "f2", source: "visitsg", title: "Tulips", source_url: `https://${gbtb}?utm_id=1` },
    ];
    // 04:00 SGT, when the UTC day is still the day before.
    const start_time = "2026-04-19T20:00:00.000Z";
    db.reset({
      events: listings.map((row) => makeEvent({ source: "onepa", start_time, ...row })),
    });
    trigger.now = "2026-09-04T00:10:00.000Z"; // ten minutes after the scrape wrote the rows

    await dedup();

    expect(vi.mocked(console.log).mock.calls.map(([line]) => line)).toEqual([
      "[dedup] Starting cross-source deduplication...",
      "[dedup] Fetched 12 active and duplicate events",
      `[dedup] Duplicate (same canonical url https://${gbtb}): "Tulipmania 2026" (gbtb) ≈ "Tulips" (visitsg) — marking visitsg/f2`,
      '[dedup] Same-source series on 2026-04-19: "Pottery Workshop @ Bedok" ≈ "Pottery Workshop @ Bedok Reservoir" — keeping freshest (onepa/c2)',
      '[dedup] Same-source series on 2026-04-19: "Voice and Keyboard @ Tampines" ≈ "Voice and Keyboard @ Tampines Plaza" — keeping current (onepa/d2)',
      '[dedup] Same-source republish on 2026-04-19: "Botanical Postcard Painting with Watercolour" ≈ "Botanical Postcard Painting w. Watercolour" — keeping first (onepa/e1)',
      '[dedup] Duplicate on 2026-04-20 (title match): "Jazz Night in Town" (eventbrite) ≈ "Jazz Night in Town" (sistic) — marking eventbrite/a1',
      '[dedup] Kept both on 2026-04-20 (different places): "BTS THE CITY ARIRANG at the Mandai Reserve" (mandai) and "BTS THE CITY ARIRANG @ AltitudeX" (sentosa)',
      "[dedup] Done — 5 duplicates (4 newly marked, 0 revived)",
    ]);
    expect(batchSizes()).toEqual([4]);

    await dedup();
    expect(batchSizes()).toEqual([4]);
  });
});
