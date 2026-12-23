import { expect, it, vi } from "vitest";

/**
 * sentosa as it answered on 2026-12-22: the eventlisting API refused both
 * month requests (HTTP 200, success:false), so the run fell back to the events
 * page's `__JSS_STATE__`, which embeds the first 9 of 49 events. The recording
 * keeps both refusals and the page (its state trimmed to the components the
 * source reads; see the manifest's note). The run goes through the real
 * `parseSentosaDate` and HTML stripping. `__golden__/sentosa.json` is the
 * whole output, the two fetch failures and the truncation warning included.
 */
const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { replayRecording, stableJson } from "../helpers/recorded-pages.js";
import { scrapeSentosa } from "../../src/sources/sentosa.js";

it("turns the recorded API refusals and the fallback page into these rows", async () => {
  const run = await replayRecording("sentosa", scrapeSentosa);

  expect(run.unrecorded).toEqual([]);
  expect(run.events).toHaveLength(9);
  await expect(stableJson(run)).toMatchFileSnapshot("./__golden__/sentosa.json");
});
