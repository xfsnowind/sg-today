import { expect, it, vi } from "vitest";

/**
 * visitsg on the all-happenings page as served on 2026-12-22, cut to 10 of its
 * 43 cards, and the 5 venue pages those cards link to (Science Centre,
 * National Gallery, SISTIC, Eventbrite, LAMC). The run goes through the real
 * STB date parser, entity decoding and tag stripping, the venue JSON-LD lift
 * and the body price reader; DeepSeek is off, so a priceless card's prose
 * reaches `applyPriceAutoFix` and stays priceless. `__golden__/visitsg.json` is
 * the whole output.
 *
 * A date-only card starts and ends at SGT midnight (#261; it was UTC midnight,
 * 08:00 SGT). Only Lai Foong Moi gets a time, from its National Gallery page.
 *
 * Open defects this output shows, pinned as they are:
 * - #263: Christmas Wonderland and D23 Asia link to bare home pages, so both get
 *   source_id "" and upsert's batch dedupe keeps only the first.
 * - #260: "world-class rugby" puts HSBC SVNS in workshops.
 * - Bach Collegium Japan's SGD 1-17 is not a price: the SISTIC page shows none,
 *   and `extractBodyPrice` reads the RSC references "$1" and "$17" in the
 *   page's inline scripts as one (no ticket yet).
 */
const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/upsert.js", () => import("../helpers/upsert-capture.js"));

import { replayRecording, stableJson } from "../helpers/recorded-pages.js";
import { scrapeVisitSG } from "../../src/sources/stb.js";

it("turns the recorded listing and venue pages into these rows", async () => {
  const run = await replayRecording("visitsg", scrapeVisitSG);

  expect(run.unrecorded).toEqual([]);
  expect(run.events).toHaveLength(10);
  await expect(stableJson(run)).toMatchFileSnapshot("./__golden__/visitsg.json");
});
