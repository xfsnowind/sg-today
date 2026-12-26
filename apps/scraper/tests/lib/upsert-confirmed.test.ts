/**
 * #401: the time of an event that the operator confirmed on /admin/review stays
 * as confirmed, whatever a later scrape reads and whatever verdict it gives
 * (owner, 2026-12-24). What the scrape read instead is in the digest, because a
 * real change of date upstream no longer reaches the site by itself.
 *
 * Runs the end of a source's run (`defineSource`), the upsert, the date backstop
 * and the session writes over the shared PostgREST fake. DeepSeek is stubbed at
 * `fetch`; nothing leaves the process.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OccurrenceInsert, ScraperEvent } from "@sg-today/types";

const db = await vi.hoisted(async () => {
  const { addReplaceOccurrences, fakeSupabase } = await import("../helpers/supabase-fake.js");
  const fake = fakeSupabase({
    schema: {
      events: { unique: [["source", "source_id"]], defaults: (n) => ({ id: `row-${n}` }) },
      deepseek_date_cache: { unique: [["source", "raw_text_hash"]] },
    },
  });
  addReplaceOccurrences(fake);
  return fake;
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { drainAutoFix, resetAutoFixBuffer } from "../../src/lib/autofix/autofix-buffer.js";
import { applyDateAutoFix } from "../../src/lib/autofix/date-backstop.js";
import { _resetDeepSeekThrottle } from "../../src/lib/deepseek/deepseek.js";
import {
  computeSignalHistory,
  structureWarningSignal,
} from "../../src/lib/health/health-history.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { defineSource } from "../../src/lib/run/source-run.js";
import { clearScrapeSessionDedup } from "../../src/lib/run/scrape-session-dedup.js";
import { loadUnendedRowIds } from "../../src/lib/store/ended-rows.js";
import { renderDigest, renderHealthDigest } from "./render-digest.js";

/** What the operator confirmed: 26 December, 19:30 to 22:00. */
const CONFIRMED = {
  start_time: "2026-12-26T11:30:00+00:00",
  end_time: "2026-12-26T14:00:00+00:00",
  review_status: "confirmed",
};
const TEXT = "26 Dec 2026";
/** The same day read with a clock of its own, 14:00: the operator corrected how we read the text. */
const AFTERNOON = { start_time: "2026-12-26T06:00:00.000Z" };

function scraped(over: Partial<ScraperEvent> = {}): ScraperEvent {
  return {
    source: "sistic",
    source_id: "show-1",
    title: "Jazz Night",
    start_time: "2026-12-25T16:00:00.000Z", // 26 December without a clock
    end_time: null,
    raw_date_text: TEXT,
    is_free: false,
    ...over,
  };
}

/** Seed the confirmed row and its sessions. */
function store(over: Record<string, unknown> = {}, sessions: OccurrenceInsert[] = []): void {
  db.reset({
    events: [
      {
        id: "row-1",
        currency: "SGD",
        is_recurring: false,
        recurrence_pattern: null,
        schedule_pattern: null,
        ...scraped(),
        ...CONFIRMED,
        ...over,
      },
    ],
    event_occurrences: sessions.map((s) => ({ event_id: "row-1", ...s })),
  });
}

const scrape = (...events: ScraperEvent[]) =>
  defineSource({ source: "sistic", listing: "partial", collect: async () => ({ events }) })();

const row = () => db.rows("events")[0];
const sessions = () => db.rows("event_occurrences").map((o) => `${o.date} ${o.start_time}`);

