/**
 * #282: when the `events` UPDATE of a category correction fails, `processBatch`
 * did a bare `continue`. Nothing was logged, the digest said nothing, and the
 * answer DeepSeek had already billed was neither cached nor learned as a keyword
 * rule, so the next run found the event suspicious again and paid for it again.
 *
 * Runs the real category-batch, cache, keyword and upsert modules over the shared
 * PostgREST fake. DeepSeek is stubbed at `fetch`; nothing leaves the process.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deepseekLedger, type DeepSeekLedger } from "../helpers/deepseek-ledger.js";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({
    schema: {
      events: {
        unique: [["source", "source_id"]],
        defaults: (n) => ({ id: `row-${n}`, review_status: null }),
      },
      deepseek_category_cache: { unique: [["source", "source_id"]] },
      category_keywords: { unique: [["keyword", "category", "source", "match_scope"]] },
    },
  });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { processBatch } from "../../src/lib/category/category-batch.js";
import { runCategoryFix } from "../../src/lib/audit/audit-sweeps.js";
import { upsertEvents } from "../../src/lib/store/upsert.js";
import { _resetBuffer, flushAll } from "../../src/lib/category/category-fix-buffer.js";
import { clearCategoryKeywordCache } from "../../src/lib/category/category-keyword-cache.js";
import { _resetDeepSeekThrottle } from "../../src/lib/deepseek/deepseek.js";
import { getAutoFixSnapshot, resetAutoFixBuffer } from "../../src/lib/autofix/autofix-buffer.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { renderHealthDigest } from "./render-digest.js";

const TIMEOUT = "canceling statement due to statement timeout";
const TITLE = "WVRN Coffee Chat";

/** A stored onepa row whose computed category is ["others"], as upsertEvents leaves it. */
function storedRow(id: string, sourceId: string) {
  return {
    id,
    source: "onepa",
    source_id: sourceId,
    title: TITLE,
    description: null,
    category: ["others"],
    is_free: false,
    review_status: null,
  };
}

/** The same row as the category buffer hands it to processBatch. */
function suspicious(id: string, sourceId: string) {
  const { review_status: _, ...event } = storedRow(id, sourceId);
  return event;
}

/** Answer every DeepSeek category request: each event in it is "food". */
function stubDeepSeek(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: string }) => {
      const prompt: string = JSON.parse(init.body).messages[1].content;
      const ids = [...prompt.matchAll(/^- id="([^"]+)"/gm)].map((m) => m[1]);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({ results: ids.map((id) => ({ id, category: ["food"] })) }),
              },
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
        }),
      } as unknown as Response;
    }),
  );
}

type Fault = Exclude<ReturnType<NonNullable<typeof db.fault>>, undefined>;

/** Fail every UPDATE of `events` with `fault`. */
function failEventUpdates(fault: Fault): void {
  db.fault = (req) => (req.table === "events" && req.op === "update" ? fault : undefined);
}

