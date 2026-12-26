import { expect, it, vi } from "vitest";

/**
 * nparks on the EventList pages and event-detail pages as served on
 * 2026-12-22: the first 5 of its 17 pages, as if they were all, 2 cards each
 * of type/cost pills no earlier page had, and their detail pages. The run goes
 * through the real date pipeline (`extractDateTime` with no DB rules, then the
 * nparks handler) and the detail-page price reader; DeepSeek is off, so
 * `applyDateAutoFix` leaves a row as the pipeline left it.
 * `__golden__/nparks.json` is the whole output.
 */
const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { replayRecording, stableJson } from "../helpers/recorded-pages.js";
import { scrapeNParks } from "../../src/sources/nparks.js";

it("turns the recorded EventList and detail pages into these rows", async () => {
  const run = await replayRecording("nparks", scrapeNParks);

  expect(run.unrecorded).toEqual([]);
  expect(run.events).toHaveLength(10);
  await expect(stableJson(run)).toMatchFileSnapshot("./__golden__/nparks.json");
});
