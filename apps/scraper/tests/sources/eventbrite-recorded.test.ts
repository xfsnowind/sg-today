import { expect, it, vi } from "vitest";

/**
 * eventbrite on its API as it answered on 2026-12-22: both searches' first page
 * (8 chosen results of the place search, 2 more from the keyword search, the
 * continuation dropped) and the media and event/ticket-class responses the run
 * asks for those 10. The run goes through the real Singapore filter, time
 * zone handling, image pick, ticket-class price recovery and occurrence path.
 * The key is replaced (`eb_test_key`) and is not part of any recorded request:
 * the replay drops `token` from every URL. `__golden__/eventbrite.json` is the
 * whole output.
 */
const db = await vi.hoisted(async () => {
  // eventbrite reads its key at import.
  vi.stubEnv("EVENTBRITE_API_KEY", "eb_test_key");
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { replayRecording, stableJson } from "../helpers/recorded-pages.js";
import { scrapeEventbrite } from "../../src/sources/eventbrite.js";

it("turns the recorded searches, media and ticket classes into these rows", async () => {
  const run = await replayRecording("eventbrite", scrapeEventbrite);

  expect(run.unrecorded).toEqual([]);
  expect(run.events).toHaveLength(10);
  await expect(stableJson(run)).toMatchFileSnapshot("./__golden__/eventbrite.json");
});
