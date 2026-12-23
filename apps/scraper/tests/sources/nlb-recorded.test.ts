import { expect, it, vi } from "vitest";

/**
 * nlb on the EventFilter API as it answered on 2026-12-22: this month's and
 * next month's first page, four events of different types each. The run goes
 * through the real description stripping and categorisation; only the database
 * and the write are faked. `__golden__/nlb.json` is the whole output.
 */
const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { replayRecording, stableJson } from "../helpers/recorded-pages.js";
import { scrapeNLB } from "../../src/sources/nlb.js";

it("turns the recorded EventFilter pages into these rows", async () => {
  const run = await replayRecording("nlb", scrapeNLB);

  expect(run.unrecorded).toEqual([]);
  expect(run.events).toHaveLength(8);
  await expect(stableJson(run)).toMatchFileSnapshot("./__golden__/nlb.json");
});
