import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/autofix/inline-autofix.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
  applyPriceAutoFix: vi.fn().mockResolvedValue(undefined),
  applyOccurrenceAutoFix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/deepseek/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: vi.fn().mockResolvedValue(null),
  putCachedDeepSeekDate: vi.fn().mockResolvedValue(undefined),
  hashRawText: (s: string, t: string) => `${s}:${t}`,
  CACHE_TTL_DAYS: 30,
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import type { ScraperEvent } from "@sg-today/types";
import { enrichWithDetailTimes, generateSisticOccurrences } from "../../src/sources/sistic.js";
import { sisticRows } from "../helpers/sistic-rows.js";

// Wheels on the Bus (lite_fctwheels26): one line per show day (#133).
const NOTES =
  "<p>Sat, 01 Aug 2026: 9.30AM, 11.30AM &amp; 2.30PM<br>Sun, 02 Aug 2026: 9.30AM, 11.30AM &amp; 2.30PM<br>Wed, 05 Aug 2026: 11.30AM<br>Thu, 06 Aug 2026: 9.30AM<br>Fri, 07 Aug 2026: 9.30AM<br>Sat, 08 Aug 2026: 9.30AM, 11.30AM &amp; 2.30PM<br>Sun, 09 Aug 2026: 9.30AM, 11.30AM &amp; 2.30PM</p>";
const EVENT_DATE = "Sat, 01 Aug - Sun, 09 Aug 2026";

describe("SISTIC dated session notes: start_time is the first show", () => {
  beforeEach(() => {
    // Monday 27 Jul 2026, 10:00 SGT, a week before the run opens.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-27T02:00:00.000Z"));
    mockFetch.mockImplementation(async (url: string) =>
      String(url).includes("/api/event-detail")
        ? {
            ok: true,
            json: async () => ({
              event_date: EVENT_DATE,
              event_date_notes: NOTES,
              publish_end_date_time: null,
            }),
          }
        : { ok: false, status: 404 },
    );
  });
  afterEach(() => vi.useRealTimers());

  it("stores the 9.30am show on 1 Aug, the same as the first occurrence", async () => {
    const inserts: ScraperEvent[] = [
      {
        title: "Wheels on the Bus",
        start_time: "2026-08-01T00:00:00.000Z",
        end_time: "2026-08-09T00:00:00.000Z",
        category: ["family"],
        is_free: false,
        source: "sistic",
        source_id: "lite_fctwheels26",
        raw_date_text: EVENT_DATE,
      },
    ];

    await enrichWithDetailTimes(sisticRows(inserts));
    await generateSisticOccurrences(sisticRows(inserts));

    const first = inserts[0]._pendingOccurrences?.[0];
    expect(first).toMatchObject({ date: "2026-08-01", start_time: "09:30" });
    expect(inserts[0].start_time).toBe("2026-08-01T09:30:00+08:00");
  });
});