let deepseek: DeepSeekLedger;
let errorLog: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
  vi.stubEnv("DEEPSEEK_MIN_INTERVAL_MS", "0");
  vi.stubEnv("SKIP_DEEPSEEK", "");
  _resetDeepSeekThrottle();
  deepseek = await deepseekLedger();
  db.reset({ events: [storedRow("row-1", "PA-1")] });
  _resetBuffer();
  clearCategoryKeywordCache();
  resetAutoFixBuffer();
  resetStructureWarnings();
  stubDeepSeek();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a failed events UPDATE in processBatch (#282)", () => {
  it.each([
    ["returns a PostgREST error", { error: { message: TIMEOUT } }, TIMEOUT],
    [
      "has its fetch throw",
      { fetchFailed: new TypeError("fetch failed") },
      "TypeError: fetch failed",
    ],
    ["fails with an empty body", { error: { message: "" }, status: 503 }, "HTTP 503"],
  ])("is logged and reaches the digest when the update %s", async (_, fault, message) => {
    failEventUpdates(fault);

    const out = await processBatch([suspicious("row-1", "PA-1")]);

    expect(deepseek.calls("category")).toHaveLength(1);
    expect(out.fixed).toBe(0);
    expect(db.rows("events")[0].category).toEqual(["others"]);
    // Not a fix: the digest's reclassified list does not claim it.
    expect(getAutoFixSnapshot().category.fixed).toEqual([]);
    const logged = errorLog.mock.calls.flat().join("\n");
    expect(logged).toContain(message);
    expect(logged).toContain("onepa/PA-1");
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({ source: "onepa", kind: "database", sample: message, count: 1 }),
    ]);
  });

  it("keeps the paid answer: cached and learned as a keyword rule", async () => {
    failEventUpdates({ error: { message: TIMEOUT } });

    const out = await processBatch([suspicious("row-1", "PA-1")]);

    expect(db.rows("deepseek_category_cache")).toEqual([
      expect.objectContaining({
        source: "onepa",
        source_id: "PA-1",
        categories: ["food"],
        created_at: expect.any(String),
      }),
    ]);
    expect(db.rows("category_keywords")).toEqual([
      expect.objectContaining({ source: "onepa", category: "food" }),
    ]);
    expect(out.keywordsLearned).toBe(1);
  });

  it("lets the next run apply the answer without paying DeepSeek again", async () => {
    failEventUpdates({ error: { message: TIMEOUT } });
    await processBatch([suspicious("row-1", "PA-1")]);
    db.fault = undefined;
    clearCategoryKeywordCache();

    // The next run: the scraper upserts the same event, then the orchestrator
    // drains the category buffer.
    await upsertEvents([
      {
        source: "onepa",
        source_id: "PA-1",
        title: TITLE,
        description: null,
        start_time: "2026-07-06T11:00:00.000Z",
        category: [],
        is_free: false,
      },
    ]);
    await flushAll();

    expect(db.rows("events").map((r) => [r.source_id, r.category])).toEqual([["PA-1", ["food"]]]);
    expect(deepseek.calls("category")).toHaveLength(1);
  });

  it("lets the next run apply the cached answer when the keyword rule failed too", async () => {
    db.fault = (req) =>
      (req.table === "events" && req.op === "update") || req.table === "category_keywords"
        ? { error: { message: TIMEOUT } }
        : undefined;
    await processBatch([suspicious("row-1", "PA-1")]);
    expect(db.rows("category_keywords")).toEqual([]);
    db.fault = undefined;
    clearCategoryKeywordCache();

    // No rule to recompute from: only the cache hit can give the next run "food".
    await upsertEvents([
      {
        source: "onepa",
        source_id: "PA-1",
        title: TITLE,
        description: null,
        start_time: "2026-07-06T11:00:00.000Z",
        category: [],
        is_free: false,
      },
    ]);
    await flushAll();

    expect(db.rows("events").map((r) => [r.source_id, r.category])).toEqual([["PA-1", ["food"]]]);
    expect(deepseek.calls("category")).toHaveLength(1);
  });

  it("puts one database line per source in the digest, counting the events", async () => {
    db.reset({ events: [storedRow("row-1", "PA-1"), storedRow("row-2", "PA-2")] });
    failEventUpdates({ error: { message: TIMEOUT } });

    await processBatch([suspicious("row-1", "PA-1"), suspicious("row-2", "PA-2")]);

    const { subject, text } = await renderHealthDigest({
      structureWarnings: drainStructureWarnings(),
    });
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain("database step failed: onepa");
    expect(text).toMatch(/onepa: a database step failed \([^)]*categor[^)]*\) ×2\./);
    expect(text).toContain(`Saw "${TIMEOUT}".`);
  });

  it("reports a keyword rule that failed with the update", async () => {
    db.fault = (req) =>
      (req.table === "events" && req.op === "update") || req.table === "category_keywords"
        ? { error: { message: TIMEOUT } }
        : undefined;

    await processBatch([suspicious("row-1", "PA-1")]);

    // With no fix item to ride on, the rule's failure gets its own database line.
    const { text } = await renderHealthDigest({ structureWarnings: drainStructureWarnings() });
    expect(text).toMatch(/onepa: a database step failed \([^)]*keyword[^)]*\)\./);
  });

  it("reports a keyword rule that failed with an empty body alongside the update", async () => {
    db.fault = (req) => {
      if (req.table === "events" && req.op === "update") return { error: { message: TIMEOUT } };
      if (req.table === "category_keywords") return { error: { message: "" }, status: 503 };
      return undefined;
    };

    await processBatch([suspicious("row-1", "PA-1")]);

    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({ selector: "category fix events update", sample: TIMEOUT }),
      expect.objectContaining({ selector: "category fix keyword rules", sample: "HTTP 503" }),
    ]);
  });

  it("carries an empty-body keyword failure of a written fix to the digest", async () => {
    db.fault = (req) =>
      req.table === "category_keywords" ? { error: { message: "" }, status: 503 } : undefined;

    const out = await processBatch([suspicious("row-1", "PA-1")]);

    expect(out.fixed).toBe(1);
    expect(getAutoFixSnapshot().category.fixed).toEqual([
      expect.objectContaining({ title: TITLE, ruleSaved: false, ruleSaveError: "HTTP 503" }),
    ]);
  });

  it("control: a successful update records a fix and no database warning", async () => {
    const out = await processBatch([suspicious("row-1", "PA-1")]);

    expect(out.fixed).toBe(1);
    expect(db.rows("events")[0].category).toEqual(["food"]);
    expect(getAutoFixSnapshot().category.fixed).toEqual([
      expect.objectContaining({ title: TITLE, source: "onepa", newCategory: ["food"] }),
    ]);
    expect(drainStructureWarnings()).toEqual([]);
  });
});

