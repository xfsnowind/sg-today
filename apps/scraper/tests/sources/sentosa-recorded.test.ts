import { expect, it, vi } from "vitest";

/**
 * sentosa as it answered on two days, through the real date, text and HTML code. Each
 * golden is the whole output of a run: rows, requests, fetch failures and warnings.
 *
 * `sentosa`, 2026-12-25: the sitemap cut to 7 event pages, those pages, and the events
 * page, asked for the number it lists. It lists 51 and the cut sitemap has 6 that are not
 * over, so the golden holds the warning that the sitemap misses some, and the abandoned-row
 * check is skipped.
 *
 * `sentosa-fallback`, 2026-12-22: the eventlisting API refused both month requests (HTTP
 * 200, success:false), and the events page embeds the first 9 of 49 events. The run did not
 * ask for the sitemap then. The replay answers 404 for it, and that sends the run this way.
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

it("turns the recorded event pages into these rows", async () => {
  const run = await replayRecording("sentosa", scrapeSentosa);

  expect(run.unrecorded).toEqual([]);
  // The seventh page is of an event of 2025.
  expect(run.events).toHaveLength(6);
  await expect(stableJson(run)).toMatchFileSnapshot("./__golden__/sentosa.json");
});

it("turns the recorded API refusals and the fallback page into these rows", async () => {
  const run = await replayRecording("sentosa-fallback", scrapeSentosa);

  expect(run.unrecorded).toEqual(["GET https://www.sentosa.com.sg/sitemap.xml"]);
  expect(run.events).toHaveLength(9);
  await expect(stableJson(run)).toMatchFileSnapshot("./__golden__/sentosa-fallback.json");
});