let asked: number;
/** What the stub does while DeepSeek is asked. */
let whileAsked: () => void;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T00:00:00.000Z"));
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key-not-real");
  vi.stubEnv("DEEPSEEK_MIN_INTERVAL_MS", "0");
  vi.stubEnv("SKIP_DEEPSEEK", "");
  asked = 0;
  whileAsked = () => {};
  // DeepSeek is sure that the text names no single date, so its answer is stored.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      asked++;
      whileAsked();
      const extracted = { start_date: null, start_time: null, end_date: null, end_time: null };
      const content = JSON.stringify({ extracted, confidence: 95 });
      return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
    }),
  );
  for (const level of ["log", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
  _resetDeepSeekThrottle();
  clearScrapeSessionDedup();
  resetAutoFixBuffer();
  resetStructureWarnings();
  store();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** The lines of the digest's "Watch" part. No digest is sent when there is nothing to say. */
async function watchLines(): Promise<string[]> {
  const structureWarnings = drainStructureWarnings();
  if (structureWarnings.length === 0) return [];
  const { text, subject } = await renderHealthDigest({ structureWarnings });
  expect(subject).not.toContain("ACTION REQUIRED");
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.startsWith("⚠️ Watch"));
  return start < 0 ? [] : lines.slice(start + 1, lines.indexOf("", start));
}

describe("the time of a confirmed row", () => {
  it.each<[string, Partial<ScraperEvent>]>([
    ["no verdict", {}],
    ["a null verdict", { review_status: null }],
    ["auto_resolved", { review_status: "auto_resolved" }],
    ["needs_review", { review_status: "needs_review" }],
    ["an end of its own", { end_time: "2026-12-26T15:59:00.000Z" }],
    ["another date text", { raw_date_text: "2 Jan 2027", start_time: "2027-01-01T16:00:00.000Z" }],
  ])("stays when the scrape comes with %s", async (_, over) => {
    await scrape(scraped(over));

    expect(row()).toMatchObject(CONFIRMED);
  });

  it("stays when DeepSeek's stored negative answer flags the row again every day", async () => {
    for (const day of ["2026-12-20", "2026-12-21"]) {
      vi.setSystemTime(new Date(`${day}T00:00:00.000Z`));
      clearScrapeSessionDedup();
      const event = scraped();
      await applyDateAutoFix(event, "sistic");
      expect(event.review_status).toBe("needs_review");
      await scrape(event);

      expect(row()).toMatchObject(CONFIRMED);
    }
    expect(asked).toBe(1);
  });

  it("leaves everything else to the scrape", async () => {
    const fresh = {
      title: "Jazz Night (new venue)",
      image_url: "https://cdn.example.com/new.jpg",
      price_min: 40,
      price_max: 60,
      is_sold_out: true,
      is_sold_out_known: true,
      status: "cancelled",
    };

    await scrape(scraped({ ...fresh, review_status: "needs_review" }));

    expect(row()).toMatchObject({ ...fresh, ...CONFIRMED });
  });

  it("moves again when the stored row is only flagged or auto-resolved", async () => {
    for (const review_status of ["needs_review", "auto_resolved", null]) {
      store({ review_status });
      await scrape(scraped());
      expect(row().start_time).toBe("2026-12-25T16:00:00.000Z");
    }
  });
});

// sistic does not write a listing entry without a readable date over a row the site
// still lists. A confirmed row keeps its time in any case, so it is not one of those.
it("a confirmed row is not among the rows that must not get a placeholder day", async () => {
  db.rows("events").push(
    { ...row(), id: "row-2", source_id: "flagged", review_status: "needs_review" },
    { ...row(), id: "row-3", source_id: "plain", review_status: null },
  );
  const ids = ["show-1", "flagged", "plain"];

  expect([...(await loadUnendedRowIds("sistic", ids))]).toEqual(ids);
  expect([...(await loadUnendedRowIds("sistic", ids, [], { exceptConfirmed: true }))]).toEqual([
    "flagged",
    "plain",
  ]);
});

describe("the sessions of a confirmed row", () => {
  const evening = { date: "2026-12-26", start_time: "19:30" };
  const weekly = (...dates: string[]): Partial<ScraperEvent> => ({
    is_recurring: true,
    recurrence_pattern: TEXT,
    _pendingOccurrences: dates.map((date) => ({ date, start_time: "19:30" })),
  });

  it("are not written from a reading with another time", async () => {
    await scrape(
      scraped({
        ...weekly("2026-12-25", "2027-01-01"),
        start_time: "2026-12-25T11:30:00.000Z",
        schedule_pattern: { repeatFrequency: "P1W", scheduleTimezone: "Asia/Singapore" },
      }),
    );

    expect(sessions()).toEqual([]);
    // Marked as recurring without a session, the site would list it on no day.
    expect(row()).toMatchObject({
      is_recurring: false,
      recurrence_pattern: null,
      schedule_pattern: null,
    });
  });

  it("stay as they are under a reading with another time", async () => {
    store({ is_recurring: true, recurrence_pattern: "Saturday" }, [evening]);

    await scrape(scraped());

    expect(row()).toMatchObject({ is_recurring: true, recurrence_pattern: "Saturday" });
    expect(sessions()).toEqual(["2026-12-26 19:30"]);
  });

  it("follow a reading that agrees with the confirmed time", async () => {
    store({ end_time: "2027-01-02T14:00:00+00:00", is_recurring: true }, [evening]);

    await scrape(
      scraped({
        ...weekly("2026-12-26", "2027-01-02"),
        start_time: "2026-12-26T11:30:00.000Z",
        end_time: "2027-01-02T14:00:00.000Z",
      }),
    );

    expect(sessions()).toEqual(["2026-12-26 19:30", "2027-01-02 19:30"]);
    expect(await watchLines()).toEqual([]);
  });

  it("are not written past the confirmed end by a reading that names no end", async () => {
    await scrape(
      scraped({ ...weekly("2026-12-26", "2027-01-02"), start_time: "2026-12-26T11:30:00.000Z" }),
    );

    expect(sessions()).toEqual([]);
    expect(row().is_recurring).toBe(false);
    expect((await watchLines())[0]).toContain("reads 2026-12-26 19:30 to 2027-01-02");
  });

  // "26 Dec & 2 Jan" says nothing about the clock, so the shows it adds are at the confirmed one.
  it("follow a reading of the confirmed day that names no clock", async () => {
    store({ end_time: null });

    await scrape(
      scraped({
        is_recurring: true,
        raw_date_text: "26 Dec 2026 & 2 Jan 2027",
        _pendingOccurrences: [{ date: "2026-12-26" }, { date: "2027-01-02" }],
      }),
    );

    expect(sessions()).toEqual(["2026-12-26 null", "2027-01-02 null"]);
    expect(row()).toMatchObject({ start_time: CONFIRMED.start_time, is_recurring: true });
    expect(await watchLines()).toEqual([]);
  });

  it("are not written from shows at another hour of the confirmed day", async () => {
    await scrape(
      scraped({
        is_recurring: true,
        _pendingOccurrences: [{ date: "2026-12-26", start_time: "14:00" }],
      }),
    );

    expect(sessions()).toEqual([]);
    expect((await watchLines())[0]).toContain("reads 2026-12-26 14:00");
  });

  it("stay when the confirmed time comes without a session", async () => {
    store({ is_recurring: true }, [evening]);

    await scrape(scraped({ is_recurring: true, start_time: "2026-12-26T11:30:00.000Z" }));

    expect(row().is_recurring).toBe(true);
    expect(sessions()).toEqual(["2026-12-26 19:30"]);
  });

  it("are not asked of DeepSeek", async () => {
    await scrape(
      scraped({ is_recurring: true, start_time: "2026-12-26T11:30:00.000Z", raw_date_text: "TBC" }),
    );

    expect(asked).toBe(0);
    // Without a session it is listed by its own, confirmed, time.
    expect(row()).toMatchObject({ ...CONFIRMED, is_recurring: false });
  });
});

describe("what the digest says of a confirmed row", () => {
  const MOVED = { raw_date_text: "Sat, 2 Jan 2027, 8pm", start_time: "2027-01-02T12:00:00.000Z" };

  it("names the event, the confirmed time and the time read now, once its date text changed", async () => {
    await scrape(scraped(MOVED));

    expect(await watchLines()).toEqual([
      '  - sistic: "Jazz Night" (show-1) is confirmed, but its listing now has another date text, so the ' +
        "site may show an old time (confirm it again on /admin/review if so): confirmed " +
        "2026-12-26 19:30 to 2026-12-26 22:00, reads 2027-01-02 20:00 (Sat, 2 Jan 2027, 8pm).",
    ]);
  });

  it("goes on saying so every day, and counts the days", async () => {
    const runs = [];
    for (const day of ["2026-12-20", "2026-12-21", "2026-12-22"]) {
      await scrape(scraped(MOVED));
      const signals = drainStructureWarnings().map(structureWarningSignal);
      expect(signals).toHaveLength(1);
      const createdAt = `${day}T00:00:00.000Z`;
      runs.push({ createdAt, signals });
    }

    const [{ signals }] = runs;
    const history = computeSignalHistory(signals, runs.slice(0, 2), "2026-12-22T00:00:00.000Z");
    expect(history.get(signals[0].key)).toMatchObject({ days: 3, isNew: false });
  });

  it("puts the rows whose date text did not change on one line of their source", async () => {
    store();
    const second = { ...row(), id: "row-2", source_id: "show-2", title: "Blues Night" };
    db.reset({ events: [row(), second] });

    await scrape(
      scraped(AFTERNOON),
      scraped({ ...AFTERNOON, source_id: "show-2", title: "Blues Night" }),
    );

    expect(await watchLines()).toEqual([
      "  - sistic: the site keeps the confirmed time of events that we read otherwise, from the date " +
        "text they were confirmed with or without one: 2 events: " +
        '"Jazz Night" (show-1) 2026-12-26 19:30 to 2026-12-26 22:00, reads 2026-12-26 14:00; ' +
        '"Blues Night" (show-2) 2026-12-26 19:30 to 2026-12-26 22:00, reads 2026-12-26 14:00.',
    ]);
  });

  it("says how many of them it does not name", async () => {
    const ids = Array.from({ length: 30 }, (_, i) => `show-${i}`);
    db.reset({
      events: ids.map((source_id) => ({
        ...scraped({ source_id, title: `Jazz Night ${source_id}` }),
        ...CONFIRMED,
        id: source_id,
      })),
    });

    await scrape(
      ...ids.map((source_id) =>
        scraped({ ...AFTERNOON, source_id, title: `Jazz Night ${source_id}` }),
      ),
    );

    const lines = await watchLines();
    expect(lines).toHaveLength(1);
    const named = lines[0].match(/"Jazz Night show-\d+"/g)!.length;
    expect(named).toBeGreaterThan(1);
    expect(lines[0]).toContain("30 events: ");
    expect(lines[0]).toContain(`; and ${30 - named} more.`);
  });

  it("says that a changed text could not be read, instead of a time nobody stated", async () => {
    await scrape(scraped({ raw_date_text: "Multiple dates", review_status: "needs_review" }));

    expect((await watchLines())[0]).toContain(
      "confirmed 2026-12-26 19:30 to 2026-12-26 22:00, reads no date (Multiple dates).",
    );
  });

  it.each<[string, Partial<ScraperEvent>]>([
    ["the same time", { start_time: "2026-12-26T11:30:00.000Z", end_time: CONFIRMED.end_time }],
    ["the same start and no end", { start_time: "2026-12-26T11:30:00.000Z" }],
    ["the same minute", { start_time: "2026-12-26T11:30:59.000Z" }],
    ["the same day and no clock", {}],
    ["the same day and no clock, as UTC midnight", { start_time: "2026-12-26T00:00:00.000Z" }],
    [
      "the same day as UTC midnight, and opening hours that its parser left out",
      { start_time: "2026-12-26T00:00:00.000Z", raw_date_text: "26 Dec, 10.00am - 5.00pm" },
    ],
    ["the same day as its end too", { end_time: "2026-12-26T00:00:00.000Z" }],
    // What the operator confirmed it for.
    ["no date in the same text", { review_status: "needs_review" }],
  ])("nothing about a reading with %s", async (_, over) => {
    await scrape(scraped(over));

    expect(await watchLines()).toEqual([]);
  });

  // UTC midnight is 08:00 in Singapore: a day of a parser that has no clock, or a real 8am.
  it.each([
    ["the text gives it", "26 Dec, 8am"],
    ["the text gives a span from it", "Sat, 26 Dec 2026\n8.00am - 9.00am"],
    ["the text is the source's own instant", "2026-12-26T00:00:00.000Z"],
    ["the text is the source's own clock", "2026-12-26T08:00:00+08:00"],
  ])("another time when the listing moves to 8am and %s", async (_, raw_date_text) => {
    await scrape(scraped({ raw_date_text, start_time: "2026-12-26T00:00:00.000Z" }));

    expect((await watchLines())[0]).toContain(
      "confirmed 2026-12-26 19:30 to 2026-12-26 22:00, reads 2026-12-26 08:00 (",
    );
    expect(row().raw_date_text).toBe(TEXT);
  });

  it("compares with the last text that gave the confirmed time", async () => {
    // The listing states the time now, in other words.
    const start_time = "2026-12-26T11:30:00.000Z";
    await scrape(scraped({ raw_date_text: "Sat 26 Dec, 7.30pm", start_time }));
    expect(row().raw_date_text).toBe("Sat 26 Dec, 7.30pm");
    expect(await watchLines()).toEqual([]);

    await scrape(scraped({ raw_date_text: TEXT, start_time: "2026-12-27T11:30:00.000Z" }));
    expect((await watchLines())[0]).toContain("now has another date text");
  });

  // The line asks the operator to confirm the new time. Doing that must end it.
  it.each([
    ["with its clock", "2027-01-02T12:00:00.000Z"],
    ["as a day", "2027-01-01T16:00:00.000Z"],
  ])("nothing more once the operator confirmed the time it reads now, %s", async (_, start) => {
    const moved = scraped({ raw_date_text: "2 Jan 2027", start_time: start });
    await scrape(moved);
    expect(await watchLines()).toHaveLength(1);

    // The review form changes the time only: it does not know the new text.
    Object.assign(row(), { start_time: "2027-01-02T12:00:00+00:00", end_time: null });
    await scrape(moved);

    expect(await watchLines()).toEqual([]);
    expect(row().raw_date_text).toBe("2 Jan 2027");
  });

  it("counts the days of each event apart, also when only the digits of their ids differ", async () => {
    const id = (source_id: string) => ({ ...row(), id: source_id, source_id });
    db.reset({ events: [id("101"), id("202")] });

    await scrape(scraped({ ...MOVED, source_id: "101" }), scraped({ ...MOVED, source_id: "202" }));

    const warnings = drainStructureWarnings();
    expect(warnings).toHaveLength(2);
    expect(new Set(warnings.map((w) => structureWarningSignal(w).key)).size).toBe(2);
  });

  describe("when the event is over", () => {
    const now = "2027-01-20T00:00:00.000Z";
    it.each<[string, Partial<ScraperEvent>, number]>([
      ["nothing of a time that is over as well", MOVED, 0],
      ["nothing of a past day without a clock", { start_time: "2027-01-05T00:00:00.000Z" }, 0],
      [
        "nothing of a text it cannot read",
        { raw_date_text: "TBC", review_status: "needs_review" },
        0,
      ],
      ["a time that is still ahead", { start_time: "2027-02-05T12:00:00.000Z" }, 1],
      ["a run that is still on", { end_time: "2027-02-05T12:00:00.000Z" }, 1],
      ["today without a clock", { start_time: "2027-01-19T16:00:00.000Z" }, 1],
    ])("%s", async (_, over, lines) => {
      vi.setSystemTime(new Date(now));
      await scrape(scraped(over));
      expect(await watchLines()).toHaveLength(lines);
      expect(row()).toMatchObject(CONFIRMED);
    });

    // The day of the last session, however soon after the start, is no party until 12 am.
    it("a run with a session tonight", async () => {
      vi.setSystemTime(new Date(now));
      store({ source: "meetup" });
      const session = (date: string) => ({ date, start_time: "19:30", end_time: null });
      const event = scraped({
        source: "meetup",
        start_time: "2027-01-19T11:30:00.000Z",
        _pendingOccurrences: [session("2027-01-19"), session("2027-01-20")],
      });
      const collect = async () => ({ events: [event] });
      await defineSource({ source: "meetup", listing: "partial", collect })();
      expect(await watchLines()).toHaveLength(1);
    });
  });

  // /admin/review lists it as confirmed, so a count of events to review would
  // send the operator to an empty queue.
  it("does not ask for a review of a confirmed row", async () => {
    store({ source_id: "other" });
    db.rows("events").push({ ...row(), id: "row-2", source_id: "open", review_status: null });
    const events = [scraped({ source_id: "other" }), scraped({ source_id: "open" })];
    for (const event of events) await applyDateAutoFix(event, "sistic");
    await scrape(...events);

    const { date } = drainAutoFix();
    expect(date.needsReview).toHaveLength(1);
    const sent = await renderDigest({ digest: { date } });
    expect(sent!.subject).toContain("1 need review");
  });

  it("does not list a time from DeepSeek that a confirmed row did not get", async () => {
    vi.stubGlobal("fetch", async () => {
      const extracted = {
        start_date: "2026-12-27",
        start_time: "20:00",
        end_date: null,
        end_time: null,
      };
      const content = JSON.stringify({ extracted, confidence: 95 });
      return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
    });
    db.rows("events").push({ ...row(), id: "row-2", source_id: "open", review_status: null });
    const events = [scraped(), scraped({ source_id: "open", title: "Blues Night" })];
    for (const event of events) await applyDateAutoFix(event, "sistic");
    await scrape(...events);

    expect(drainAutoFix().date.autoResolved.map((item) => item.title)).toEqual(["Blues Night"]);
    expect(row()).toMatchObject(CONFIRMED);
  });
});

describe("a confirmation that comes while the run is at work", () => {
  const OPERATOR = { ...CONFIRMED, reviewed_at: "2026-12-20T00:00:05.000Z" };
  const confirmNow = () => Object.assign(row(), OPERATOR);
  /** Confirm right before the first request that `at` picks. */
  const confirmBefore = (at: (r: { table: string; op: string; n: number }) => boolean) => {
    let done = false;
    db.fault = (r) => {
      if (!done && at(r)) {
        done = true;
        confirmNow();
      }
      return undefined;
    };
  };
  const RECURRING = { is_recurring: true, raw_date_text: "Selected dates" };

  beforeEach(() =>
    store({
      start_time: "2026-12-25T16:00:00+00:00",
      end_time: null,
      review_status: "needs_review",
      reviewed_at: null,
    }),
  );

  // The occurrence backstop can wait minutes for DeepSeek.
  it("is kept when it comes during the wait for DeepSeek", async () => {
    whileAsked = confirmNow;

    await scrape(scraped(RECURRING));

    expect(asked).toBe(1);
    expect(row()).toMatchObject(OPERATOR);
  });

  // A batch upsert takes no condition, so the last second cannot be closed. The time the
  // operator typed is gone then, and a confirmed mark would keep ours in its place for good.
  it.each<[string, Partial<ScraperEvent>]>([
    ["a row that names no verdict", {}],
    ["a row with a null verdict", { review_status: null }],
  ])("puts %s back for review when it comes between the read and the write", async (_, over) => {
    confirmBefore((r) => r.table === "events" && r.op === "upsert");

    await scrape(scraped(over));

    expect(row()).toMatchObject({
      start_time: "2026-12-25T16:00:00.000Z",
      review_status: "needs_review",
    });
    expect(await watchLines()).toEqual([
      '  - sistic: "Jazz Night" (show-1) was confirmed while this run wrote it, and the run ' +
        "overwrote its time, so it is back under needs_review (confirm it again on /admin/review).",
    ]);
  });

  it("leaves a row alone that the operator confirms once more before it is put back", async () => {
    confirmBefore((r) => r.table === "events" && r.op === "upsert");
    const first = db.fault!;
    db.fault = (r) => {
      if (r.op === "update") Object.assign(row(), { ...OPERATOR, reviewed_at: "later" });
      return first(r);
    };

    await scrape(scraped());

    expect(row()).toMatchObject({ ...CONFIRMED, reviewed_at: "later" });
  });

  it("says that the row still has the wrong time when it cannot be put back", async () => {
    confirmBefore((r) => r.table === "events" && r.op === "upsert");
    const first = db.fault!;
    db.fault = (r) => (r.op === "update" ? { error: { message: "statement timeout" } } : first(r));

    await scrape(scraped());

    const [warning] = drainStructureWarnings();
    expect(warning).toMatchObject({ kind: "database", sample: "statement timeout" });
    expect(warning.detail).toContain('"Jazz Night" (show-1)');
  });

  it("keeps our sessions off it when it comes between the event and its sessions", async () => {
    confirmBefore(
      (r) =>
        r.table === "events" && r.op === "select" && db.rows("events")[0].is_recurring === true,
    );

    await scrape(
      scraped({
        is_recurring: true,
        _pendingOccurrences: [{ date: "2026-12-30", start_time: "14:00" }],
      }),
    );

    expect(row()).toMatchObject(OPERATOR);
    expect(sessions()).toEqual([]);
  });

  it("keeps its recurring mark when it comes before that mark is taken off", async () => {
    confirmBefore((r) => r.op === "update");

    await scrape(scraped(RECURRING));

    expect(row()).toMatchObject({ review_status: "confirmed", is_recurring: true });
  });
});
