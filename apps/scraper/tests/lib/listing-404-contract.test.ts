import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHealthDigest } from "./render-digest.js";

/**
 * What the digest says when a source's listing answers 404 (#504). A 404 on a page
 * the listing names is an event upstream withdrew, and needs nobody. On the listing
 * itself it means the listing has moved: the fix is the address. Sent to the parser,
 * or told that no action is needed, the operator looks in the wrong place.
 *
 * Every request answers 404 here, over every source the daily run scrapes. A source
 * that throws is reported as failed, which is another way to say it on day 1.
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
vi.mock("../../src/lib/supabase.js", () => ({ supabase: db.client }));
vi.stubGlobal("fetch", async () => new Response("Not Found", { status: 404 }));

const { ALL_SOURCES } = await import("../../src/lib/orchestrator.js");
const { KNOWN_EMPTY_SOURCES } = await import("../../src/lib/zero-streaks.js");
const { drainFetchFailures, resetFetchFailures } =
  await import("../../src/lib/fetch-failure-stats.js");
const { drainStructureWarnings, resetStructureWarnings } =
  await import("../../src/lib/structure-warnings.js");

beforeEach(() => {
  db.reset();
  resetFetchFailures();
  resetStructureWarnings();
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** The digest after a run of one source in which every request answered 404. */
async function digestOf(source: string, fn: () => Promise<unknown>, daysDry: number) {
  let threw = false;
  await fn().catch(() => (threw = true));
  const digest = await renderHealthDigest({
    failedSources: threw ? [source] : [],
    zeroFoundSources: threw ? [] : [source],
    zeroStreaks: { [source]: daysDry },
    fetchFailures: drainFetchFailures(),
    structureWarnings: drainStructureWarnings(),
  });
  return { threw, ...digest };
}

const scraped = ALL_SOURCES.filter((s) => !KNOWN_EMPTY_SOURCES.has(s.source));

describe.each([1, 3])("a listing that answers 404, dry for %i day(s)", (daysDry) => {
  it.each(scraped.map((s) => [s.source, s.fn] as const))(
    "%s: the digest asks for action on the listing's address",
    async (source, fn) => {
      const { threw, subject, text } = await digestOf(source, fn, daysDry);

      expect(subject).toContain("ACTION REQUIRED");
      expect(text).not.toContain("the markup has probably changed");
      expect(text).not.toContain("may be a quiet day");
      expect(text).not.toContain("not live");
      if (!threw) {
        expect(text).toMatch(
          new RegExp(`- ${source}: a page of the listing is missing .*HTTP 404`),
        );
        expect(text).toContain("check whether the listing has moved");
      }
    },
  );
});
