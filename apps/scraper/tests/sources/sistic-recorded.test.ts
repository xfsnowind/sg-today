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
 * Open defect this output shows, pinned as it is:
 * - #272: every row carries `review_status: null`.
 *
 * #267 is fixed here. `event_date` has the year of the END only, and the
 * start's weekday gives its own; each is the listing's `start_date`:
 * - Live at Cool Cats, from Thu 04 Dec 2025, and The Capitol Jazz Club, from
 *   Fri 06 Feb 2026, had no session: read in 2027 they began after they ended.
 * - Learn & Taste, from Mon 05 Jan 2026, had its first session on 5 Jan 2027.
 * - Heritage in a Cup, from Sat 06 Sep 2025, keeps the sessions it had ahead.
 */
const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { replayRecording, stableJson } from "../helpers/recorded-pages.js";
import { scrapeSistic } from "../../src/sources/sistic.js";

it("turns the recorded listing page and event details into these rows", async () => {
  const run = await replayRecording("sistic", scrapeSistic);

  expect(run.unrecorded).toEqual([]);
  expect(run.events).toHaveLength(7);
  await expect(stableJson(run)).toMatchFileSnapshot("./__golden__/sistic.json");
});
