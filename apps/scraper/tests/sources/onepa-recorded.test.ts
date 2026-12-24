import { expect, it, vi } from "vitest";

/**
 * onepa on its carousel API as it answered on 2026-12-22: the anonymous token
 * (its value replaced; the source sends it only as a Bearer header) and the
 * first 6 of its 39 listing pages, as if they were all, cut to at most 2 items
 * each of a category/free/cancelled kind no earlier page kept. The run goes through the
 * real SGT slot rewrite, HTML stripping and categorisation.
 * `__golden__/onepa.json` is the whole output.
 *
 * #272, open: every row carries `review_status: null`, which the upsert writes
 * over an operator's confirmation. Pinned as it is.
 */
const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { replayRecording, stableJson } from "../helpers/recorded-pages.js";
import { scrapeOnePA } from "../../src/sources/onepa.js";

it("turns the recorded token and listing pages into these rows", async () => {
  const run = await replayRecording("onepa", scrapeOnePA);

  expect(run.unrecorded).toEqual([]);
  expect(run.events).toHaveLength(12);
  await expect(stableJson(run)).toMatchFileSnapshot("./__golden__/onepa.json");
});
