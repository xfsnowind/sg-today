/**
 * `runScraper` with the real supabase-js and a database that does not answer as it should.
 *
 * `runSources` leaves a source out of the digest and of the failed ones when `runScraper`
 * rejects. It does not reject because supabase-js turns every failure into `{ error }`.
 * That is a fact about the installed version, so it is tested here and not mocked.
 */
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({ answer: async (): Promise<Response> => new Response() }));
vi.mock("../src/lib/store/supabase.js", () => ({
  supabase: createClient("http://database.test", "key", {
    auth: { persistSession: false },
    global: { fetch: () => database.answer() },
  }),
}));

import { runScraper } from "../src/runner.js";

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const WAYS: [string, () => Promise<Response>, string][] = [
  ["cannot be reached", () => Promise.reject(new TypeError("fetch failed")), "fetch failed"],
  ["answers 502 with no body", async () => new Response(null, { status: 502 }), "HTTP 502"],
  ["answers with a web page", async () => new Response("<html>"), "not valid JSON"],
];

it.each(WAYS)("resolves and says why when the database %s", async (_way, answer, why) => {
  database.answer = answer;

  await expect(
    runScraper("nlb", async () => ({ found: 5, created: 2, updated: 3 })),
  ).resolves.toEqual({
    source: "nlb",
    status: "success",
    found: 5,
    notRecorded: expect.stringContaining(why),
  });
  await expect(
    runScraper("nlb", async () => {
      throw new Error("site down");
    }),
  ).resolves.toEqual({
    source: "nlb",
    status: "failed",
    found: 0,
    notRecorded: expect.stringContaining(why),
  });
});

it.each(WAYS)(
  "resolves when only the update meets a database that %s",
  async (_way, answer, why) => {
    let requests = 0;
    database.answer = async () => (++requests === 1 ? Response.json({ id: "run-1" }) : answer());

    await expect(
      runScraper("nlb", async () => {
        throw new Error("site down");
      }),
    ).resolves.toMatchObject({ status: "failed", notRecorded: expect.stringContaining(why) });
    expect(requests).toBe(2);
  },
);