/** Fail every write of the answer cache; the row itself is written. */
function failCacheWrites(fault: ReturnType<NonNullable<typeof db.fault>>): void {
  db.fault = (req) =>
    req.table === "deepseek_category_cache" && req.op === "upsert" ? fault : undefined;
}

describe("a failed cache write of a paid answer (#408)", () => {
  // DeepSeek answers "food": a correction of ["others"], a confirmation of ["food"].
  it.each([
    ["a correction", ["others"]],
    ["a confirmation", ["food"]],
  ])("puts a database line in the digest for %s", async (_, category) => {
    db.reset({ events: [{ ...storedRow("row-1", "PA-1"), category }] });
    failCacheWrites({ error: { message: TIMEOUT } });

    await processBatch([{ ...suspicious("row-1", "PA-1"), category }]);

    expect(db.rows("events")[0].category).toEqual(["food"]);
    const { subject, text } = await renderHealthDigest({
      structureWarnings: drainStructureWarnings(),
    });
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toMatch(/onepa: a database step failed \([^)]*cache[^)]*\)\./);
    expect(text).toContain(TIMEOUT);
  });

  it("keeps the answers the audit's own scan pays for", async () => {
    db.reset({ events: [{ ...storedRow("row-1", "PA-1"), status: "active" }] });

    await runCategoryFix();

    expect(db.rows("deepseek_category_cache")).toEqual([
      expect.objectContaining({ source: "onepa", source_id: "PA-1", categories: ["food"] }),
    ]);
  });

  it("counts the lost answers of one source on one line", async () => {
    db.reset({ events: [storedRow("row-1", "PA-1"), storedRow("row-2", "PA-2")] });
    failCacheWrites({ error: { message: TIMEOUT } });

    const out = await processBatch([suspicious("row-1", "PA-1"), suspicious("row-2", "PA-2")]);

    expect(out.fixed).toBe(2);
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({ source: "onepa", kind: "database", count: 2 }),
    ]);
  });

  it("names the HTTP status when the failure has an empty body", async () => {
    failCacheWrites({ error: { message: "" }, status: 503 });

    await processBatch([suspicious("row-1", "PA-1")]);

    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({ kind: "database", sample: expect.stringContaining("HTTP 503") }),
    ]);
  });
});

describe("a failed events UPDATE of a cached answer in upsertEvents (#409)", () => {
  /** One scrape of onepa's event, then the orchestrator's drain of the category buffer. */
  async function scrape(): Promise<void> {
    await upsertEvents([
      {
        source: "onepa",
        source_id: "PA-1",
        title: TITLE,
        description: null,
        start_time: "2026-07-06T11:00:00.000Z",
        category: [],
        is_free: false,
      },
    ]);
    await flushAll();
  }

  beforeEach(() => {
    db.reset({
      events: [storedRow("row-1", "PA-1")],
      deepseek_category_cache: [
        {
          source: "onepa",
          source_id: "PA-1",
          categories: ["food"],
          created_at: new Date().toISOString(),
        },
      ],
    });
  });

  it.each([
    ["returns a PostgREST error", { error: { message: TIMEOUT } }, TIMEOUT],
    ["fails with an empty body", { error: { message: "" }, status: 503 }, "HTTP 503"],
  ])("reaches the digest and pays for nothing when it %s", async (_, fault, message) => {
    failEventUpdates(fault);

    await scrape();

    expect(deepseek.calls("category")).toHaveLength(0);
    expect(db.rows("events").map((r) => r.category)).toEqual([["others"]]);
    const { subject, text } = await renderHealthDigest({
      structureWarnings: drainStructureWarnings(),
    });
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain("database step failed: onepa");
    expect(text).toMatch(/onepa: a database step failed \([^)]*cached category[^)]*\)\./);
    expect(text).toContain(message);
  });

  it("lets the next run apply the cached answer without paying for it", async () => {
    failEventUpdates({ error: { message: TIMEOUT } });
    await scrape();
    db.fault = undefined;
    resetStructureWarnings();

    await scrape();

    expect(db.rows("events").map((r) => r.category)).toEqual([["food"]]);
    expect(deepseek.calls("category")).toHaveLength(0);
    expect(drainStructureWarnings()).toEqual([]);
  });
});
