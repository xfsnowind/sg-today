/**
 * #285: two sources take a DeepSeek date answer straight from
 * `callDeepSeekWithFailure`, not through processAutoFix, and join its fields
 * into an ISO string with no format check:
 *
 *  - sistic.ts `fetchDetailTime` builds `${start_date}T${start_time}:00+08:00`
 *    for the cache, and returns `start: "7pm"`, which `enrichWithDetailTimes`
 *    writes onto the event as `2027-01-10T7pm:00+08:00`.
 *  - eventbrite.ts wraps the same string in `new Date(...).toISOString()`,
 *    which throws a RangeError. The bare `catch {}` around the block swallowed
 *    it: the call log still said `resolved`, nothing was applied or cached, and
 *    when only the end was malformed the start had already been overwritten.
 *
 * DeepSeek is reached through the stubbed global fetch, not a mocked module,
 * so these pin the check at the shared boundary (deepseek.ts). The keys set
 * below are fakes; no request leaves the process.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DateTime } from "luxon";

vi.hoisted(() => {
  process.env.EVENTBRITE_API_KEY = "fake-eventbrite-285";
});

const { mockGetCachedDate, mockPutCachedDate, mockRecordCallDetail } = vi.hoisted(() => ({
  mockGetCachedDate: vi.fn(),
  mockPutCachedDate: vi.fn(),
  mockRecordCallDetail: vi.fn(),
}));

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/autofix/date-backstop.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/deepseek/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: mockGetCachedDate,
  putCachedDeepSeekDate: mockPutCachedDate,
  hashRawText: (s: string, t: string) => `${s}:${t}`,
  CACHE_TTL_DAYS: 30,
}));
vi.mock("../../src/lib/deepseek/deepseek-stats.js", () => ({
  recordDateCall: vi.fn(),
  recordDateCacheHit: vi.fn(),
  recordPriceCall: vi.fn(),
  recordCategoryCall: vi.fn(),
  recordCallDetail: mockRecordCallDetail,
  CATEGORY_BATCH_SOURCE: "category-batch",
  getStats: vi.fn(),
  resetStats: vi.fn(),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { upsertEvents } from "../../src/lib/store/upsert.js";
import { enrichWithDetailTimes } from "../../src/sources/sistic.js";
import { sisticRows } from "../helpers/sistic-rows.js";
import { scrapeEventbrite } from "../../src/sources/eventbrite.js";
import type { EventInsert } from "@sg-today/types";

const readable = (iso: string | null | undefined) => iso == null || DateTime.fromISO(iso).isValid;

/** A DeepSeek chat completion carrying `extracted`, as the API returns it. */
function deepseekReply(extracted: Record<string, string | null>) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [
        {
          message: {
            content: JSON.stringify({ extracted, is_reusable: false, confidence: 95, rule: null }),
          },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    }),
  };
}

/** The digest lines of a date cache that fails both its read and its write. */
const cacheFailures = (source: string) => [
  {
    source,
    selector: "date answer cache read",
    detail: "stored DeepSeek date answer not read — this run may pay for it again",
    sample: "select failed: HTTP 502",
    kind: "database",
    count: 1,
  },
  {
    source,
    selector: "date answer cache write",
    detail: "paid DeepSeek date answer not cached — a later run may pay for it again",
    sample: "upsert failed: HTTP 502",
    kind: "database",
    count: 1,
  },
];
function breakCache() {
  mockGetCachedDate.mockRejectedValue(new Error("select failed: HTTP 502"));
  mockPutCachedDate.mockRejectedValue(new Error("upsert failed: HTTP 502"));
  vi.spyOn(console, "warn").mockImplementation(() => {});
}

beforeEach(() => {
  vi.clearAllMocks();
  resetStructureWarnings();
  mockGetCachedDate.mockResolvedValue(null);
  mockPutCachedDate.mockResolvedValue(undefined);
  process.env.DEEPSEEK_API_KEY = "fake-deepseek-285";
  process.env.DEEPSEEK_MIN_INTERVAL_MS = "0";
});
afterEach(() => {
  delete process.env.DEEPSEEK_API_KEY;
  delete process.env.DEEPSEEK_MIN_INTERVAL_MS;
});

describe("#285 sistic: fetchDetailTime's DeepSeek step", () => {
  it('a start_time of "7pm" does not become the event start or a cache row', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.includes("/api/event-detail")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            event_date: "Sun, 10 Jan 2027, 3pm",
            event_date_notes:
              "<p>Check schedule: Mon to Fri, various times between 10am and 8pm depending on availability</p>",
            publish_end_date_time: null,
          }),
        };
      }
      if (u.includes("deepseek.com")) {
        return deepseekReply({
          start_date: "2027-01-10",
          start_time: "7pm",
          end_date: null,
          end_time: null,
        });
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    const inserts = [
      {
        title: "Schedule Show",
        source: "sistic",
        source_id: "sched-show",
        start_time: "2027-01-10T00:00:00.000Z",
        end_time: null,
      } as unknown as EventInsert,
    ];

    await enrichWithDetailTimes(sisticRows(inserts));

    const cached = mockPutCachedDate.mock.calls[0]?.[2]?.startTime ?? null;
    expect(inserts[0].start_time, "event start_time").toSatisfy(readable);
    expect(cached, "deepseek_date_cache start_time").toSatisfy(readable);
  });
});

