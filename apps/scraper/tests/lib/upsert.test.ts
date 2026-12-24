import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { EventInsert, OccurrenceInsert, ScraperEvent } from "@sg-today/types";

// upsertEvents and upsertOccurrences run on the real categoriser, keyword and
// answer caches, category buffer, occurrence backstop and stats. The database
// is the shared PostgREST fake and DeepSeek is stubbed at `fetch`, so a case
// asserts the rows left in the tables and what DeepSeek was asked.
const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  const fake = fakeSupabase({
    schema: {
      events: {
        unique: [["source", "source_id"]],
        defaults: (n) => ({ id: `row-${n}`, currency: "SGD", review_status: null }),
      },
      event_occurrences: { unique: [["event_id", "date", "start_time"]] },
      deepseek_category_cache: { unique: [["source", "source_id"]] },
      deepseek_date_cache: { unique: [["source", "raw_text_hash"]] },
      category_keywords: { unique: [["keyword", "category", "source", "match_scope"]] },
    },
  });
  type Row = Record<string, unknown>;
  // The replace_event_occurrences migration: one transaction that deletes the
  // event's rows and inserts the new ones. `deployed = false` is a database the
  // migration has not reached.
  const rpc = {
    deployed: true,
    call: async (name: string, args: { p_event_id: string; p_rows: Row[] }) => {
      if (name !== "replace_event_occurrences" || !rpc.deployed) {
        return { error: { message: `Could not find the function public.${name}` } };
      }
      const keys = args.p_rows
        .filter((r) => r.start_time != null)
        .map((r) => `${r.date} ${r.start_time}`);
      if (new Set(keys).size < keys.length) {
        return { error: { message: "duplicate key value violates unique constraint" } };
      }
      const table = fake.rows("event_occurrences");
      const others = table.filter((r) => r.event_id !== args.p_event_id);
      table.splice(0, table.length, ...others, ...args.p_rows);
      return { error: null };
    },
  };
  return Object.assign(fake, { rpc, client: Object.assign(fake.client, { rpc: rpc.call }) });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { upsertEvents, upsertOccurrences } from "../../src/lib/store/upsert.js";
import { UpsertEventsError } from "../../src/lib/store/upsert-error.js";
import { _resetBuffer, flushAll } from "../../src/lib/category/category-fix-buffer.js";
import { clearCategoryKeywordCache } from "../../src/lib/category/category-keyword-cache.js";
import { _resetDeepSeekThrottle } from "../../src/lib/deepseek/deepseek.js";
import { getStats, resetStats } from "../../src/lib/deepseek/deepseek-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { clearScrapeSessionDedup } from "../../src/lib/run/scrape-session-dedup.js";
import { renderHealthDigest } from "./render-digest.js";

type Row = Record<string, unknown>;

/** An event as its source builds it. Its title matches no category keyword, so it is stored as `others`. */
function makeEvent(overrides: Partial<ScraperEvent> = {}): ScraperEvent {
  return {
    title: "Test Event",
    start_time: "2026-04-13T12:00:00.000Z",
    is_free: false,
    source: "sistic",
    source_id: "ev-001",
    image_url: null,
    ...overrides,
  };
}

/** Seed the events table with rows an earlier run stored. */
function store(...rows: Row[]): void {
  db.reset({
    events: rows.map((r, i) => ({
      id: `stored-${i + 1}`,
      currency: "SGD",
      review_status: null,
      is_sold_out: false,
      is_sold_out_known: false,
      category: ["arts"],
      ...makeEvent(),
      ...r,
    })),
  });
}

/** The stored row with this `source_id`. */
function stored(sourceId: string): Row | undefined {
  return db.rows("events").find((r) => r.source_id === sourceId);
}

/** Every event DeepSeek was asked to classify, by title, once the run's buffer is drained. */
async function askedToClassify(): Promise<string[]> {
  await flushAll();
  return asked.category;
}

/** What DeepSeek was asked, in request order: event titles, and date texts for the backstop. */
let asked: { category: string[]; occurrence: string[] };

/** The categories DeepSeek gives an event whose title or description holds the key. */
let genres: Record<string, string[]>;

/**
 * Answer the category batch from `genres`, under the ids it was asked with, and
 * the occurrence backstop with one 10:00-12:00 day.
 */
function stubDeepSeek(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: string }) => {
      const { messages } = JSON.parse(init.body) as {
        messages: { role: string; content: string }[];
      };
      const prompt = messages.find((m) => m.role === "user")!.content;
      const isCategory = prompt.includes('"results"');
      const texts = [...prompt.matchAll(/<untrusted_data>([\s\S]*?)<\/untrusted_data>/g)];
      const ids = [...prompt.matchAll(/^- id="([^"]*)"/gm)].map((m) => m[1]);
      const results = texts.flatMap((m, i) =>
        Object.entries(genres)
          .filter(([key]) => m[1].includes(key))
          .map(([, category]) => ({ id: ids[i], category })),
      );
      if (isCategory) asked.category.push(...texts.map((m) => /^"([^"]*)"/.exec(m[1])![1]));
      else asked.occurrence.push(texts[0][1]);
      const answer = isCategory
        ? { results }
        : {
            extracted: { start_date: "2026-04-13", start_time: "10:00", end_time: "12:00" },
            confidence: 95,
          };
      return Response.json({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(answer) } }],
      });
    }),
  );
}

const DB_ERROR = (message: string) => ({ error: { message } });

