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
 * NYE at Canopy Changi Village has the start, end and ticket price of its
 * Eventbrite page, whose JSON-LD event is a `SocialEvent` (#448).
 *
 * Open defect this output shows, pinned as it is:
 * - #261: a date-only card starts at UTC midnight (08:00 SGT).
 *
 * Christmas Wonderland and D23 Asia link to bare home pages, so their ids name
 * the site (#263).
 *
 * Bach Collegium Japan has no price: the SISTIC page shows none, only the RSC
 * references "$1" and "$17" in its inline scripts (#345).
 *
 * Open defect this output also shows: Lai Foong Moi: Crossings is 0 although
 * the National Gallery page sells a ticket. Its free-admission sentence names
 * five groups and ends with "and their caregiver", so #449 leaves it as it is.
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
