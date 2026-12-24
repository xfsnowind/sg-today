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
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  const fake = fakeSupabase({
    schema: {
      events: { unique: [["source", "source_id"]], defaults: (n) => ({ id: `row-${n}` }) },
      deepseek_date_cache: { unique: [["source", "raw_text_hash"]] },
    },
  });
  // The replace_event_occurrences migration: delete the event's rows, insert the new ones.
  Object.assign(fake.client, {
    rpc: async (_: string, a: { p_event_id: string; p_rows: Record<string, unknown>[] }) => {
      await fake.client.from("event_occurrences").delete().eq("event_id", a.p_event_id);
      return fake.client.from("event_occurrences").insert(a.p_rows);
    },
  });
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

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T00:00:00.000Z"));
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key-not-real");
  vi.stubEnv("DEEPSEEK_MIN_INTERVAL_MS", "0");
  vi.stubEnv("SKIP_DEEPSEEK", "");
  asked = 0;
  // DeepSeek is sure that the text names no single date, so its answer is stored.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      asked++;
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
      '  - sistic: "Jazz Night" is confirmed, but its listing now has another date text, so the ' +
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

    await scrape(scraped(), scraped({ source_id: "show-2", title: "Blues Night" }));

    expect(await watchLines()).toEqual([
      "  - sistic: the site keeps the confirmed time of events that we read otherwise, from the date " +
        "text they were confirmed with or without one: 2 events: " +
        '"Jazz Night" 2026-12-26 19:30 to 2026-12-26 22:00, reads 2026-12-26 00:00; ' +
        '"Blues Night" 2026-12-26 19:30 to 2026-12-26 22:00, reads 2026-12-26 00:00.',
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
      ...ids.map((source_id) => scraped({ source_id, title: `Jazz Night ${source_id}` })),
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
    // What the operator confirmed it for.
    ["no date in the same text", { review_status: "needs_review" }],
  ])("nothing about a reading with %s", async (_, over) => {
    await scrape(scraped(over));

    expect(await watchLines()).toEqual([]);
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
});
