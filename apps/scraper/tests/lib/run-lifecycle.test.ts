/**
 * When each store that a scrape run writes to is emptied, and by which entry point.
 *
 * The stores are module state, so a second run in the same process (`--cron`) and a
 * script that records without a run write to the same ones. Three entry points run
 * sources: `runScrapers`, `index.ts --source` and `audit.ts`. Only the first empties
 * anything. A store emptied too early loses a failure that the digest should name; one
 * that is never emptied reports it again the next day.
 *
 * Every test starts in a fresh process: `vi.resetModules()`, then the stores.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DateFormatRule } from "@sg-today/types";
import type { ScrapeDigest } from "../../src/lib/digest/report.js";
import type { DeepSeekStats } from "../../src/lib/deepseek/deepseek-stats.js";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});

/** What stands in for the sites, the Eventbrite cleanup, the mail and DeepSeek. */
const world = vi.hoisted(() => ({
  scrape: async (_source: string): Promise<void> => {},
  cleanUp: async (): Promise<void> => {},
  send: async (_digest: ScrapeDigest): Promise<void> => {},
  /** DeepSeek calls of the audit, after its scrape. */
  auditSweep: async (): Promise<void> => {},
  /** The ids of every category batch that was sent. */
  batches: [] as string[][],
  /** What `audit.ts` wrote to `tmp/deepseek-stats.json`. */
  dumped: [] as DeepSeekStats[],
}));

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/runner.js", () => ({
  runScraper: async (source: string) => {
    await world.scrape(source);
    return { source, status: "success", found: 1 };
  },
}));
vi.mock("../../src/lib/store/cleanup-eventbrite.js", () => ({
  purgePastEventbriteEvents: async () => {
    await world.cleanUp();
    return { deleted: 0, failures: [] };
  },
  pruneCancelledEventbriteEvents: async () => ({ checked: 0, cancelled: 0, failures: [] }),
}));
vi.mock("../../src/lib/digest/send.js", () => ({
  sendScrapeDigest: (digest: ScrapeDigest) => world.send(digest),
}));
vi.mock("../../src/lib/category/category-batch.js", async (original) => ({
  ...(await original<typeof import("../../src/lib/category/category-batch.js")>()),
  processBatch: async (batch: { id: string }[]) => {
    world.batches.push(batch.map((e) => e.id));
    return { fixed: 0, keywordsLearned: 0 };
  },
}));
vi.mock("../../src/lib/audit/audit-sweeps.js", () => ({
  runCategoryFix: () => world.auditSweep(),
  runPriceFix: async () => ({ fixed: 0, failedWrites: 0 }),
}));
vi.mock("../../src/lib/audit/audit-db.js", async (original) => {
  const actual = await original<typeof import("../../src/lib/audit/audit-db.js")>();
  return { ...actual, initAuditDb: () => actual.initAuditDb(":memory:") };
});
vi.mock("node:fs", async (original) => {
  const actual = await original<typeof import("node:fs")>();
  const writeFileSync: typeof actual.writeFileSync = (file, data, options) => {
    if (String(file).endsWith("deepseek-stats.json")) world.dumped.push(JSON.parse(String(data)));
    else actual.writeFileSync(file, data, options);
  };
  return { ...actual, writeFileSync };
});

async function startProcess() {
  vi.resetModules();
  return {
    ...(await import("../../src/lib/health/fetch-failure-stats.js")),
    ...(await import("../../src/lib/health/structure-warnings.js")),
    ...(await import("../../src/lib/health/occurrence-fallback-stats.js")),
    ...(await import("../../src/lib/autofix/autofix-buffer.js")),
    ...(await import("../../src/lib/deepseek/deepseek-stats.js")),
    ...(await import("../../src/lib/rules/learned-rules.js")),
    ...(await import("../../src/lib/rules/rule-engine.js")),
    ...(await import("../../src/lib/price/price-runner.js")),
    ...(await import("../../src/lib/category/category-keyword-cache.js")),
    ...(await import("../../src/lib/category/category-fix-buffer.js")),
    ...(await import("../../src/lib/run/scrape-session-dedup.js")),
    ...(await import("../../src/lib/run/orchestrator.js")),
  };
}
let app: Awaited<ReturnType<typeof startProcess>>;

const READ_TABLES = ["date_format_rules", "price_patterns", "category_keywords"];
/** Reads all three learned-rule tables and says which of them the database was asked for. */
async function tablesReadAgain(): Promise<string[]> {
  const from = db.requests.length;
  await app.loadRules("nlb");
  await app.loadPricePatterns("nlb");
  await app.loadCategoryKeywords();
  return db.requests.slice(from).map((r) => r.table);
}

