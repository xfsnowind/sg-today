import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The fetch-failure contract over every source the daily run scrapes: when a
 * request answers 500 or throws, the source throws (the run records it as
 * failed) or calls `recordFetchFailure` under its own name (the digest lists
 * it). Neither, and a blocked site reads as a quiet day, which is how four
 * sources sat dry for 39 to 60 days in 2026-08 (CLAUDE.md, rule 2; #71).
 *
 * Every source holds it today. `TODAY` records which of the two each one
 * does, so a reshaped source (SSRC-01 in #69) keeps its outcome and a new
 * source needs a row. Every request fails here, the first one included; the
 * PostgREST fake stands in for the database and nothing reaches the network.
 */

vi.hoisted(() => {
  // eventbrite reads its key at import, and refuses to run without one.
  vi.stubEnv("EVENTBRITE_API_KEY", "eb_test_key");
  vi.stubEnv("DEEPSEEK_API_KEY", "");
});

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

const net = vi.hoisted(() => ({ urls: [] as string[], answer: (): Response => new Response() }));
vi.stubGlobal("fetch", async (input: unknown) => {
  net.urls.push(String(input instanceof Request ? input.url : input));
  return net.answer();
});

const { ALL_SOURCES } = await import("../../src/lib/run/orchestrator.js");
const { scrapeNatGallery } = await import("../../src/sources/national-gallery.js");
const { KNOWN_EMPTY_SOURCES } = await import("../../src/lib/health/zero-streaks.js");
const { drainFetchFailures, resetFetchFailures } =
  await import("../../src/lib/health/fetch-failure-stats.js");

type Outcome = "throws" | "records" | "throws and records";

const MODES = {
  "HTTP 500": {
    answer: () => new Response("Internal Server Error", { status: 500 }),
    recorded: { status: 500, error: undefined },
  },
  "a network error": {
    answer: () => {
      throw new TypeError("fetch failed");
    },
    recorded: { status: undefined, error: "fetch failed" },
  },
} as const;
type Mode = keyof typeof MODES;

/** What each source does today when every request fails. */
const TODAY: Record<string, Record<Mode, Outcome>> = {
  eventbrite: { "HTTP 500": "throws", "a network error": "throws" },
  sistic: { "HTTP 500": "records", "a network error": "records" },
  onepa: { "HTTP 500": "records", "a network error": "records" },
  luma: { "HTTP 500": "throws", "a network error": "throws" },
  visitsg: { "HTTP 500": "records", "a network error": "records" },
  gbtb: { "HTTP 500": "records", "a network error": "records" },
  natgallery: { "HTTP 500": "throws and records", "a network error": "throws and records" },
  sentosa: { "HTTP 500": "records", "a network error": "records" },
  nparks: { "HTTP 500": "records", "a network error": "records" },
  sportshub: { "HTTP 500": "records", "a network error": "records" },
  esplanade: { "HTTP 500": "records", "a network error": "records" },
  nlb: { "HTTP 500": "records", "a network error": "records" },
  mandai: { "HTTP 500": "throws", "a network error": "throws" },
  meetup: { "HTTP 500": "throws", "a network error": "throws" },
};

beforeEach(() => {
  db.reset();
  resetFetchFailures();
  net.urls.length = 0;
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function run(fn: () => Promise<unknown>, mode: Mode) {
  net.answer = MODES[mode].answer;
  let threw = false;
  try {
    await fn();
  } catch {
    threw = true;
  }
  return { threw, failures: drainFetchFailures(), requests: net.urls.length };
}

const scraped = ALL_SOURCES.filter((s) => !KNOWN_EMPTY_SOURCES.has(s.source));

describe.each(Object.keys(MODES) as Mode[])("every request fails with %s", (mode) => {
  // natgallery waits out a refusal before it gives up; a test does not.
  const noWait = () => scrapeNatGallery({ sleep: async () => {} });
  it.each(scraped.map((s) => [s.source, s.source === "natgallery" ? noWait : s.fn] as const))(
    "%s throws or records the failure under its own name",
    async (source, fn) => {
      const { threw, failures, requests } = await run(fn, mode);
      expect(requests).toBeGreaterThan(0);
      expect(threw || failures.length > 0).toBe(true);
      for (const f of failures) {
        expect({ source: f.source, status: f.status, error: f.error }).toEqual({
          source,
          ...MODES[mode].recorded,
        });
      }

      const outcome: Outcome =
        threw && failures.length > 0 ? "throws and records" : threw ? "throws" : "records";
      expect(TODAY[source]?.[mode], `${source}'s outcome in TODAY (a new source adds a row)`).toBe(
        outcome,
      );
    },
  );
});

describe("the sources the contract does not apply to", () => {
  it("a known-empty source makes no request at all", async () => {
    const empty = ALL_SOURCES.filter((s) => KNOWN_EMPTY_SOURCES.has(s.source));
    expect(empty.map((s) => s.source)).toEqual(["activesg"]);
    for (const s of empty) {
      expect(await run(s.fn, "HTTP 500")).toEqual({ threw: false, failures: [], requests: 0 });
    }
  });

  it("TODAY names only sources the run scrapes", () => {
    expect(Object.keys(TODAY).sort()).toEqual(scraped.map((s) => s.source).sort());
  });
});
