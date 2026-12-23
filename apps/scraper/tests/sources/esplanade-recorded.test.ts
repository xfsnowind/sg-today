import { expect, it, vi } from "vitest";

/**
 * esplanade on its sitemap and rebuilt (Next.js) event pages as served on
 * 2026-12-22: the sitemap cut to 8 entries (6 event pages, plain and festival,
 * December 2026 and 2027; a 2025 page and the Visit page, which the filter
 * drops) and the 6 event pages. The run goes through the live `__NEXT_DATA__`
 * path (`extractEsplanadeNextData`), the price reader and the occurrence
 * path, not the legacy JSON-LD fallback esplanade.test.ts drives.
 * `__golden__/esplanade.json` is the whole output.
 */
const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { replayRecording, stableJson } from "../helpers/recorded-pages.js";
import { scrapeEsplanade } from "../../src/sources/esplanade.js";

it("turns the recorded sitemap and event pages into these rows", async () => {
  const run = await replayRecording("esplanade", scrapeEsplanade);

  expect(run.unrecorded).toEqual([]);
  expect(run.events).toHaveLength(6);
  await expect(stableJson(run)).toMatchFileSnapshot("./__golden__/esplanade.json");
});
