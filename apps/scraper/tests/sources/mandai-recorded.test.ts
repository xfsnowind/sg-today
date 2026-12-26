import { expect, it, vi } from "vitest";

/**
 * mandai on its events listing as served on 2026-12-22 (the `<li
 * class="card-item">` template), cut to 9 of its 16 cards. The run goes
 * through the real card parser, `parseMandaiDateLabels`, the event filter
 * (which keeps 4 of the 9), the price readers and the occurrence path.
 * DeepSeek is off, so a priceless card's prose reaches `applyPriceAutoFix`
 * and stays priceless. `__golden__/mandai.json` is the whole output.
 */
const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { replayRecording, stableJson } from "../helpers/recorded-pages.js";
import { scrapeMandai } from "../../src/sources/mandai.js";

it("turns the recorded listing into these rows", async () => {
  const run = await replayRecording("mandai", scrapeMandai);

  expect(run.unrecorded).toEqual([]);
  expect(run.events).toHaveLength(4);
  await expect(stableJson(run)).toMatchFileSnapshot("./__golden__/mandai.json");
});
