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
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
const notFound = () => new Response("Not Found", { status: 404 });
let answer: (url: string) => Response = notFound;
vi.stubGlobal("fetch", async (url: string | URL) => answer(String(url)));

const { ALL_SOURCES } = await import("../../src/lib/run/orchestrator.js");
const { KNOWN_EMPTY_SOURCES } = await import("../../src/lib/health/zero-streaks.js");
const { drainFetchFailures, resetFetchFailures } =
  await import("../../src/lib/health/fetch-failure-stats.js");
const { drainStructureWarnings, resetStructureWarnings } =
  await import("../../src/lib/health/structure-warnings.js");

beforeEach(() => {
  answer = notFound;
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
      expect(text).not.toContain("Re-read the live listing");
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

const scrape = (source: string) => ALL_SOURCES.find((s) => s.source === source)!.fn;

describe("a source that asks more than one address", () => {
  it.each([
    ["sportshub", ["things-to-do/events.html", "thekallang.com.sg/events"]],
    ["sentosa", ["sitemap.xml", "v1/eventlisting", "things-to-do/events/"]],
  ])("%s: names every address that answered 404", async (source, addresses) => {
    const { text } = await digestOf(source, scrape(source), 1);

    const lines = text.split("\n").filter((l) => l.includes("a page of the listing is missing"));
    for (const address of addresses) {
      expect(lines.filter((l) => l.includes(`${address} `))).toHaveLength(1);
    }
  });

  // The old /events address of The Kallang is asked only when the listing gave nothing.
  it.each([
    [
      "a listing the parser cannot read",
      () => new Response("<html><body>new markup</body></html>"),
      "another could not be read",
    ],
    ["a blocked listing", () => new Response("", { status: 403 }), "being refused"],
  ])("sportshub: a 404 on the fallback does not hide %s", async (_name, listing, reason) => {
    answer = (url) => (url.endsWith("events.html") ? listing() : notFound());

    const { text } = await digestOf("sportshub", scrape("sportshub"), 3);

    const dry = text.split("\n").find((l) => l.includes("0 events for 3 days running"));
    expect(dry).toContain(reason);
  });

  it("onepa: tells a missing token address from a missing listing", async () => {
    const token = await digestOf("onepa", scrape("onepa"), 1);
    expect(token.text).toMatch(/\(the token request to \S+ answered HTTP 404\)/);

    answer = (url) => (url.includes("token") ? Response.json({ access_token: "t" }) : notFound());
    const listing = await digestOf("onepa", scrape("onepa"), 1);
    expect(listing.subject).toContain("ACTION REQUIRED");
    expect(listing.text).toContain("a page of the listing is missing");
    expect(listing.text).not.toContain("the token request");
  });
});
