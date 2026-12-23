import { expect, it, vi } from "vitest";

/**
 * meetup on its gql-ext API as it answered on 2026-12-22: the recommendedEvents
 * first page cut to 6 nodes (hasNextPage set false), and the one online
 * event's page, which the run reads for its JSON-LD time zone. The run goes
 * through the real time zone handling, price-from-text reader and occurrence
 * path. `__golden__/meetup.json` is the whole output.
 *
 * Lounge Asia's Singapore social is listed at +10:00 (its group's time zone),
 * and its row keeps that offset: the open "Meetup AEST group time zone" lead
 * (batch 2026-11-29 follow-ups), pinned as it is.
 */
const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { replayRecording, stableJson } from "../helpers/recorded-pages.js";
import { scrapeMeetup } from "../../src/sources/meetup.js";

it("turns the recorded GraphQL page and online event page into these rows", async () => {
  const run = await replayRecording("meetup", scrapeMeetup);

  expect(run.unrecorded).toEqual([]);
  expect(run.events).toHaveLength(6);
  await expect(stableJson(run)).toMatchFileSnapshot("./__golden__/meetup.json");
});
