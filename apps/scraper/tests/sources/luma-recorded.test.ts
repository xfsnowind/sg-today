import { expect, it, vi } from "vitest";

/**
 * luma on luma.com/singapore and its 12 category pages as served on
 * 2026-12-22, cut to 16 events (4 popular, then each category's first event no
 * earlier page had), and those events' detail pages (JSON-LD only). The run
 * goes through the real normalisation, Singapore filter, detail JSON-LD
 * correction and occurrence path. Cut that short, no listing reaches its SSR
 * page size, so the live run's "listing truncated" lines are not in the golden
 * (luma.test.ts covers them). `__golden__/luma.json` is the whole output.
 */
const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { replayRecording, stableJson } from "../helpers/recorded-pages.js";
import { scrapeLuma } from "../../src/sources/luma.js";

it("turns the recorded listing, category and detail pages into these rows", async () => {
  const run = await replayRecording("luma", scrapeLuma);

  expect(run.unrecorded).toEqual([]);
  // One of the 16 collects names for a workshop without a date (#891).
  expect(run.events).toHaveLength(15);
  await expect(stableJson(run)).toMatchFileSnapshot("./__golden__/luma.json");
});