beforeEach(() => {
  // Before makeEvent's start, so its events are upcoming. Date only: the
  // concurrency helper and the DeepSeek throttle await real timers.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-04-10T00:00:00.000Z"));
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
  vi.stubEnv("DEEPSEEK_MIN_INTERVAL_MS", "0");
  vi.stubEnv("SKIP_DEEPSEEK", "");
  for (const level of ["log", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
  db.reset();
  db.rpc.deployed = true;
  asked = { category: [], occurrence: [] };
  genres = {};
  stubDeepSeek();
  _resetBuffer();
  _resetDeepSeekThrottle();
  clearCategoryKeywordCache();
  clearScrapeSessionDedup();
  resetStats();
  resetStructureWarnings();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("upsertEvents", () => {
  /**
   * 🚨 EVERY transient `_`-prefixed field must be stripped, not just the one
   * the helper happens to name.
   *
   * `toEventInsert` destructured `_pendingOccurrences` by name while its own
   * comment claimed it strips "fields prefixed with _". #61 added
   * `_pendingOnSaleText` and it went straight through to PostgREST, which
   * answered `Could not find the '_pendingOnSaleText' column of 'events'` and
   * REJECTED THE WHOLE REQUEST — 36 sportshub events lost in one batch. Caught
   * only by running the scraper against the live API; every unit test passed,
   * because they all mock the upsert.
   */
  it("strips every transient _ field before the DB upsert", async () => {
    await upsertEvents([
      {
        ...makeEvent({ source_id: "ev-strip" }),
        _pendingOccurrences: [],
        _pendingOnSaleText: "General Sale Start: 5 Jun 2026 : 12PM",
      } as ScraperEvent,
    ]);

    expect(Object.keys(stored("ev-strip")!).filter((k) => k.startsWith("_"))).toEqual([]);
  });

  /**
   * 🚨 ONE lone surrogate in ONE row fails the WHOLE request. Meetup 317218999's
   * description was cut mid-emoji by `.slice(0, 500)`; PostgREST hands the body
   * to Postgres as json, which answered "invalid input syntax for type json",
   * and the entire meetup batch (93 events) was lost on 2026-11-05 and -06.
   * Nine other sources truncate the same way, so the backstop lives here.
   */
  it("replaces lone surrogates in string columns so one row cannot sink the batch", async () => {
    await upsertEvents([
      makeEvent({
        source_id: "ev-surrogate",
        title: "Masterclass \ud83c",
        description: "90 Minutes\n\ud83c",
      }),
    ]);

    expect(stored("ev-surrogate")).toMatchObject({
      title: "Masterclass \uFFFD",
      description: "90 Minutes\n\uFFFD",
    });
  });

  it("returns zeros for an empty array, without a request", async () => {
    expect(await upsertEvents([])).toEqual({ created: 0, updated: 0 });
    expect(db.requests).toEqual([]);
  });

  it("deduplicates events by source_id", async () => {
    const result = await upsertEvents([
      makeEvent({ source_id: "ev-001", title: "First" }),
      makeEvent({ source_id: "ev-001", title: "Duplicate" }),
      makeEvent({ source_id: "ev-002", title: "Second" }),
    ]);

    expect(db.rows("events").map((r) => [r.source_id, r.title])).toEqual([
      ["ev-001", "First"],
      ["ev-002", "Second"],
    ]);
    expect(result).toEqual({ created: 2, updated: 0 });
  });

  it.each([
    [
      "keeps the stored image_url when the event carries none",
      null,
      "https://cdn.example.com/old.jpg",
    ],
    [
      "writes the event's image_url over a stored one",
      "https://new.example.com/pic.jpg",
      "https://new.example.com/pic.jpg",
    ],
    ["keeps the stored image_url over an empty one", "", "https://cdn.example.com/old.jpg"],
  ])("%s", async (_, scraped, written) => {
    store({ source_id: "ev-001", image_url: "https://cdn.example.com/old.jpg" });

    await upsertEvents([makeEvent({ source_id: "ev-001", image_url: scraped })]);

    expect(stored("ev-001")?.image_url).toBe(written);
  });

  it("updates the row a source already has and creates the others", async () => {
    store({ source_id: "ev-001", title: "Old title" });

    const result = await upsertEvents([
      makeEvent({ source_id: "ev-001", title: "New title" }),
      makeEvent({ source_id: "ev-002" }),
      makeEvent({ source_id: "ev-003" }),
    ]);

    expect(result).toEqual({ created: 2, updated: 1 });
    expect(db.rows("events").map((r) => [r.id, r.source_id, r.title])).toEqual([
      ["stored-1", "ev-001", "New title"],
      ["row-1", "ev-002", "Test Event"],
      ["row-2", "ev-003", "Test Event"],
    ]);
  });

  // The key is (source, source_id): two sources may use one id.
  it("takes nothing from another source's row with the same source_id", async () => {
    store({ source: "luma", source_id: "eb-1", image_url: "https://luma.example.com/a.jpg" });

    const result = await upsertEvents([makeEvent({ source: "eventbrite", source_id: "eb-1" })]);

    expect(result).toEqual({ created: 1, updated: 0 });
    expect(db.rows("events").map((r) => [r.source, r.image_url])).toEqual([
      ["luma", "https://luma.example.com/a.jpg"],
      ["eventbrite", null],
    ]);
  });

  it("throws an UpsertEventsError carrying how many events the batch held", async () => {
    db.fault = (r) =>
      r.op === "upsert" ? DB_ERROR("invalid input syntax for type json") : undefined;

    const err = await upsertEvents([
      makeEvent({ source_id: "a" }),
      makeEvent({ source_id: "b" }),
      makeEvent({ source_id: "c" }),
    ]).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(UpsertEventsError);
    expect((err as UpsertEventsError).eventsFound).toBe(3);
    expect((err as Error).message).toBe("upsertEvents failed: invalid input syntax for type json");
  });

  // #89 — the stored-row read feeds the no-clobber fallback. When it fails,
  // nothing knows the stored image_url / on_sale_at / sold-out state, so the
  // scrape's nulls and defaults would overwrite them. The batch must fail
  // instead, loudly, and write nothing.
  it("writes nothing and throws an UpsertEventsError when the stored-row read fails", async () => {
    store({ source_id: "a", image_url: "https://cdn.example.com/a.jpg" });
    db.fault = (r) =>
      r.table === "events" && r.op === "select" ? DB_ERROR("upstream request timeout") : undefined;

    const err = await upsertEvents([
      makeEvent({ source_id: "a", image_url: null }),
      makeEvent({ source_id: "b", image_url: null }),
    ]).catch((e: unknown) => e);

    expect(db.rows("events").map((r) => [r.source_id, r.image_url])).toEqual([
      ["a", "https://cdn.example.com/a.jpg"],
    ]);
    expect(err).toBeInstanceOf(UpsertEventsError);
    expect((err as UpsertEventsError).eventsFound).toBe(2);
    expect((err as Error).message).toContain("upstream request timeout");
  });

  // #89 review — esplanade's 2026-12-07 backfill was 964 rows, and one read
  // naming every id is a ~35 KB URL. That read must not fail or lose rows: the
  // proxy in front of PostgREST refuses a GET URL past 8 KB, and a response
  // stops at 1000 rows without an error (the fake does the second by itself).
  it("merges every stored row when the batch is larger than one read can carry", async () => {
    // A title with a category, so 1200 rows are not also sent to DeepSeek.
    const show = { source: "esplanade", title: "Jazz Concert" };
    const ids = Array.from({ length: 1200 }, (_, i) => `esplanade-backfill-show-slug-${i}`);
    store(
      ...ids.map((id) => ({
        ...show,
        source_id: id,
        image_url: `https://cdn.example.com/${id}.jpg`,
      })),
    );
    let urlTooLong = false;
    const from = db.client.from;
    vi.spyOn(db.client, "from").mockImplementation((table) => {
      const requests = from(table);
      return {
        ...requests,
        select: (...args) => {
          const query = requests.select(...args);
          const filterIn = query.in;
          query.in = (column, values) => {
            urlTooLong ||= values.join(",").length > 8_000;
            return filterIn(column, values);
          };
          return query;
        },
      };
    });
    db.fault = (r) =>
      urlTooLong && r.op === "select" ? DB_ERROR("414 Request-URI Too Large") : undefined;

    const result = await upsertEvents(
      ids.map((id) => makeEvent({ ...show, source_id: id, image_url: null })),
    );

    expect(result).toEqual({ created: 0, updated: 1200 });
    expect(db.rows("events").map((r) => r.image_url)).toEqual(
      ids.map((id) => `https://cdn.example.com/${id}.jpg`),
    );
  });

  it("writes nothing when any one of a large batch's stored-row reads fails", async () => {
    let reads = 0;
    db.fault = (r) =>
      r.table === "events" && r.op === "select" && ++reads === 2
        ? DB_ERROR("connection reset")
        : undefined;

    const err = await upsertEvents(
      Array.from({ length: 300 }, (_, i) => makeEvent({ source_id: `show-${i}` })),
    ).catch((e: unknown) => e);

    expect(db.rows("events")).toEqual([]);
    expect(err).toBeInstanceOf(UpsertEventsError);
    expect((err as UpsertEventsError).eventsFound).toBe(300);
    expect((err as Error).message).toContain("connection reset");
  });

  // The count goes onto the failed scraper_runs row: what the scraper handed
  // over, repeats included.
  it.each([
    ["the stored-row read", "select", "upsertEvents failed reading stored rows: statement timeout"],
    ["the write", "upsert", "upsertEvents failed: statement timeout"],
  ])("counts a repeated event among those lost when %s fails", async (_, op, message) => {
    db.fault = (r) =>
      r.table === "events" && r.op === op ? DB_ERROR("statement timeout") : undefined;

    const err = await upsertEvents([
      makeEvent({ source_id: "a" }),
      makeEvent({ source_id: "a" }),
      makeEvent({ source_id: "b" }),
    ]).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(UpsertEventsError);
    expect(err).toMatchObject({ message, eventsFound: 3, written: { created: 0, updated: 0 } });
  });

  // supabase-js types `data` as nullable, so a null without an error reads as
  // "nothing stored".
  it("treats null data from the stored-row read as no stored rows", async () => {
    db.fault = (r) =>
      r.table === "events" && r.op === "select" ? { error: null as never } : undefined;

    expect(await upsertEvents([makeEvent()])).toEqual({ created: 1, updated: 0 });
  });

  // ---- Ticket state (#60) ----
  describe("release time and sold-out state", () => {
    const RELEASED = {
      on_sale_at: "2026-07-20T07:00:00.000Z",
      is_sold_out: true,
      is_sold_out_known: true,
    };

    // A detail fetch can fail (403 / timeout / MAX_DETAIL_FETCHES cutoff) and
    // the scraper then sends on_sale_at: null; writing that through would
    // oscillate a real release time to null and back every other run.
    it("keeps the stored state when this run carries none", async () => {
      store({ source_id: "s-1", ...RELEASED });

      await upsertEvents([makeEvent({ source_id: "s-1", on_sale_at: null, is_sold_out: false })]);

      expect(stored("s-1")).toMatchObject(RELEASED);
    });

    // A fresh observation MUST win — the fallback is for absence, not for
    // disagreement. Otherwise a concert could never come back on sale.
    it("lets a fresh observation overwrite the stored state", async () => {
      store({ source_id: "s-1", ...RELEASED });
      const fresh = {
        on_sale_at: "2026-08-01T02:00:00.000Z",
        is_sold_out: false,
        is_sold_out_known: true,
      };

      await upsertEvents([makeEvent({ source_id: "s-1", ...fresh })]);

      expect(stored("s-1")).toMatchObject(fresh);
    });

    /**
     * 🚨 A batch upsert takes its column list from the UNION of every row's
     * keys (postgrest-js sets `columns=` from them, and `defaultToNull` is on),
     * so a row missing a key that another row carries is written as NULL — not
     * the column default. The no-clobber fallback above adds `is_sold_out` /
     * `is_sold_out_known` only to rows whose stored state is known, so one such
     * row beside a new one nulled a NOT NULL column and Postgres rejected the
     * WHOLE batch: the 2026-12-02 eventbrite run lost ~300 events to
     * `null value in column "is_sold_out_known" ... violates not-null
     * constraint`. Same failure class as the `currency ?? "SGD"` fallback.
     */
    it("writes both sold-out columns on every row, so a mixed batch cannot null them", async () => {
      store({ source: "eventbrite", source_id: "eb-old", is_sold_out_known: true });

      // Neither row carries is_sold_out_known: the first is a stored row whose
      // known state the fallback restores, the second is new.
      await upsertEvents([
        makeEvent({ source: "eventbrite", source_id: "eb-old", is_sold_out: false }),
        makeEvent({ source: "eventbrite", source_id: "eb-new", is_sold_out: false }),
      ]);

      expect(stored("eb-old")).toMatchObject({ is_sold_out: false, is_sold_out_known: true });
      expect(stored("eb-new")).toMatchObject({ is_sold_out: false, is_sold_out_known: false });
    });

    // is_sold_out is NOT NULL as well, and the fallback writes it beside
    // is_sold_out_known — a scraper that never sets it (reddit, activesg) must
    // not be nulled by a neighbouring restored row either.
    it("defaults a missing is_sold_out so the restored neighbour cannot null it", async () => {
      store({ source: "reddit", source_id: "r-old", is_sold_out: true, is_sold_out_known: true });

      await upsertEvents([
        makeEvent({ source: "reddit", source_id: "r-old" }),
        makeEvent({ source: "reddit", source_id: "r-new" }),
      ]);

      expect(stored("r-old")).toMatchObject({ is_sold_out: true, is_sold_out_known: true });
      expect(stored("r-new")).toMatchObject({ is_sold_out: false, is_sold_out_known: false });
    });

    // A stored state no run has observed is the column default, not a state to keep.
    it("does not turn a stored default into a known state", async () => {
      store({ source_id: "s-1", is_sold_out: true, is_sold_out_known: false });

      await upsertEvents([makeEvent({ source_id: "s-1", is_sold_out: false })]);

      expect(stored("s-1")).toMatchObject({ is_sold_out: false, is_sold_out_known: false });
    });

    // #404 — the fallback is for a row that did not look. A row that read the
    // source's sold-out signal this run and found nothing (`_soldOutObserved`)
    // clears a stored known state: an onepa event cancelled on one run and
    // reinstated on the next would otherwise read "Sold out" forever.
    it("lets a row that observed no sold-out state clear a stored one (#404)", async () => {
      store({ source: "onepa", source_id: "pa-1", is_sold_out: true, is_sold_out_known: true });

      await upsertEvents([
        makeEvent({
          source: "onepa",
          source_id: "pa-1",
          is_sold_out: false,
          _soldOutObserved: true,
        }),
      ]);

      expect(stored("pa-1")).toMatchObject({ is_sold_out: false, is_sold_out_known: false });
      expect(stored("pa-1")).not.toHaveProperty("_soldOutObserved");
    });

    // The OLD behaviour, deliberately preserved behind the flag: naming a column
    // the deployed schema lacks fails the WHOLE request (verified in production
    // 2026-08-11), so a pre-migration deploy must neither read nor write one.
    // This database answers like that one. review_status (#272) and the price
    // columns (#346) predate the migration, so the other fallbacks still work.
    it("reads and writes none of the new columns when ON_SALE_COLUMN is off", async () => {
      vi.stubEnv("ON_SALE_COLUMN", "0");
      const NEW_COLUMNS = ["on_sale_at", "is_sold_out_known"];
      db.reset({
        events: [
          {
            id: "stored-1",
            ...makeEvent({ source_id: "s-1" }),
            image_url: "https://cdn.example.com/a.jpg",
            review_status: "confirmed",
          },
        ],
      });
      let missing: string | undefined;
      const from = db.client.from;
      vi.spyOn(db.client, "from").mockImplementation((table) => {
        const requests = from(table);
        const name = (columns: string[]) => {
          missing ??= NEW_COLUMNS.find((c) => table === "events" && columns.includes(c));
        };
        return {
          ...requests,
          select: (columns, opts) => {
            name((columns ?? "").split(",").map((c) => c.trim()));
            return requests.select(columns, opts);
          },
          upsert: (values, opts) => {
            name([values].flat().flatMap((v) => Object.keys(v)));
            return requests.upsert(values, opts);
          },
        };
      });
      db.fault = () => (missing ? DB_ERROR(`column events.${missing} does not exist`) : undefined);

      await upsertEvents([
        makeEvent({ source_id: "s-1", image_url: null, review_status: null }),
        makeEvent({ source_id: "s-2" }),
      ]);

      expect(stored("s-1")).toMatchObject({
        image_url: "https://cdn.example.com/a.jpg",
        review_status: "confirmed",
      });
      expect(stored("s-2")).toBeDefined();
    });
  });

  // ---- Category recalculation ----
  it("stores a category that only the description gives", async () => {
    await upsertEvents([
      makeEvent({ title: "An Evening Out", description: "A jazz concert", source_id: "ev-desc" }),
    ]);
    expect(stored("ev-desc")?.category).toEqual(["music"]);
  });

  it("stores the category the title gives, not the one the source set", async () => {
    await upsertEvents([
      makeEvent({
        source_id: "ev-stale",
        title: "Jazz Concert at Esplanade",
        category: ["others", "free"],
        is_free: true,
      }),
    ]);

    expect(stored("ev-stale")?.category).toEqual(["music", "free"]);
  });

  it("recalculates is_free=false for paid events that were wrongly marked free", async () => {
    await upsertEvents([
      makeEvent({
        source_id: "ev-paid",
        title: "Some Concert",
        is_free: true,
        price_min: 50,
        price_max: 100,
        category: ["music", "free"],
      }),
    ]);

    expect(stored("ev-paid")).toMatchObject({ is_free: false, category: ["music"] });
  });

  /**
   * #86 — the recompute above used to read the bare title, so a source's own
   * label (CMS tag, genre, pill category, venue) never reached a stored row.
   * HSBC SVNS is a rugby tournament the Kallang CMS tags `Sport`; on
   * 2026-12-19 it was stored as ["workshops"] ("world-class" hits `class`).
   * The source's `category` is still ignored: the recompute stays the only
   * authority, it just sees the hint now.
   */
  it("recomputes with the source's _categoryHint, not the bare title alone", async () => {
    await upsertEvents([
      makeEvent({
        source: "sportshub",
        source_id: "hsbc-svns-singapore-2027",
        title: "HSBC SVNS Singapore 2027",
        description:
          "Get ready for two days of world-class rugby action as HSBC SVNS Singapore returns to the National Stadium. (National Stadium)",
        category: ["others"],
        _categoryHint: "Sport",
      }),
    ]);

    expect(stored("hsbc-svns-singapore-2027")?.category).toContain("sports");
  });

  // The two are read as one text, so a keyword of two words may start in the label and end in the title.
  it("reads the label before the title, one space apart", async () => {
    await upsertEvents([makeEvent({ title: "Boat Mystery Gathering", _categoryHint: " Dragon " })]);

    expect(stored("ev-001")?.category).toEqual(["sports"]);
  });

  // A label the rules do not know leaves the row as suspicious as its title.
  it.each(["Something Unnamed", "   ", null])(
    "still asks DeepSeek about a suspicious title when its _categoryHint is %j",
    async (_categoryHint) => {
      await upsertEvents([
        makeEvent({ source: "nlb", title: "Random Mystery Gathering", _categoryHint }),
      ]);

      expect(stored("ev-001")?.category).toEqual(["others"]);
      expect(await askedToClassify()).toEqual(["Random Mystery Gathering"]);
    },
  );

  // ---- is_recurring ----
  it("writes is_recurring false over a stored true for an event that does not say", async () => {
    store({ source_id: "ev-001", is_recurring: true });

    await upsertEvents([makeEvent({ source_id: "ev-001" })]);

    expect(stored("ev-001")?.is_recurring).toBe(false);
  });

  // ---- Fee and free ----
  describe("the fee, its currency and the free flag", () => {
    // #346, #441 — the source marks a row whose fee it could not read this run.
    describe.each([
      ["on", ""],
      ["off", "0"],
    ])("a row marked _feeUnread, ON_SALE_COLUMN %s", (_, flag) => {
      beforeEach(() => vi.stubEnv("ON_SALE_COLUMN", flag));

      it("keeps the stored fee and its currency over what the card says", async () => {
        store({ source_id: "s-1", price_min: 50, price_max: 80, currency: "USD" });

        await upsertEvents([
          makeEvent({
            source_id: "s-1",
            title: "Jazz Concert",
            is_free: true,
            price_min: 0,
            price_max: 0,
            currency: "SGD",
            _feeUnread: true,
          }),
        ]);

        expect(stored("s-1")).toMatchObject({
          is_free: false,
          price_min: 50,
          price_max: 80,
          currency: "USD",
          category: ["music"],
        });
      });

      it.each([
        ["keeps a stored free", true, false],
        ["is free when only the card says so", false, true],
      ])("%s", async (_name, before, scraped) => {
        store({ source_id: "s-1", is_free: before });

        await upsertEvents([makeEvent({ source_id: "s-1", is_free: scraped, _feeUnread: true })]);

        expect(stored("s-1")?.is_free).toBe(true);
      });

      it("writes what the card says for an event no run has stored", async () => {
        await upsertEvents([makeEvent({ source_id: "s-1", is_free: true, _feeUnread: true })]);

        expect(stored("s-1")).toMatchObject({ is_free: true, price_min: null, price_max: null });
      });
    });

    it.each([
      ["a lower bound", { price_min: 12, price_max: null }],
      ["an upper bound", { price_min: null, price_max: 12 }],
    ])("is not free with only %s", async (_, prices) => {
      await upsertEvents([makeEvent({ title: "Jazz Concert", is_free: true, ...prices })]);

      expect(stored("ev-001")).toMatchObject({ is_free: false, category: ["music"], ...prices });
    });

    it("keeps the zero a free event states", async () => {
      await upsertEvents([makeEvent({ is_free: true, price_min: 0, price_max: 0 })]);

      expect(stored("ev-001")).toMatchObject({ is_free: true, price_min: 0, price_max: 0 });
    });

    // A price and its currency are one observation, so SGD replaces the stored
    // currency exactly when this run says something about the price.
    it.each<[string, Partial<ScraperEvent>, string]>([
      ["a lower bound", { price_min: 20 }, "SGD"],
      ["an upper bound", { price_max: 20 }, "SGD"],
      ["a null currency", { currency: null as never }, "SGD"],
      ["free", { is_free: true }, "SGD"],
      ["its own currency", { price_min: 20, currency: "EUR" }, "EUR"],
      ["nothing about the price", {}, "USD"],
    ])("over a stored USD, an event that states %s", async (_, over, currency) => {
      store({ source_id: "ev-001", price_min: 50, price_max: 50, currency: "USD" });

      await upsertEvents([makeEvent({ source_id: "ev-001", ...over })]);

      expect(stored("ev-001")?.currency).toBe(currency);
    });
  });

  // ---- Affiliate URL tagging ----
  describe("affiliate URL tagging", () => {
    const params = (url: unknown) => Object.fromEntries(new URL(String(url)).searchParams);

    it("tags source_url with UTM params before upsert", async () => {
      await upsertEvents([
        makeEvent({
          source: "eventbrite",
          source_id: "eb-1",
          source_url: "https://www.eventbrite.sg/e/12345",
        }),
      ]);

      expect(params(stored("eb-1")?.source_url)).toMatchObject({
        aff: "sgtoday",
        utm_source: "sgtoday",
        utm_campaign: "eventbrite",
      });
    });

    it("tags ticket_url with UTM params before upsert", async () => {
      await upsertEvents([
        makeEvent({ source_id: "ss-1", ticket_url: "https://www.sistic.com.sg/event/abc" }),
      ]);

      expect(params(stored("ss-1")?.ticket_url)).toMatchObject({
        utm_source: "sgtoday",
        utm_medium: "event_card",
      });
    });

    it("stores null for an absent source_url and ticket_url", async () => {
      await upsertEvents([
        makeEvent({ source_id: "ev-null", source_url: undefined, ticket_url: undefined }),
      ]);

      expect(stored("ev-null")).toMatchObject({ source_url: null, ticket_url: null });
    });
  });

  // ---- PR 5: suspicious categories go to DeepSeek at the end of the scrape ----
  describe("which events DeepSeek is asked to classify (PR 5)", () => {
    // 'arts' alone is the legitimate categorization for esplanade /
    // natgallery / nlb events. Only sistic/sportshub get flagged for it.
    it.each([
      ["meetup", "Random Mystery Gathering", ["others"], true],
      ["sistic", "Theatre Show", ["arts"], true],
      ["sportshub", "Theatre Show", ["arts"], true],
      ["esplanade", "Theatre Show", ["arts"], false],
      ["sistic", "Jazz Concert at Esplanade", ["music"], false],
    ])("%s %j, stored as %j: asked %s", async (source, title, category, sent) => {
      await upsertEvents([makeEvent({ source, title })]);

      expect(db.rows("events").map((r) => r.category)).toEqual([category]);
      expect(await askedToClassify()).toEqual(sent ? [title] : []);
    });

    it("asks for each suspicious row of a batch, and only those", async () => {
      await upsertEvents([
        makeEvent({ source: "sportshub", source_id: "a", title: "Random Mystery Gathering" }),
        makeEvent({ source: "sportshub", source_id: "b", title: "Jazz Concert" }),
        makeEvent({ source: "sportshub", source_id: "c", title: "Theatre Show" }),
      ]);

      expect(await askedToClassify()).toEqual(["Random Mystery Gathering", "Theatre Show"]);
    });

    it("asks about a suspicious row behind one that its label gave a category", async () => {
      const row = { source: "nlb", title: "Random Mystery Gathering" };
      await upsertEvents([
        makeEvent({ ...row, source_id: "lifted", _categoryHint: "Workshop" }),
        makeEvent({ ...row, source_id: "plain", title: "Another Mystery Gathering" }),
      ]);

      expect(await askedToClassify()).toEqual(["Another Mystery Gathering"]);
    });

    it("stores each answer on the row it is about, and keeps that row's free tag", async () => {
      genres = { "string quartet": ["music"], "sourdough loaf": ["food"] };
      const evening = { source: "meetup", title: "Random Mystery Gathering" };

      await upsertEvents([
        makeEvent({ ...evening, source_id: "a", description: "Bring a string quartet" }),
        makeEvent({
          ...evening,
          source_id: "b",
          description: "Bring a sourdough loaf",
          is_free: true,
        }),
      ]);
      await flushAll();

      expect(stored("a")?.category).toEqual(["music"]);
      expect(stored("b")?.category).toEqual(["food", "free"]);
    });

    /**
     * 🔒 Deliberately NOT gated on "ended", unlike the occurrence backstop. The
     * Past archive (`date=past`) lists ended non-recurring events and filters
     * them by category, so an ended row left at ['others'] drops out of
     * "Past · music". And the spend does not recur: the answer cache lives 365
     * days and is consulted before this enqueue. The 2026-12-07 backfill paid
     * ~74k tokens once to categorise ~585 closed esplanade shows; a re-read
     * a month later is a cache hit.
     */
    it("still asks about an ended event: the Past archive filters by category", async () => {
      await upsertEvents([
        makeEvent({
          source: "esplanade",
          source_id: "2026-burp",
          title: "BURP",
          start_time: "2026-01-30T01:30:00.000Z",
          end_time: "2026-02-15T10:00:00.000Z",
        }),
      ]);

      expect(await askedToClassify()).toEqual(["BURP"]);
    });
  });

  // ---- deepseek_category_cache ----
  describe("deepseek_category_cache integration", () => {
    const MYSTERY = {
      source: "meetup",
      source_id: "ev-others",
      title: "Random Mystery Gathering",
    };
    // A live NLB row (2026-12-20) whose bare title is suspicious and whose hint
    // is not.
    const READ_CHINESE = {
      source: "nlb",
      source_id: "EVT-1",
      title: "原来我也很厉害！/ Read Chinese",
      _categoryHint: "Storytelling Jurong West Library",
    };

    /** An answer DeepSeek gave for this event on an earlier run. */
    function cacheAnswer(event: { source: string; source_id: string }, categories: string[]): void {
      db.rows("deepseek_category_cache").push({
        source: event.source,
        source_id: event.source_id,
        categories,
        title_key: null,
        created_at: "2026-04-01T00:00:00.000Z",
        hit_count: 0,
      });
    }

    const cacheHits = () => getStats().category_cache_hits_by_source;

    it("on a hit, stores the cached categories, counts the hit and asks nothing", async () => {
      cacheAnswer(MYSTERY, ["music"]);

      await upsertEvents([makeEvent(MYSTERY)]);

      expect(stored("ev-others")?.category).toEqual(["music"]);
      expect(await askedToClassify()).toEqual([]);
      expect(cacheHits()).toEqual({ meetup: 1 });
    });

    it("on a miss, asks DeepSeek and counts no hit", async () => {
      await upsertEvents([makeEvent(MYSTERY)]);

      expect(await askedToClassify()).toEqual([MYSTERY.title]);
      expect(cacheHits()).toEqual({});
    });

    it("asks DeepSeek when the cached answer names no category", async () => {
      cacheAnswer(MYSTERY, []);

      await upsertEvents([makeEvent(MYSTERY)]);

      expect(await askedToClassify()).toEqual([MYSTERY.title]);
      expect(cacheHits()).toEqual({});
    });

    it("reads no answer for a row whose bare title already has a category", async () => {
      const concert = { ...MYSTERY, title: "Jazz Concert", _categoryHint: "Workshop" };
      cacheAnswer(concert, ["food"]);

      await upsertEvents([makeEvent(concert)]);

      expect(stored("ev-others")?.category).toEqual(["music", "workshops"]);
      expect(cacheHits()).toEqual({});
    });

    it("counts no hit for an answer whose write failed, and does not ask again", async () => {
      cacheAnswer(MYSTERY, ["music"]);
      db.fault = (r) =>
        r.table === "events" && r.op === "update" ? DB_ERROR("statement timeout") : undefined;

      await upsertEvents([makeEvent(MYSTERY)]);

      expect(cacheHits()).toEqual({});
      expect(await askedToClassify()).toEqual([]);
      expect(vi.mocked(console.warn).mock.calls).toEqual([
        [
          "[upsert] deepseek_category_cache hit applied UPDATE failed for meetup/ev-others: statement timeout",
        ],
      ]);
    });

    // An answer that also says "others" teaches no keyword (#467), so a later
    // run has only the cache to read it from. eventbrite lists an event again
    // under a new id, onepa with the date in its title.
    it("reads a bought answer on the next run, by id and by title, and asks nothing", async () => {
      genres = { [MYSTERY.title]: ["family", "others"] };
      await upsertEvents([makeEvent(MYSTERY)]);
      expect(await askedToClassify()).toEqual([MYSTERY.title]);

      await upsertEvents([
        makeEvent(MYSTERY),
        makeEvent({ ...MYSTERY, source_id: "ev-again", title: `${MYSTERY.title} (3 May 2026)` }),
      ]);

      expect(await askedToClassify()).toEqual([MYSTERY.title]);
      expect(stored("ev-others")?.category).toEqual(["family", "others"]);
      expect(stored("ev-again")?.category).toEqual(["family", "others"]);
      // The digest names the hits by title apart: they are another event's answer.
      expect(getStats()).toMatchObject({
        category_cache_hits_by_source: { meetup: 2 },
        category_cache_title_hits_by_source: { meetup: 1 },
      });
    });

    it("asks DeepSeek when the cache read fails, and the digest says so", async () => {
      cacheAnswer(MYSTERY, ["music"]);
      db.fault = (r) =>
        r.table === "deepseek_category_cache" && r.op === "select"
          ? DB_ERROR("supabase down")
          : undefined;

      await upsertEvents([makeEvent(MYSTERY)]);

      expect(vi.mocked(console.warn).mock.calls).toEqual([
        [
          "[upsert] deepseek_category_cache read failed:",
          "deepseek_category_cache select failed: supabase down",
        ],
      ]);
      expect(drainStructureWarnings()).toEqual([
        {
          source: "meetup",
          selector: "category answer cache read",
          detail: "stored DeepSeek category answer not read — this run may pay for it again",
          sample: "deepseek_category_cache select failed: supabase down",
          kind: "database",
          count: 1,
        },
      ]);
      expect(await askedToClassify()).toEqual([MYSTERY.title]);
      expect(cacheHits()).toEqual({});
    });

    // Until #402 a confirmed row got neither. But the operator confirms a time and
    // never sees a category, so the row stayed in `others` for good.
    it("gives a confirmed row its cached categories, and leaves it confirmed", async () => {
      store({ ...MYSTERY, review_status: "confirmed" });
      cacheAnswer(MYSTERY, ["music"]);

      await upsertEvents([makeEvent(MYSTERY)]);

      expect(stored("ev-others")).toMatchObject({
        category: ["music"],
        review_status: "confirmed",
      });
      expect(cacheHits()).toEqual({ meetup: 1 });
    });

    it("asks DeepSeek about a confirmed row without a cached answer", async () => {
      store({ ...MYSTERY, review_status: "confirmed" });
      genres[MYSTERY.title] = ["music"];

      await upsertEvents([makeEvent(MYSTERY)]);

      expect(await askedToClassify()).toEqual([MYSTERY.title]);
      expect(stored("ev-others")?.category).toEqual(["music"]);
    });

    // `free` says what the event is now. The stored row has what it was when the
    // answer was bought, or what another event with the same title was.
    it.each([
      ["a paid event", { price_min: 15, price_max: 15 }, ["music", "free"], ["music"]],
      ["a free event", { is_free: true }, ["music"], ["music", "free"]],
    ])("keeps the free tag of %s on a cache hit", async (_, over, cached, written) => {
      cacheAnswer(MYSTERY, cached);

      await upsertEvents([makeEvent({ ...MYSTERY, ...over })]);

      expect(stored("ev-others")?.category).toEqual(written);
    });

    /**
     * The cache is read for suspicious rows only, and a hint can lift a row out
     * of suspicious. Both titles below recompute to others, so before the hint
     * their cached answer was applied every run; with the hint it went unread
     * and the keyword recompute overwrote it. Cases are live NLB rows,
     * 2026-12-20.
     */
    it.each([
      {
        event: READ_CHINESE,
        cached: ["workshops", "free"],
        written: ["workshops", "family", "free"],
      },
      {
        event: {
          source: "nlb",
          source_id: "EVT-1",
          title: "The Founders' Clinic by J. Low / Launch",
          _categoryHint: "Workshop National Library Building",
        },
        cached: ["others", "free"],
        written: ["workshops", "free"],
      },
    ])(
      "keeps the cached answer for $event.title when the hint lifts it out of suspicious",
      async ({ event, cached, written }) => {
        cacheAnswer(event, cached);

        await upsertEvents([makeEvent({ ...event, is_free: true })]);

        expect(stored("EVT-1")?.category).toEqual(written);
        expect(await askedToClassify()).toEqual([]);
      },
    );

    it("keeps a paid event out of free when the hint lifts it out of suspicious (#496)", async () => {
      cacheAnswer(READ_CHINESE, ["workshops", "free"]);

      await upsertEvents([makeEvent({ ...READ_CHINESE, price_min: 15, price_max: 15 })]);

      expect(stored("EVT-1")?.category).toEqual(["workshops", "family"]);
    });

    it("does not send a row the hint lifted out of suspicious to DeepSeek on a cache miss", async () => {
      await upsertEvents([makeEvent({ ...READ_CHINESE, is_free: true })]);

      expect(stored("EVT-1")?.category).toEqual(["family", "free"]);
      expect(await askedToClassify()).toEqual([]);
    });
  });

  // ---- PR 6b: the occurrence backstop ----
  describe("occurrence backstop for a recurring event without occurrences (PR 6b)", () => {
    const EVERY_SATURDAY = {
      source: "esplanade",
      is_recurring: true,
      raw_date_text: "Every Saturday",
    };
    const DAY = { date: "2026-04-13", start_time: "10:00", end_time: "12:00" };

    // The scraper's post-loop iterates the array it handed over, so the answer
    // has to land on the input event.
    it("asks DeepSeek and puts its day on the event the scraper holds", async () => {
      const event = makeEvent({ ...EVERY_SATURDAY, source_id: "ev-recurring" });

      await upsertEvents([event]);

      expect(asked.occurrence).toEqual(["Every Saturday"]);
      expect(event._pendingOccurrences).toEqual([DAY]);
      expect(getStats().occurrence_calls_by_source).toEqual({ esplanade: 1 });
    });

    // The scraper's post-loop replaces the stored sessions with what the event
    // carries, so an answer here would shrink a schedule to one day.
    it("asks nothing for an event that has sessions stored", async () => {
      store({ ...EVERY_SATURDAY, source_id: "ev-recurring" });
      db.rows("event_occurrences").push({ event_id: "stored-1", ...DAY });
      const event = makeEvent({ ...EVERY_SATURDAY, source_id: "ev-recurring" });

      await upsertEvents([event]);

      expect(asked.occurrence).toEqual([]);
      expect(event._pendingOccurrences).toBeUndefined();
    });

    it.each<[string, Partial<ScraperEvent>]>([
      ["is not recurring", { is_recurring: false }],
      ["already has its occurrences", { _pendingOccurrences: [DAY] }],
      ["has no date text", { raw_date_text: null }],
    ])("asks nothing for an event that %s", async (_, over) => {
      await upsertEvents([makeEvent({ ...EVERY_SATURDAY, ...over })]);

      expect(asked.occurrence).toEqual([]);
    });

    /**
     * 🚨 An event that ended more than ENDED_GRACE_DAYS ago gets no occurrence
     * backstop. It used to get one, like any recurring row: on 2026-12-07 the
     * first esplanade run after the 200-page cap was lifted backfilled ~840
     * closed 2026 shows, and 17 of the 21 occurrence calls were for them —
     * 33,312 of the day's 129,424 tokens (SIPF alone 6,864, truncated even
     * after escalation), plus 4 of the 6 "needs review" rows. Nobody can see
     * those occurrence rows: the Past archive (`date=past` in getEvents) runs
     * Query 1 only, `is_recurring = false`, and skips event_occurrences.
     */
    it("asks nothing for a recurring event that ended more than ENDED_GRACE_DAYS ago", async () => {
      await upsertEvents([
        makeEvent({
          ...EVERY_SATURDAY,
          source_id: "2026-burp",
          raw_date_text: "30 Jan – 15 Feb 2026",
          start_time: "2026-01-30T01:30:00.000Z",
          end_time: "2026-02-15T10:00:00.000Z",
        }),
      ]);

      expect(asked.occurrence).toEqual([]);
      expect(stored("2026-burp")).toBeDefined(); // the row itself is still written
      // Not silent: the skip is counted in the scrape log.
      const logged = vi.mocked(console.log).mock.calls.map((c) => String(c[0]));
      expect(logged.filter((l) => /esplanade.*1 ended/.test(l))).toHaveLength(1);
    });

    it("counts in its log line only the ended events it would have asked about", async () => {
      const ended = {
        ...EVERY_SATURDAY,
        start_time: "2026-01-30T01:30:00.000Z",
        end_time: "2026-02-15T10:00:00.000Z",
      };

      await upsertEvents([
        makeEvent({ ...ended, source_id: "a" }),
        makeEvent({ ...ended, source_id: "b" }),
        makeEvent({ ...ended, source_id: "with-sessions", _pendingOccurrences: [DAY] }),
        makeEvent({ ...ended, source_id: "one-off", is_recurring: false }),
      ]);

      expect(vi.mocked(console.log).mock.calls).toEqual([
        [
          "[esplanade] occurrence backstop skipped for 2 ended event(s) (over 7d past their end; the Past archive shows no occurrences)",
        ],
      ]);
    });

    it("logs no skip when no event has ended", async () => {
      await upsertEvents([makeEvent({ ...EVERY_SATURDAY, _pendingOccurrences: [DAY] })]);

      expect(vi.mocked(console.log).mock.calls).toEqual([]);
    });

    it("asks about at most five events at a time, and about more than one", async () => {
      const answer = vi.mocked(globalThis.fetch).getMockImplementation()!;
      let open = 0;
      let most = 0;
      vi.mocked(globalThis.fetch).mockImplementation(async (...request) => {
        most = Math.max(most, ++open);
        await new Promise((resolve) => setTimeout(resolve, 5));
        open--;
        return answer(...request);
      });

      await upsertEvents(
        Array.from({ length: 12 }, (_, i) =>
          makeEvent({ ...EVERY_SATURDAY, source_id: `ev-${i}`, raw_date_text: `Every week, ${i}` }),
        ),
      );

      expect(asked.occurrence).toHaveLength(12);
      expect(most).toBe(5);
    });

    it("still asks about a recurring event that ended inside the grace window", async () => {
      await upsertEvents([
        makeEvent({
          ...EVERY_SATURDAY,
          raw_date_text: "1 – 5 Apr 2026",
          start_time: "2026-04-01T11:00:00.000Z",
          end_time: "2026-04-05T13:00:00.000Z",
        }),
      ]);

      expect(asked.occurrence).toEqual(["1 – 5 Apr 2026"]);
    });

    it("in a mixed batch, asks only about the events that have not ended", async () => {
      await upsertEvents([
        makeEvent({
          ...EVERY_SATURDAY,
          source_id: "ended",
          raw_date_text: "Various dates, ended",
          start_time: "2026-01-01T02:00:00.000Z",
          end_time: "2026-03-01T02:00:00.000Z",
        }),
        makeEvent({
          ...EVERY_SATURDAY,
          source_id: "long-run",
          raw_date_text: "Various dates, long run",
          start_time: "2025-11-01T02:00:00.000Z",
          end_time: "2027-01-03T10:00:00.000Z",
        }),
        makeEvent({
          ...EVERY_SATURDAY,
          source_id: "upcoming",
          raw_date_text: "Various dates, upcoming",
          start_time: "2026-05-01T11:00:00.000Z",
        }),
      ]);

      expect(asked.occurrence.sort()).toEqual([
        "Various dates, long run",
        "Various dates, upcoming",
      ]);
    });

    // The reads of `events`, in order: which events are confirmed, one per event the
    // backstop looks at, and the stored rows (#401).
    const failReads = (...failing: number[]) => {
      let reads = 0;
      db.fault = (r) =>
        r.table === "events" && r.op === "select" && failing.includes(++reads)
          ? { reject: new Error("connection reset") }
          : undefined;
    };

    // STAB-2: a transport-level failure in the backstop must NOT abort the
    // whole batch — the main upsert (non-recurring + recurring events alike)
    // still has to land.
    it("still writes the batch when the backstop throws (STAB-2)", async () => {
      failReads(2);

      const result = await upsertEvents([
        makeEvent({ ...EVERY_SATURDAY, source_id: "ev-recurring" }),
        makeEvent({ ...EVERY_SATURDAY, source_id: "ev-once", is_recurring: false }),
      ]);

      expect(vi.mocked(console.warn).mock.calls).toEqual([
        ['[esplanade] occurrence auto-fix failed for "Test Event" (continuing): connection reset'],
      ]);
      expect(asked.occurrence).toEqual([]);
      expect(result).toEqual({ created: 2, updated: 0 });
      expect(db.rows("events").map((r) => r.source_id)).toEqual(["ev-recurring", "ev-once"]);
    });

    // Not knowing which events are confirmed, it could pay for an answer about one that
    // has its time (#401).
    it.each([
      ["is refused", { error: { message: "statement timeout" } }, "statement timeout"],
      ["throws", { reject: new Error("connection reset") }, "connection reset"],
    ])(
      "asks nothing, writes and says so when the read of the confirmed events %s",
      async (...c) => {
        const [, fault, sample] = c;
        let reads = 0;
        db.fault = (r) =>
          r.table === "events" && r.op === "select" && ++reads === 1 ? fault : undefined;

        const result = await upsertEvents([
          makeEvent({ ...EVERY_SATURDAY, source_id: "ev-1" }),
          makeEvent({ ...EVERY_SATURDAY, source_id: "ev-2" }),
        ]);

        expect(asked.occurrence).toEqual([]);
        expect(result).toEqual({ created: 2, updated: 0 });
        const warnings = drainStructureWarnings();
        expect(warnings).toEqual([
          {
            source: "esplanade",
            selector: "occurrence backstop confirmed-events read",
            detail:
              "the read of which events are confirmed failed — occurrence backstop skipped, so a " +
              "recurring event whose dates did not parse gets no fallback date this run",
            sample,
            kind: "database",
            count: 1,
          },
        ]);
        const { text } = await renderHealthDigest({ structureWarnings: warnings });
        expect(text).toContain("Health:   ⛔ database step failed: esplanade");
      },
    );

    // #690: the throw only reached the run log, so nobody read why the event
    // had no session.
    it("says in the digest that the backstop threw, once for all its events", async () => {
      failReads(2, 3);

      await upsertEvents([
        makeEvent({ ...EVERY_SATURDAY, source_id: "ev-1" }),
        makeEvent({ ...EVERY_SATURDAY, source_id: "ev-2" }),
      ]);

      const warnings = drainStructureWarnings();
      expect(warnings).toEqual([
        {
          source: "esplanade",
          selector: "occurrence backstop",
          detail:
            "the occurrence backstop threw — a recurring event whose dates did not parse gets " +
            "no session from it this run",
          sample: "connection reset",
          kind: "database",
          count: 2,
        },
      ]);
      const { subject, text } = await renderHealthDigest({ structureWarnings: warnings });
      expect(subject).toContain("ACTION REQUIRED");
      expect(text).toContain("Health:   ⛔ database step failed: esplanade");
      expect(text).toContain("error: connection reset");
      expect(db.rows("events").map((r) => r.source_id)).toEqual(["ev-1", "ev-2"]);
    });

    it("says nothing in the digest when the backstop answers", async () => {
      await upsertEvents([makeEvent({ ...EVERY_SATURDAY, source_id: "ev-1" })]);

      expect(asked.occurrence).toEqual([EVERY_SATURDAY.raw_date_text]);
      expect(drainStructureWarnings()).toEqual([]);
    });
  });

  // ---- I4: schedule_pattern ----
  describe("schedule_pattern wiring (I4)", () => {
    const WEDNESDAYS = {
      is_recurring: true,
      recurrence_pattern: "Every Wednesdays: 7PM to 9PM",
      raw_date_text: "Wed, 07 Jan - Wed, 27 May 2026",
      _pendingOccurrences: [{ date: "2026-04-15", start_time: "19:00", end_time: "21:00" }],
    };

    it("derives schedule_pattern from recurrence_pattern for is_recurring events", async () => {
      await upsertEvents([makeEvent(WEDNESDAYS)]);

      expect(stored("ev-001")?.schedule_pattern).toEqual({
        repeatFrequency: "P1W",
        byDay: ["WE"],
        startTime: "19:00",
        endTime: "21:00",
        scheduleTimezone: "Asia/Singapore",
      });
    });

    it.each([
      ["a non-recurring event", { is_recurring: false, recurrence_pattern: null }],
      ["a non-recurring event with a cadence in its notes", { is_recurring: false }],
      // The parser can't infer a clean Schedule from this one.
      [
        "a cadence it does not recognise",
        { recurrence_pattern: "Sessions to be confirmed", raw_date_text: "TBC" },
      ],
    ])("leaves schedule_pattern null for %s", async (_, over) => {
      await upsertEvents([makeEvent({ ...WEDNESDAYS, ...over })]);

      expect(stored("ev-001")?.schedule_pattern).toBeNull();
    });

    it("reads the cadence from raw_date_text for an event without recurrence_pattern", async () => {
      await upsertEvents([
        makeEvent({
          ...WEDNESDAYS,
          recurrence_pattern: null,
          raw_date_text: "Every Wednesdays: 7PM to 9PM",
        }),
      ]);

      expect(stored("ev-001")?.schedule_pattern).toMatchObject({
        repeatFrequency: "P1W",
        byDay: ["WE"],
        startTime: "19:00",
      });
    });

    it("preserves an explicit schedule_pattern when the scraper already set it", async () => {
      // Scrapers may pre-compute the pattern themselves; upsert should not
      // clobber it with a re-parse.
      const explicit: NonNullable<EventInsert["schedule_pattern"]> = {
        repeatFrequency: "P1W",
        byDay: ["MO"],
        startTime: "10:00",
        scheduleTimezone: "Asia/Singapore",
      };

      await upsertEvents([makeEvent({ ...WEDNESDAYS, schedule_pattern: explicit })]);

      expect(stored("ev-001")?.schedule_pattern).toEqual(explicit);
    });
  });

  /**
   * #186 — one upsert request writes the UNION of its rows' keys: postgrest-js
   * builds `columns=` from every row, and PostgREST answers a conflict with
   * `DO UPDATE SET col = EXCLUDED.col` for each of those columns, NULL where a
   * row lacks the key. So one row carrying `review_status` wrote NULL over the
   * admin's `confirmed` on every other stored row of the batch. The fake
   * applies those semantics, so each assertion reads what the database holds.
   */
  describe("rows that carry different columns (#186)", () => {
    it("keeps an admin's review_status when a batch-mate's date was backstopped", async () => {
      store({ source_id: "confirmed", review_status: "confirmed" }, { source_id: "fixed" });

      await upsertEvents([
        makeEvent({ source_id: "confirmed" }),
        makeEvent({ source_id: "fixed", review_status: "auto_resolved" }),
      ]);

      expect(stored("confirmed")?.review_status).toBe("confirmed");
      expect(stored("fixed")?.review_status).toBe("auto_resolved");
    });

    // Each column some scraper sets on only part of its batch: eventbrite's
    // DeepSeek answer, sportshub's release ladder, the price-ask stamp. price_min
    // is the behaviour #186 deliberately changes: nparks leaves the price keys
    // off a row whose card shows none, and a priced batch-mate used to write NULL
    // over the fee an earlier detail fetch found. A missing key means "not
    // observed this run", the same as one row upserted on its own.
    it.each<[string, unknown, unknown]>([
      ["deepseek_response", { confidence: 90 }, { confidence: 95 }],
      [
        "on_sale_tiers",
        [{ label: "Presale", startsAt: "2026-12-01T02:00:00.000Z" }],
        [{ label: "General Sale", startsAt: "2026-12-05T02:00:00.000Z" }],
      ],
      ["price_asked_at", "2026-12-01T00:00:00.000Z", "2026-12-20T00:00:00.000Z"],
      ["price_min", 12, 20],
    ])("keeps a stored %s on a row that does not carry it", async (column, before, fresh) => {
      store({ source_id: "kept", [column]: before });

      await upsertEvents([
        makeEvent({ source_id: "kept" }),
        makeEvent({ source_id: "carried", [column]: fresh }),
      ]);

      expect(stored("kept")?.[column]).toEqual(before);
      expect(stored("carried")?.[column]).toEqual(fresh);
    });

    // A price and its currency are one observation. eventbrite leaves the price
    // keys off a row whose price request failed (#289), and the SGD default
    // then turned a stored US$50 into S$50 until a later request succeeded.
    it("keeps a stored currency on a row that carries no price", async () => {
      store({ source_id: "usd", price_min: 50, price_max: 50, currency: "USD" });

      await upsertEvents([
        makeEvent({ source_id: "usd" }),
        makeEvent({ source_id: "priced", price_min: 20, price_max: 20 }),
      ]);

      expect(stored("usd")).toMatchObject({ price_min: 50, price_max: 50, currency: "USD" });
    });

    // An explicit null fails the column's NOT NULL.
    it("writes SGD for a price that names no currency", async () => {
      await upsertEvents([
        makeEvent({ source_id: "absent", price_min: 20, price_max: 20 }),
        makeEvent({ source_id: "null", price_min: 20, price_max: 20, currency: null as never }),
      ]);

      expect(db.rows("events").map((r) => r.currency)).toEqual(["SGD", "SGD"]);
    });

    // Absent and null are different requests: sistic and onepa send
    // `review_status: null` on purpose, and that must still clear.
    it("still writes a null the row carries", async () => {
      store({ source_id: "cleared", review_status: "needs_review" });

      await upsertEvents([
        makeEvent({ source_id: "cleared", review_status: null }),
        makeEvent({ source_id: "flagged", review_status: "needs_review" }),
        makeEvent({ source_id: "plain" }),
      ]);

      expect(stored("cleared")?.review_status).toBeNull();
      expect(stored("flagged")?.review_status).toBe("needs_review");
    });

    // #272 — that null is on every sistic and onepa row, and it wrote NULL over
    // the operator's `confirmed` each day. It clears a flag an earlier run's
    // autofix left, never a confirmation. A verdict this run replaced one until
    // #401 (owner, 2026-12-24: the time of a confirmed event does not change).
    it.each([null, "auto_resolved", "needs_review"])(
      "keeps a stored confirmed on a row that carries the review_status %s",
      async (review_status) => {
        store({ source_id: "confirmed", review_status: "confirmed" });

        await upsertEvents([makeEvent({ source_id: "confirmed", review_status })]);

        expect(stored("confirmed")?.review_status).toBe("confirmed");
      },
    );

    // A row judged free this run carries no price keys (nparks: the card says
    // Free, or the detail page confirms it). Grouped by key set, nothing wrote
    // over the fee an earlier run stored, and the event card renders `$12`
    // whenever price_min > 0, whatever is_free says.
    it.each([
      ["alone", []],
      ["beside a priced row", [makeEvent({ source_id: "priced", price_min: 20, price_max: 20 })]],
    ])("clears a stored fee on a row sent as free (%s)", async (_label, batchMates) => {
      store({ source_id: "now-free", price_min: 12, price_max: 12 });

      await upsertEvents([makeEvent({ source_id: "now-free", is_free: true }), ...batchMates]);

      expect(stored("now-free")).toMatchObject({ is_free: true, price_min: null, price_max: null });
    });

    // Each request is a round trip, and a batch has one or a few key sets.
    it("sends rows that carry the same columns together, whatever order they name them in", async () => {
      store({ source_id: "confirmed", review_status: "confirmed" }, { source_id: "known" });
      const { title, start_time, ...rest } = makeEvent({ source_id: "reordered" });

      await upsertEvents([
        makeEvent({ source_id: "confirmed" }),
        makeEvent({ source_id: "known" }),
        { ...rest, start_time, title },
        makeEvent({ source_id: "priced", price_min: 20, price_max: 20 }),
      ]);

      expect(db.requests.filter((r) => r.table === "events" && r.op === "upsert")).toHaveLength(2);
    });

    describe("when one key set's request fails", () => {
      // The failing group goes out first, so the other one is written only if
      // every group is still sent after a failure.
      const batch = () => [
        makeEvent({ source: "meetup", source_id: "bad", review_status: "auto_resolved" }),
        makeEvent({ source: "meetup", source_id: "kept", title: "Random Mystery Gathering" }),
      ];
      beforeEach(() => {
        let upserts = 0;
        db.fault = (r) =>
          r.op === "upsert" && r.table === "events" && ++upserts === 1
            ? DB_ERROR("invalid input syntax for type json")
            : undefined;
      });

      it("writes the other groups and throws an error that counts them", async () => {
        const err = await upsertEvents(batch()).catch((e: unknown) => e);

        expect(err).toBeInstanceOf(UpsertEventsError);
        expect((err as UpsertEventsError).eventsFound).toBe(2);
        expect((err as UpsertEventsError).written).toEqual({ created: 1, updated: 0 });
        expect((err as Error).message).toBe(
          "upsertEvents failed: invalid input syntax for type json (1 of 2 rows written)",
        );
        expect(db.rows("events").map((r) => r.source_id)).toEqual(["kept"]);
      });

      it("runs the post-write steps for the rows that were written", async () => {
        const handed: ScraperEvent[] = [];
        const events = batch();

        await upsertEvents(events, {
          afterWrite: async (written) => void handed.push(...written),
        }).catch(() => {});

        expect(handed).toEqual([events[1]]);
        // Both titles are suspicious; the one never written has no row to fix.
        expect(await askedToClassify()).toEqual(["Random Mystery Gathering"]);
      });
    });

    it("names every failure, and still runs the caller's step, when no request is written", async () => {
      let upserts = 0;
      db.fault = (r) => (r.op === "upsert" ? DB_ERROR(`timeout ${++upserts}`) : undefined);
      const afterWrite = vi.fn(async () => {});

      const err = await upsertEvents(
        [
          makeEvent({ source_id: "a" }),
          makeEvent({ source_id: "b", review_status: "auto_resolved" }),
        ],
        { afterWrite },
      ).catch((e: unknown) => e);

      expect((err as Error).message).toBe("upsertEvents failed: timeout 1; timeout 2");
      expect(afterWrite.mock.calls).toEqual([[[]]]);
    });

    it("hands every event to afterWrite when all groups are written", async () => {
      const handed: ScraperEvent[] = [];
      const events = [
        makeEvent({ source_id: "a" }),
        makeEvent({ source_id: "b", review_status: "auto_resolved" }),
      ];

      await upsertEvents(events, { afterWrite: async (written) => void handed.push(...written) });

      expect(handed).toEqual(events);
    });
  });

  /**
   * `upsertEvents` stamps `last_used_at` for the learned keywords that fired.
   * "Never fired across N scrapes" is the only sound basis for retiring one.
   *
   * Batched deliberately: one request per upsert batch, collecting across every
   * event, not one request per event.
   */
  describe("learned category keywords", () => {
    const NOW = "2026-04-10T00:00:00.000Z";
    const exercise = makeEvent({
      source: "onepa",
      source_id: "exercise",
      title: "20260811 Morning Exercise at Rainbow Ville",
      is_free: true,
    });
    const durian = makeEvent({
      source: "onepa",
      source_id: "durian",
      title: "20260812 Durian Party at Tampines",
      is_free: true,
    });

    /** Three onepa keywords, in categories the built-in table does not give these titles. */
    beforeEach(() => {
      db.reset({
        category_keywords: [
          ["morning exercise", "tech"],
          ["durian party", "music"],
          ["nothing matches this", "family"],
        ].map(([keyword, category], i) => ({
          id: `k${i}`,
          keyword,
          category,
          source: "onepa",
          match_scope: "both",
          priority: 5,
          is_active: true,
          last_used_at: null,
        })),
      });
    });

    const lastUsed = () =>
      Object.fromEntries(db.rows("category_keywords").map((r) => [r.keyword, r.last_used_at]));
    const keywordWrites = () =>
      db.requests.filter((r) => r.table === "category_keywords" && r.op !== "select");

    it("categorises by the keyword that fires, and stamps only that one", async () => {
      await upsertEvents([exercise]);

      expect(stored("exercise")?.category).toEqual(["tech", "free"]);
      expect(lastUsed()).toEqual({
        "morning exercise": NOW,
        "durian party": null,
        "nothing matches this": null,
      });
    });

    it("stamps every keyword a batch fired in ONE request, not per event", async () => {
      await upsertEvents([exercise, durian]);

      expect(lastUsed()).toEqual({
        "morning exercise": NOW,
        "durian party": NOW,
        "nothing matches this": null,
      });
      expect(keywordWrites()).toHaveLength(1);
    });

    it("stamps the keyword of a row whose request failed", async () => {
      db.fault = (r) => (r.op === "upsert" ? DB_ERROR("statement timeout") : undefined);

      await upsertEvents([exercise]).catch(() => {});

      expect(lastUsed()["morning exercise"]).toBe(NOW);
    });

    it("sends no write when no keyword fired", async () => {
      await upsertEvents([makeEvent({ source: "onepa" })]);

      expect(keywordWrites()).toEqual([]);
    });

    // #253: a failed category_keywords read rejects instead of answering "no
    // keywords". It must not cost the batch: the events are categorised by the
    // built-in keywords alone, as on a day no keyword matches, and the digest
    // names the failed read (category-keyword-cache-read-failure.test.ts).
    it("still writes the batch, by built-in keywords alone, when their read fails (#253)", async () => {
      db.fault = (r) =>
        r.table === "category_keywords" && r.op === "select"
          ? DB_ERROR("upstream timeout")
          : undefined;

      expect(await upsertEvents([exercise])).toEqual({ created: 1, updated: 0 });

      expect(stored("exercise")?.category).toEqual(["others", "free"]);
      expect(keywordWrites()).toEqual([]);
    });
  });
});

/**
 * What must come before what: the stored rows before anything is judged, the
 * backstop's look at the stored sessions before the write, the stamp of the
 * keywords and the cached answers after the rows they are about, and the
 * caller's own step last.
 */
it("reads, asks, writes and follows up in this order", async () => {
  store(...Array.from({ length: 50 }, (_, i) => ({ source_id: `ev-${i}`, title: "Jazz Concert" })));
  db.rows("category_keywords").push({
    id: "k",
    keyword: "morning exercise",
    category: "sports",
    source: null,
    match_scope: "both",
    priority: 5,
    is_active: true,
  });
  db.rows("deepseek_category_cache").push({
    source: "sistic",
    source_id: "suspicious",
    categories: ["music"],
    created_at: "2026-04-01T00:00:00.000Z",
    hit_count: 0,
  });
  const steps = () => db.requests.map((r) => `${r.op} ${r.table}`);
  let before: string[] = [];

  await upsertEvents(
    [
      ...Array.from({ length: 50 }, (_, i) =>
        makeEvent({ source_id: `ev-${i}`, title: "Jazz Concert" }),
      ),
      makeEvent({ source_id: "exercise", title: "Morning Exercise", price_min: 5 }),
      makeEvent({ source_id: "suspicious", title: "Random Mystery Gathering" }),
      makeEvent({
        source_id: "weekly",
        title: "Jazz Concert",
        is_recurring: true,
        raw_date_text: "Every Saturday",
      }),
    ],
    { afterWrite: async () => void (before = steps()) },
  );

  // The stored rows are read last, after every wait for DeepSeek: an event confirmed
  // before that read keeps its time (#401).
  expect(before).toEqual([
    "select events",
    "select events",
    "select deepseek_date_cache",
    "upsert deepseek_date_cache",
    "select category_keywords",
    "select events",
    "select events",
    "upsert events",
    "upsert events",
    "upsert events",
    "update category_keywords",
    "select deepseek_category_cache",
    "update deepseek_category_cache",
    "update events",
  ]);
  expect(steps()).toEqual(before);
});

describe("upsertOccurrences", () => {
  /** The event's stored occurrences as [date, start, end], in table order. */
  const occurrences = (eventId = "event-1") =>
    db
      .rows("event_occurrences")
      .filter((r) => r.event_id === eventId)
      .map((r) => [r.date, r.start_time, r.end_time]);

  beforeEach(() => {
    db.reset({
      event_occurrences: [
        { id: "o1", event_id: "event-1", date: "2026-05-01", start_time: "10:00", end_time: null },
        { id: "o2", event_id: "event-2", date: "2026-05-01", start_time: "10:00", end_time: null },
      ],
    });
  });

  it("replaces the event's rows, and no other event's, in the one RPC", async () => {
    const result = await upsertOccurrences("event-1", [
      { date: "2026-05-09", start_time: "10:00", end_time: null },
    ]);

    expect(result).toEqual({ created: 1 });
    expect(occurrences()).toEqual([["2026-05-09", "10:00", null]]);
    expect(occurrences("event-2")).toEqual([["2026-05-01", "10:00", null]]);
    // Nothing but the RPC: a separate delete and insert can fail in between and
    // leave the event with no occurrence at all.
    expect(db.requests).toEqual([]);
  });

  it("clears the event's rows when the occurrences array is empty", async () => {
    expect(await upsertOccurrences("event-1", [])).toEqual({ created: 0 });
    expect(occurrences()).toEqual([]);
  });

  // Mirrors SISTIC's lite_chinesepenjing01: Sat with both 09:30 and 15:00. Two
  // parser branches that emit the same session twice must not 23505 the insert.
  it("keeps two shows on one day and writes a repeated (date, start_time) once", async () => {
    const rows: OccurrenceInsert[] = [
      { date: "2026-05-24", start_time: "09:30", end_time: "12:00" },
      { date: "2026-05-24", start_time: "09:30", end_time: "12:00" },
      { date: "2026-05-24", start_time: "15:00", end_time: "17:30" },
      { date: "2026-05-30", start_time: "09:30", end_time: "12:00" },
      { date: "2026-05-30", start_time: "15:00", end_time: "17:30" },
    ];

    expect(await upsertOccurrences("event-1", rows)).toEqual({ created: 4 });
    expect(occurrences()).toEqual([
      ["2026-05-24", "09:30", "12:00"],
      ["2026-05-24", "15:00", "17:30"],
      ["2026-05-30", "09:30", "12:00"],
      ["2026-05-30", "15:00", "17:30"],
    ]);
  });

  it("treats a null start_time as its own dedup key", async () => {
    const result = await upsertOccurrences("event-1", [
      { date: "2026-05-09", start_time: null, end_time: null },
      { date: "2026-05-09", start_time: null, end_time: null },
      { date: "2026-05-09", start_time: "10:00", end_time: null },
    ]);

    expect(result).toEqual({ created: 2 });
    expect(occurrences()).toEqual([
      ["2026-05-09", null, null],
      ["2026-05-09", "10:00", null],
    ]);
  });

  describe("when the RPC is not deployed", () => {
    beforeEach(() => {
      db.rpc.deployed = false;
    });

    it("replaces the rows with a delete and an insert", async () => {
      const result = await upsertOccurrences("event-1", [
        { date: "2026-05-09", start_time: "10:00", end_time: null },
      ]);

      expect(result).toEqual({ created: 1 });
      expect(occurrences()).toEqual([["2026-05-09", "10:00", null]]);
      expect(occurrences("event-2")).toEqual([["2026-05-01", "10:00", null]]);
    });

    it("throws when that insert fails too", async () => {
      db.fault = (r) => (r.op === "insert" ? DB_ERROR("constraint violation") : undefined);

      await expect(
        upsertOccurrences("event-1", [{ date: "2026-05-09", start_time: "10:00", end_time: null }]),
      ).rejects.toMatchObject({ message: "constraint violation" });
    });
  });
});