describe("#399 sistic: an answer's end date is the day the event ends", () => {
  const notes =
    "<p>Check schedule: Mon to Fri, various times between 10am and 8pm depending on availability</p>";
  const row = () =>
    ({
      title: "Countdown",
      source: "sistic",
      source_id: "countdown",
      start_time: "2098-12-29T00:00:00.000Z",
      end_time: "2098-12-31T00:00:00.000Z",
    }) as unknown as EventInsert;

  function serve() {
    mockFetch.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.includes("deepseek.com")) {
        return deepseekReply({
          start_date: "2098-12-29",
          start_time: "21:00",
          end_date: "2099-01-01",
          end_time: "02:00",
        });
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ event_date: "29 Dec 2098", event_date_notes: notes }),
      };
    });
  }

  it("takes a fresh answer's end as it is", async () => {
    serve();
    const inserts = [row()];
    await enrichWithDetailTimes(sisticRows(inserts));
    expect(inserts[0].end_time).toBe("2099-01-01T02:00:00+08:00");
  });

  it("uses the answer when the date cache fails, and the digest says so", async () => {
    serve();
    breakCache();
    const inserts = [row()];

    await enrichWithDetailTimes(sisticRows(inserts));

    expect(inserts[0].end_time).toBe("2099-01-01T02:00:00+08:00");
    expect(drainStructureWarnings()).toEqual(cacheFailures("sistic"));
  });

  it("takes a cached answer's end as it is", async () => {
    serve();
    mockGetCachedDate.mockResolvedValue({
      startTime: "2098-12-29T13:00:00+00:00",
      endTime: "2098-12-31T18:00:00+00:00",
      confidence: 95,
    });
    const inserts = [row()];
    await enrichWithDetailTimes(sisticRows(inserts));
    expect(inserts[0].end_time).toBe("2099-01-01T02:00:00+08:00");
  });
});

describe("#285 eventbrite: the description enrichment's DeepSeek step", () => {
  const event = {
    id: "b101-1",
    name: "Rooftop Sundowner Social",
    summary: "An evening social on the rooftop",
    start_date: "2026-09-10",
    start_time: "08:00",
    end_date: "2026-09-10",
    end_time: "08:00",
    is_free: false,
    image: { url: "https://img.evbuc.com/sundowner.jpg" },
    ticket_availability: { is_sold_out: false },
  };

  function serve(extracted: Record<string, string | null>) {
    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      const u = String(url);
      if (u.includes("deepseek.com")) return deepseekReply(extracted);
      if (opts?.method === "POST") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            events: { results: [event], pagination: { continuation: null } },
          }),
        };
      }
      if (u.includes("/events/b101-1")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            description: {
              text: "Catch the sunset with us on the rooftop. Drinks flow as the sun goes down over the bay, music until late.",
            },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
  }

  const upserted = () =>
    (vi.mocked(upsertEvents).mock.calls[0][0] as Array<Record<string, unknown>>).find(
      (e) => e.source_id === "b101-1",
    )!;

  it('a start_time of "7pm" is not logged as a resolved call', async () => {
    serve({ start_date: "2026-09-10", start_time: "7pm", end_date: null, end_time: null });

    await scrapeEventbrite();

    const outcomes = mockRecordCallDetail.mock.calls
      .map((c) => c[0])
      .filter((r) => r.source === "eventbrite")
      .map((r) => r.outcome);
    expect(outcomes, `start_time=${upserted().start_time}`).toHaveLength(1);
    expect(outcomes[0], "call-log outcome for an answer nobody could use").not.toBe("resolved");
  });

  // Nothing known makes this step throw. The stored start stands in for what is not.
  it("an error in it keeps the event and is in the digest (#713)", async () => {
    resetStructureWarnings();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    serve({ start_date: "2026-09-10", start_time: "19:00", end_date: null, end_time: null });
    mockGetCachedDate.mockResolvedValue({ startTime: "noon", endTime: null, confidence: 95 });

    await scrapeEventbrite();

    expect(upserted().start_time).toBe("2026-09-10T00:00:00.000Z");
    expect(drainStructureWarnings().filter((w) => w.kind === "database")).toEqual([
      {
        source: "eventbrite",
        selector: "description date backstop",
        detail:
          "the DeepSeek step for a description threw — the event keeps the listing's time this run",
        sample: "Invalid time value",
        kind: "database",
        count: 1,
      },
    ]);
  });

  it('an end_time of "10pm" does not leave the start half-applied', async () => {
    serve({
      start_date: "2026-09-10",
      start_time: "19:00",
      end_date: "2026-09-10",
      end_time: "10pm",
    });

    await scrapeEventbrite();

    const row = upserted();
    expect(row.start_time, `review_status=${row.review_status}`).toBe("2026-09-10T00:00:00.000Z");
  });

  it("uses the answer when the date cache fails, and the digest says so", async () => {
    serve({ start_date: "2026-09-10", start_time: "19:00", end_date: null, end_time: null });
    breakCache();

    await scrapeEventbrite();

    expect(upserted().start_time).toBe("2026-09-10T11:00:00.000Z");
    expect(drainStructureWarnings().filter((w) => w.kind === "database")).toEqual(
      cacheFailures("eventbrite"),
    );
  });
});
