/**
 * Which rows the Eventbrite ToS purge hard-DELETEs from `events`.
 *
 * `cleanup-eventbrite.test.ts` pins the purge's count and its failed delete on
 * a chain stub that ignores filters. Here the delete runs against the shared
 * PostgREST fake, so the rows left behind show what it targets: Eventbrite
 * rows that ended before now, and nothing else.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { purgePastEventbriteEvents } from "../../src/lib/store/cleanup-eventbrite.js";

const NOW = "2026-12-22T04:00:00.000Z";

const row = (id: string, source: string, end_time: string | null) => ({
  id,
  source,
  end_time,
  status: "active",
});

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(NOW), toFake: ["Date"] });
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("purgePastEventbriteEvents", () => {
  it("deletes only Eventbrite rows that ended before now", async () => {
    db.reset({
      events: [
        row("eb-ended", "eventbrite", "2026-12-21T12:00:00.000Z"),
        row("eb-ended-a-second-ago", "eventbrite", "2026-12-22T03:59:59.000Z"),
        row("eb-ends-now", "eventbrite", NOW),
        row("eb-upcoming", "eventbrite", "2026-12-23T12:00:00.000Z"),
        row("eb-no-end", "eventbrite", null),
        row("sistic-ended", "sistic", "2026-12-21T12:00:00.000Z"),
        row("luma-ended", "luma", "2025-01-01T00:00:00.000Z"),
      ],
    });

    const result = await purgePastEventbriteEvents();

    expect(result).toEqual({ deleted: 2, failures: [] });
    expect(db.rows("events").map((r) => r.id)).toEqual([
      "eb-ends-now",
      "eb-upcoming",
      "eb-no-end",
      "sistic-ended",
      "luma-ended",
    ]);
  });

  it("deletes nothing when no Eventbrite row has ended", async () => {
    db.reset({
      events: [
        row("eb-upcoming", "eventbrite", "2026-12-23T12:00:00.000Z"),
        row("nlb-ended", "nlb", "2026-12-01T00:00:00.000Z"),
      ],
    });

    expect(await purgePastEventbriteEvents()).toEqual({ deleted: 0, failures: [] });
    expect(db.rows("events").map((r) => r.id)).toEqual(["eb-upcoming", "nlb-ended"]);
  });
});
