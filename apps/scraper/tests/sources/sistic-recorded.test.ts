import { expect, it, vi } from "vitest";

/**
 * sistic on its events API as it answered on 2026-12-22: the first listing page
 * cut to 8 entries (total_records set to match, so the walk stops there) and
 * those entries' event-detail responses. The run goes through the real date
 * pipeline (`extractDateTime` with no DB rules, the SISTIC handler,
 * `parseDateField`), the detail time enrichment, the public price floor
 * passes, the occurrence generator and the expired filter (ArtScience
 * Museum's 28 Dec 2025 entry is dropped). DeepSeek is off: the dated session
 * notes path needs a key, and `applyDateAutoFix` returns without a call.
 * `__golden__/sistic.json` is the whole output.
 *
 * Open defects this output shows, pinned as they are:
 * - #272: every row carries `review_status: null`.
 * - A start day whose written WEEKDAY belongs to an earlier year, while its
 *   month does not cross New Year, is still read in the end's year: Heritage
 *   in a Cup runs from Sat 06 Sep 2025 and is read as 2026-09-06, a Sunday;
 *   Learn & Taste from Mon 05 Jan 2026 is read as 2027-01-05, a Tuesday.
 *   #267's rule cannot see these — only the weekday gives the year away, and
 *   SISTIC's weekdays are not reliable enough to act on without their own
 *   audit (Live at Cool Cats writes "Thu, 04 Dec" for a Friday run).
 *
 * #267 is fixed here: Live at Cool Cats ("Thu, 04 Dec - Sat, 30 Jan 2027")
 * and The Capitol Jazz Club ("Fri, 06 Feb - Fri, 29 Jan 2027") used to get
 * no occurrence at all, because the start took the END's year and landed
 * after it.
 */
const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/upsert.js", () => import("../helpers/upsert-capture.js"));

import { replayRecording, stableJson } from "../helpers/recorded-pages.js";
import { scrapeSistic } from "../../src/sources/sistic.js";

it("turns the recorded listing page and event details into these rows", async () => {
  const run = await replayRecording("sistic", scrapeSistic);

  expect(run.unrecorded).toEqual([]);
  expect(run.events).toHaveLength(7);
  await expect(stableJson(run)).toMatchFileSnapshot("./__golden__/sistic.json");
});