/** Puts one entry in every store, under a name that says who wrote it. */
async function writeEverywhere(name: string): Promise<void> {
  app.recordFetchFailure({ source: name, status: 403, url: `https://${name}.test/` });
  app.recordStructureWarning({ source: name, selector: ".card", detail: "gone" });
  app.recordTotalProcessed(1);
  app.recordDateAutoResolved({
    title: "t",
    source: name,
    time: "2027-01-09T12:00:00Z",
    ruleSaved: true,
  });
  app.tryRules([{ ...BROKEN_RULE, source: name } as DateFormatRule], "9/1/2027");
  db.fault = () => ({ error: { message: "statement timeout" } });
  await app.loadPricePatterns(name).catch(() => {});
  db.fault = undefined;
  app.recordDateCall(name);
  app.enqueueSuspicious({
    id: name,
    title: name,
    description: null,
    source: "nlb",
    category: ["others"],
    is_free: false,
  });
  app.recordOccurrenceFallback();
  await app.dedupedDeepSeekCall("nlb", name, async () => `answer of ${name}`);
  await tablesReadAgain();
}
const BROKEN_RULE = {
  id: "r",
  pattern_name: "broken",
  regex_pattern: "\\d",
  extract_logic: "return { unclosed:",
  priority: 5,
  is_active: true,
};

/** Who wrote what the next digest would report. Reading it empties all but the DeepSeek calls. */
async function takeWaiting() {
  world.batches = [];
  await app.flushAll();
  const autofix = app.drainAutoFix();
  return {
    fetchFailures: app.drainFetchFailures().map((f) => f.source),
    structureWarnings: app.drainStructureWarnings().map((w) => w.source),
    autofix: autofix.date.autoResolved.map((i) => i.source),
    totalProcessed: autofix.totalProcessed,
    ruleFailures: app.drainRuleFailures().map((f) => f.source),
    ruleReadFailures: app.drainRuleReadFailures().map((f) => f.source),
    categoryQueue: world.batches.flat(),
    deepseekCalls: Object.keys(app.getStats().date_calls_by_source),
  };
}
const waitingFrom = (...names: string[]) => ({
  fetchFailures: names,
  structureWarnings: names,
  autofix: names,
  totalProcessed: names.length,
  ruleFailures: names,
  ruleReadFailures: names,
  categoryQueue: names,
  deepseekCalls: names,
});

/** The same, read off a digest that went out. */
const reported = (digest: ScrapeDigest) => ({
  fetchFailures: digest.health?.fetchFailures?.map((f) => f.source),
  structureWarnings: digest.health?.structureWarnings?.map((w) => w.source),
  autofix: digest.date.autoResolved.map((i) => i.source),
  totalProcessed: digest.totalProcessed,
  ruleFailures: digest.health?.ruleFailures?.map((f) => f.source),
  ruleReadFailures: digest.health?.ruleReadFailures?.map((f) => f.source),
  categoryQueue: world.batches.flat(),
  deepseekCalls: Object.keys(digest.deepseek?.date_calls_by_source ?? {}),
});

/** Whether the stores that serve only one run still answer for `name`. */
async function stillServing(name: string) {
  return {
    deepseekAnswer: await app.dedupedDeepSeekCall("nlb", name, async () => "asked again"),
    fallbackHits: app.getOccurrenceFallbackHits(),
    tablesReadAgain: await tablesReadAgain(),
  };
}

let digests: ScrapeDigest[];
/** One source writes to every store; the others do nothing. */
const scrapeWrites = (name: string) => async (source: string) => {
  if (source === "nlb") await writeEverywhere(name);
};

