import { expect, it, vi } from "vitest";

/**
 * natgallery on the National Gallery's sitemap and event pages as served on
 * 2026-12-22: the sitemap cut to 8 entries (6 event pages of every kind the URL
 * filter keeps, a room-sheet page and the home page, which it drops) and the 6
 * event pages. The run goes through the real sitemap filter, JSON-LD reader,
 * "When:" and ticket blocks and occurrence generator.
 * `__golden__/natgallery.json` is the whole output.
 */
const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { replayRecording, stableJson } from "../helpers/recorded-pages.js";
import { scrapeNatGallery } from "../../src/sources/national-gallery.js";

it("turns the recorded sitemap and event pages into these rows", async () => {
  const run = await replayRecording("natgallery", scrapeNatGallery);

  expect(run.unrecorded).toEqual([]);
  expect(run.events).toHaveLength(5);
  await expect(stableJson(run)).toMatchFileSnapshot("./__golden__/natgallery.json");
});