beforeEach(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  vi.stubEnv("SKIP_DEEPSEEK", "");
  for (const level of ["log", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
  db.reset();
  digests = [];
  world.scrape = async () => {};
  world.cleanUp = async () => {};
  world.auditSweep = async () => {};
  world.send = async (digest) => void digests.push(digest);
  world.batches = [];
  world.dumped = [];
  app = await startProcess();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("runScrapers", () => {
  it("reports everything written before it and during it, once", async () => {
    await writeEverywhere("before");
    world.scrape = scrapeWrites("today");

    await app.runScrapers();

    expect(digests.map(reported)).toEqual([waitingFrom("before", "today")]);
    expect(await takeWaiting()).toEqual(waitingFrom());

    world.scrape = async () => {};
    await app.runScrapers();
    expect(reported(digests[1])).toEqual(waitingFrom());
  });

  it("empties the failure stores before the digest goes out, and the DeepSeek calls after", async () => {
    world.scrape = scrapeWrites("today");
    let whileSending: Awaited<ReturnType<typeof takeWaiting>> | undefined;
    world.send = async () => {
      whileSending = await takeWaiting();
    };

    await app.runScrapers();

    expect(whileSending).toEqual({ ...waitingFrom(), deepseekCalls: ["today"] });
    expect(Object.keys(app.getStats().date_calls_by_source)).toEqual([]);
  });

  it("starts without what served only the last run, which keeps it until then", async () => {
    world.scrape = scrapeWrites("first");
    await app.runScrapers();
    expect(digests[0].health?.occurrenceFallbackHits).toBe(1);
    expect(await stillServing("first")).toEqual({
      deepseekAnswer: "answer of first",
      fallbackHits: 1,
      tablesReadAgain: [],
    });

    let atTheStart: Awaited<ReturnType<typeof stillServing>> | undefined;
    world.scrape = async (source) => {
      if (source === "nlb") atTheStart = await stillServing("first");
    };
    await app.runScrapers();

    expect(atTheStart).toEqual({
      deepseekAnswer: "asked again",
      fallbackHits: 0,
      tablesReadAgain: READ_TABLES,
    });
    expect(digests[1].health?.occurrenceFallbackHits).toBe(0);
  });

  it("logs a rule that throws once per run", async () => {
    const lines = () =>
      vi.mocked(console.warn).mock.calls.filter(([l]) => /extract_logic FAILED/.test(l)).length;
    const twice = scrapeWrites("nlb");
    world.scrape = async (source) => {
      await twice(source);
      await twice(source);
    };
    await app.runScrapers();
    expect(lines()).toBe(1);
    await app.runScrapers();
    expect(lines()).toBe(2);
  });

  it("leaves everything for the next digest when it throws before its own", async () => {
    world.scrape = scrapeWrites("first");
    world.cleanUp = async () => {
      throw new Error("no database client");
    };
    await expect(app.runScrapers()).rejects.toThrow("no database client");
    expect(digests).toEqual([]);
    expect(world.batches).toEqual([]);

    world.scrape = scrapeWrites("second");
    world.cleanUp = async () => {};
    await app.runScrapers();

    expect(digests.map(reported)).toEqual([waitingFrom("first", "second")]);
    // Emptied at the start of the second run, as after a run that ended well.
    expect(digests[0].health?.occurrenceFallbackHits).toBe(1);
  });

  it("keeps only the DeepSeek calls for the next digest when the mail throws", async () => {
    world.scrape = scrapeWrites("first");
    world.send = async () => {
      throw new RangeError("Invalid string length");
    };
    await expect(app.runScrapers()).rejects.toThrow("Invalid string length");

    expect(await takeWaiting()).toEqual({ ...waitingFrom(), deepseekCalls: ["first"] });
  });

  it("goes on without a source whose run cannot be recorded", async () => {
    const ran: string[] = [];
    world.scrape = async (source) => {
      ran.push(source);
      if (source === "eventbrite") throw new Error("scraper_runs unreachable");
    };

    await expect(app.runScrapers()).resolves.toEqual({ failedSources: [] });
    expect(ran).toEqual(app.ALL_SOURCES.map((s) => s.source));
    expect(digests).toHaveLength(1);
  });
});

/** Stops where the real one does, so nothing after it runs. */
class Exit extends Error {}
const exits = () =>
  vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Exit(`exit ${code}`);
  });

describe("index.ts --source", () => {
  const argv = process.argv;
  afterEach(() => {
    process.argv = argv;
  });
  const start = async (sources: string) => {
    process.argv = ["node", "src/index.ts", "--source", sources];
    await import("../../src/index.js");
  };

  it("runs the named sources one after the other, up to a name it does not know", async () => {
    exits();
    const ran: string[] = [];
    world.scrape = async (source) => {
      ran.push(`${source} starts`);
      await new Promise((done) => setTimeout(done, 5));
      ran.push(`${source} ends`);
    };

    await expect(start("nlb, mandai,nope,luma")).rejects.toThrow("exit 1");

    expect(ran).toEqual(["nlb starts", "nlb ends", "mandai starts", "mandai ends"]);
    expect(console.error).toHaveBeenCalledWith(
      `Unknown source "nope". Valid: ${app.ALL_SOURCES.map((s) => s.source).join(", ")}`,
    );
  });

  it("empties nothing, sends no category batch and no digest", async () => {
    await writeEverywhere("before");
    world.scrape = scrapeWrites("today");

    await start("nlb,mandai");

    expect(digests).toEqual([]);
    expect(world.batches).toEqual([]);
    expect(await stillServing("before")).toEqual({
      deepseekAnswer: "answer of before",
      fallbackHits: 2,
      tablesReadAgain: [],
    });
    expect(await takeWaiting()).toEqual(waitingFrom("before", "today"));
  });

  it("stops at a source whose run cannot be recorded", async () => {
    const ran: string[] = [];
    world.scrape = async (source) => {
      ran.push(source);
      if (source === "nlb") throw new Error("scraper_runs unreachable");
    };

    await expect(start("nlb,mandai")).rejects.toThrow("scraper_runs unreachable");
    expect(ran).toEqual(["nlb"]);
  });
});

describe("audit.ts", () => {
  const argv = process.argv;
  afterEach(() => {
    process.argv = argv;
  });
  /** Runs its `main`, which ends the process itself. */
  const start = async (...args: string[]) => {
    process.argv = ["node", "src/audit.ts", ...args];
    vi.spyOn(process, "on").mockReturnThis();
    const exit = vi.spyOn(process, "exit").mockReturnValue(undefined as never);
    await import("../../src/audit.js");
    await vi.waitFor(() => expect(exit).toHaveBeenCalled());
    return exit.mock.calls[0][0];
  };

  it("empties nothing but the date rules, and sends no category batch and no digest", async () => {
    await writeEverywhere("before");
    world.scrape = scrapeWrites("today");

    expect(await start("--source", "nlb,mandai")).toBe(0);

    expect(digests).toEqual([]);
    expect(world.batches).toEqual([]);
    expect(await stillServing("before")).toEqual({
      deepseekAnswer: "answer of before",
      fallbackHits: 2,
      // Its validation reads them again after the scrape.
      tablesReadAgain: ["date_format_rules"],
    });
    expect(await takeWaiting()).toEqual(waitingFrom("before", "today"));
  });

  it("counts the DeepSeek calls it makes after the scrape with those of the scrape", async () => {
    world.scrape = async () => app.recordDateCall("nlb");
    world.auditSweep = async () => app.recordCategoryCall(5);

    expect(await start("--source", "nlb")).toBe(0);

    const counts = { date_calls_by_source: { nlb: 1 }, category_batches: 1, total_api_calls: 2 };
    expect(world.dumped).toMatchObject([counts]);
    expect(console.log).toHaveBeenCalledWith(
      "[audit] DeepSeek calls: 2 total (date: 1 across 1 sources, " +
        "category: 1 batches / 5 events, price: 0 across 0 sources)",
    );
  });

  it("runs every source at once, and goes on without one whose run cannot be recorded", async () => {
    const ran: string[] = [];
    let open = 0;
    let atOnce = 0;
    world.scrape = async (source) => {
      ran.push(source);
      atOnce = Math.max(atOnce, ++open);
      await new Promise((done) => setTimeout(done, 5));
      open--;
      if (source === "eventbrite") throw new Error("scraper_runs unreachable");
    };

    expect(await start()).toBe(0);

    expect(ran).toEqual(app.ALL_SOURCES.map((s) => s.source));
    expect(atOnce).toBe(ran.length);
  });
});

/** Module state that a run leaves alone, and why. */
const OUTLIVES_A_RUN: Record<string, string> = {
  "lib/audit/price-verify-io.ts": "scripts/audit-prices.ts fetches with it, no run does",
  "lib/category/categorize.ts": "patterns made from keywords that are in the code",
  "lib/dates/date-handler.ts": "a date handler that cannot be imported, reported once per process",
  "lib/dedup/one-event.ts": "what the title of a row says, held weakly by the row",
  "lib/deepseek/deepseek.ts": "when the last call went out, for the pause before the next",
};

it("knows every file with module state: a new store is emptied by run-sources.ts or listed here", () => {
  const src = fileURLToPath(new URL("../../src/", import.meta.url));
  const read = (file: string) => readFileSync(join(src, file), "utf8");
  const holdsState =
    /^(?:export )?(?:(?:let|var) |const [^=;]+=\s*(?:new (?:Weak)?(?:Map|Set)(?:<[^;]*?>)?\(\)|\[\]|\{\}|ruleTableReads\b))/m;
  const emptied = [
    ...read("lib/run/run-sources.ts").matchAll(/^import (?!type )[^;]*? from "(.+)\.js";/gm),
  ].map(([, path]) => `${join("lib/run", path)}.ts`);

  const stateful = readdirSync(src, { recursive: true, encoding: "utf8" })
    // The social generator and the one-off scripts take no part in a run.
    .filter((file) => file.endsWith(".ts") && !/^(?:social|scripts)\//.test(file))
    .filter((file) => holdsState.test(read(file)));

  expect(stateful.filter((file) => !emptied.includes(file)).sort()).toEqual(
    Object.keys(OUTLIVES_A_RUN),
  );
});
