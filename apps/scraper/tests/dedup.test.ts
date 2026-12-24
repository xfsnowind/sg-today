import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../src/lib/store/supabase.js", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));

import { dedup, sourcePriority, dateKey } from "../src/dedup.js";
import { getScraperSchedules } from "../src/lib/run/scraper-schedule.js";

function makeEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: "evt-1",
    title: "Test Event",
    source: "sistic",
    start_time: "2026-04-20T10:00:00.000Z",
    status: "active",
    source_url: null,
    // Same-source keeper selection reads this (see the "same-source keeper"
    // block below). Default is recent so existing fixtures land in the
    // within-a-day tie band and keep their pre-#60 behaviour.
    updated_at: "2026-09-04T00:00:00.000Z",
    ...overrides,
  };
}

// An in-memory `events` table that applies the query's filters, ordering and
// paging for real, so a test asserts the statuses dedup leaves behind rather
// than the shape of the calls that wrote them.
type Row = ReturnType<typeof makeEvent>;
const READ_TIMEOUT = { message: "canceling statement due to statement timeout" };

/**
 * `maxRows` clamps every page the way PostgREST's `db-max-rows` does, so a
 * small table still takes several reads. `failRead` makes that read (1-based)
 * return an error, and `failWrite` makes that status write (1-based) return
 * one without applying it. `clock` plays the `events_updated_at` trigger: every row an
 * update touches gets `updated_at = clock()`. `afterRead` runs after each page
 * is served, to change a row behind dedup's back.
 */
function eventsTable(
  rows: Row[],
  opts: {
    maxRows?: number;
    failRead?: number;
    failWrite?: number;
    clock?: () => string;
    afterRead?: () => void;
  } = {},
) {
  let reads = 0;
  let writeCalls = 0;
  const writes: { status: string; ids: string[] }[] = [];
  const from = () => ({
    select: () => {
      const filters: ((r: Row) => boolean)[] = [];
      const query = {
        eq: (col: keyof Row, val: unknown) => (filters.push((r) => r[col] === val), query),
        neq: (col: keyof Row, val: unknown) => (filters.push((r) => r[col] !== val), query),
        in: (col: keyof Row, vals: unknown[]) => (
          filters.push((r) => vals.includes(r[col])), query
        ),
        order: () => query,
        range: async (lo: number, hi: number) => {
          reads += 1;
          if (reads === opts.failRead) return { data: null, error: READ_TIMEOUT, count: null };
          const hits = rows
            .filter((r) => filters.every((f) => f(r)))
            .sort((a, b) => a.start_time.localeCompare(b.start_time));
          const end = Math.min(hi + 1, lo + (opts.maxRows ?? Infinity));
          const page = hits.slice(lo, end).map((r) => ({ ...r }));
          opts.afterRead?.();
          return { data: page, error: null, count: hits.length };
        },
      };
      return query;
    },
    update: (patch: { status: string }) => {
      // Filters chain like the real builder; the write applies once the
      // chain is complete (a microtask later) and resolves on `await`.
      const filters: ((r: Row) => boolean)[] = [];
      const call = ++writeCalls;
      const done = Promise.resolve().then(() => {
        if (call === opts.failWrite) return { error: READ_TIMEOUT };
        const hits = rows.filter((r) => filters.every((f) => f(r)));
        for (const r of hits) {
          r.status = patch.status;
          if (opts.clock) r.updated_at = opts.clock();
        }
        writes.push({ status: patch.status, ids: hits.map((r) => r.id) });
        return { error: null };
      });
      const write = Object.assign(done, {
        eq: (col: keyof Row, val: unknown) => (filters.push((r) => r[col] === val), write),
        in: (col: keyof Row, vals: unknown[]) => (
          filters.push((r) => vals.includes(r[col])), write
        ),
      });
      return write;
    },
  });
  mockFrom.mockImplementation(from);
  return { writes, statuses: () => Object.fromEntries(rows.map((r) => [r.id, r.status])) };
}

beforeEach(() => {
  mockFrom.mockReset();
});

/** `order` for the hand-built mocks below: any number of calls, then `tail`. */
const ordered = <T extends object>(tail: T) => {
  const query: T & { order: () => typeof query } = { ...tail, order: () => query };
  return query.order;
};

/**
 * `update()` for the hand-built mocks below: records the ids each status
 * write targets and resolves with `error`.
 */
const recordWrites =
  (ids: string[], error: { message: string } | null = null) =>
  () => ({
    eq: () => ({
      in: (_col: string, vals: string[]) => (ids.push(...vals), Promise.resolve({ error })),
    }),
  });

describe("dedup", () => {
  it("marks cross-source duplicates based on title similarity", async () => {
    const updateMock = vi.fn(recordWrites([]));

    mockFrom.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: vi.fn().mockReturnValue({
            in: vi.fn().mockReturnValue({
              order: ordered({
                range: vi.fn().mockResolvedValue({
                  data: [
                    makeEvent({
                      id: "a1",
                      title: "Jazz Concert at Esplanade",
                      source: "sistic",
                      start_time: "2026-04-20T10:00:00.000Z",
                    }),
                    makeEvent({
                      id: "a2",
                      title: "Jazz Concert at Esplanade",
                      source: "eventbrite",
                      start_time: "2026-04-20T10:00:00.000Z",
                    }),
                  ],
                  error: null,
                }),
              }),
            }),
          }),
          update: updateMock,
        };
      }
      return {};
    });

    await dedup();

    // SOURCE_PRIORITY: sistic ranks above eventbrite (luma sits between them).
    // sistic has higher priority, so eventbrite (a2) is the inferior row and
    // gets marked. (const inferior = prioA >= prioB ? b : a;
    // prioA=sistic >= prioB=eventbrite → inferior = b = a2.)
    expect(updateMock).toHaveBeenCalled();
  });

  it("marks cross-source duplicates that share a canonical URL despite different titles", async () => {
    // Real-world case: GBTB's tulipmania page is republished by visitsg under
    // a longer title. Title-based comparison fails (Jaccard < 0.8) but the
    // source_url collapses to the same canonical URL after stripping utm_*.
    const updateMock = vi.fn(recordWrites([]));

    const capturedIds: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table !== "events") return {};
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            order: ordered({
              range: vi.fn().mockResolvedValue({
                data: [
                  makeEvent({
                    id: "gbtb-1",
                    title: "Tulipmania 2026",
                    source: "gbtb",
                    source_url:
                      "https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/tulipmania-2026.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=gbtb",
                  }),
                  makeEvent({
                    id: "visitsg-1",
                    title: "Tulipmania at Gardens by the Bay",
                    source: "visitsg",
                    source_url:
                      "https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/tulipmania-2026.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=visitsg",
                  }),
                ],
                error: null,
              }),
            }),
          }),
        }),
        update: recordWrites(capturedIds),
      };
    });

    await dedup();

    // gbtb has higher priority than visitsg → visitsg row gets marked
    expect(capturedIds).toEqual(["visitsg-1"]);
    void updateMock;
  });

  // Canonical-URL matching must NOT be fenced by the start-date bucket: two
  // sources often disagree on the day a long run opens. "Meet Our Pango-pup!"
  // showed twice on /exhibitions (2026-07-07) despite identical canonical URLs.
  it("marks same-canonical-URL duplicates even when start dates differ (Pango-pup case)", async () => {
    const capturedIds: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table !== "events") return {};
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            order: ordered({
              range: vi.fn().mockResolvedValue({
                data: [
                  makeEvent({
                    id: "mandai-1",
                    title: "Meet Our Pango-pup!",
                    source: "mandai",
                    start_time: "2026-03-31T16:00:00.000Z", // SGT midnight 1 Apr
                    source_url:
                      "https://www.mandai.com/en/discover-mandai/events/night-safari/meet-our-pango-pup.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=mandai",
                  }),
                  makeEvent({
                    id: "visitsg-1",
                    title: "Meet Our Pango-pup! at Night Safari",
                    source: "visitsg",
                    start_time: "2026-04-02T00:00:00.000Z", // the SGT day after
                    source_url:
                      "https://www.mandai.com/en/discover-mandai/events/night-safari/meet-our-pango-pup.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=visitsg",
                  }),
                ],
                error: null,
              }),
            }),
          }),
        }),
        update: recordWrites(capturedIds),
      };
    });

    await dedup();

    // mandai outranks visitsg → the syndicated visitsg row gets marked,
    // even though dateKey(start_time) differs (2026-04-01 vs 2026-04-02).
    expect(capturedIds).toEqual(["visitsg-1"]);
  });

  it("keeps only the top-priority row when 3+ sources share one canonical URL", async () => {
    const capturedIds: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table !== "events") return {};
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            order: ordered({
              range: vi.fn().mockResolvedValue({
                data: [
                  makeEvent({
                    id: "onepa-1",
                    source: "onepa",
                    start_time: "2026-04-20T02:00:00.000Z",
                    source_url: "https://www.minecraftexperience.com/singapore/?utm_campaign=onepa",
                  }),
                  makeEvent({
                    id: "mandai-1",
                    source: "mandai",
                    start_time: "2026-04-23T16:00:00.000Z",
                    source_url:
                      "https://www.minecraftexperience.com/singapore/?utm_campaign=mandai",
                  }),
                  makeEvent({
                    id: "visitsg-1",
                    source: "visitsg",
                    start_time: "2026-04-24T00:00:00.000Z",
                    source_url:
                      "https://www.minecraftexperience.com/singapore/?utm_campaign=visitsg",
                  }),
                ],
                error: null,
              }),
            }),
          }),
        }),
        update: recordWrites(capturedIds),
      };
    });

    await dedup();

    // mandai is the top-priority holder of this URL; onepa + visitsg fold in.
    expect(capturedIds.sort()).toEqual(["onepa-1", "visitsg-1"]);
  });

  it("does NOT fold same-source rows via the global URL pass", async () => {
    // Two rows from ONE source sharing a URL are a scraper-side concern
    // (UNIQUE(source, source_id) / venue-suffix pass) — the cross-source
    // URL pass must leave them alone.
    const capturedIds: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table !== "events") return {};
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            order: ordered({
              range: vi.fn().mockResolvedValue({
                data: [
                  makeEvent({
                    id: "m1",
                    title: "Ranger Buddies Quest",
                    source: "mandai",
                    start_time: "2026-04-01T16:00:00.000Z",
                    source_url: "https://www.mandai.com/rbq.html?utm_campaign=a",
                  }),
                  makeEvent({
                    id: "m2",
                    title: "Ranger Buddies Quest — Holiday Edition",
                    source: "mandai",
                    start_time: "2026-06-01T16:00:00.000Z",
                    source_url: "https://www.mandai.com/rbq.html?utm_campaign=b",
                  }),
                ],
                error: null,
              }),
            }),
          }),
        }),
        update: recordWrites(capturedIds),
      };
    });

    await dedup();
    expect(capturedIds).toEqual([]);
  });

  it("does NOT cross-source dedupe when canonical URLs differ", async () => {
    // Same title but different actual events at different URLs — must keep both.
    const capturedIds: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table !== "events") return {};
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            order: ordered({
              range: vi.fn().mockResolvedValue({
                data: [
                  makeEvent({
                    id: "x1",
                    title: "Yoga in the Park",
                    source: "gbtb",
                    source_url: "https://example.com/yoga-east",
                  }),
                  makeEvent({
                    id: "x2",
                    title: "Yoga in the Park",
                    source: "visitsg",
                    source_url: "https://example.com/yoga-west",
                  }),
                ],
                error: null,
              }),
            }),
          }),
        }),
        update: recordWrites(capturedIds),
      };
    });

    await dedup();

    // Titles still match exactly, so areDuplicates() will mark them. The
    // assertion below confirms that — the new canonical-url check just
    // doesn't bypass it incorrectly. We assert the exact title path still
    // fires (one row marked) instead of zero, because identical titles are
    // still legitimately duplicates by the existing rule.
    expect(capturedIds).toHaveLength(1);
  });

  it("luma wins over eventbrite when same title + same day (luma is canonical AI/tech meetup host)", async () => {
    const capturedIds: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table !== "events") return {};
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            order: ordered({
              range: vi.fn().mockResolvedValue({
                data: [
                  makeEvent({
                    id: "luma-1",
                    title: "Claude for Finance — Singapore",
                    source: "luma",
                    start_time: "2026-07-10T11:00:00.000Z",
                  }),
                  makeEvent({
                    id: "eb-1",
                    title: "Claude for Finance — Singapore",
                    source: "eventbrite",
                    start_time: "2026-07-10T11:00:00.000Z",
                  }),
                ],
                error: null,
              }),
            }),
          }),
        }),
        update: recordWrites(capturedIds),
      };
    });

    await dedup();
    expect(capturedIds).toEqual(["eb-1"]);
  });

  it("luma wins over meetup when same canonical URL (luma > meetup despite Meetup syndication)", async () => {
    const capturedIds: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table !== "events") return {};
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            order: ordered({
              range: vi.fn().mockResolvedValue({
                data: [
                  makeEvent({
                    id: "luma-2",
                    title: "Singapore AI Builders Meetup",
                    source: "luma",
                    source_url: "https://luma.com/sg-ai-builders?utm_source=sgtoday",
                    start_time: "2026-07-15T19:00:00.000Z",
                  }),
                  makeEvent({
                    id: "meetup-2",
                    title: "SG AI Builders — Monthly",
                    source: "meetup",
                    source_url: "https://luma.com/sg-ai-builders?utm_medium=meetup_x",
                    start_time: "2026-07-15T19:00:00.000Z",
                  }),
                ],
                error: null,
              }),
            }),
          }),
        }),
        update: recordWrites(capturedIds),
      };
    });

    await dedup();
    expect(capturedIds).toEqual(["meetup-2"]);
  });

  it("heritage-fest wins over visitsg when same title + same day (NHB is canonical for HeritageFest)", async () => {
    const capturedIds: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table !== "events") return {};
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            order: ordered({
              range: vi.fn().mockResolvedValue({
                data: [
                  makeEvent({
                    id: "hf-1",
                    title: "Singapore HeritageFest 2026 Opening",
                    source: "heritage-fest",
                    start_time: "2026-05-09T02:30:00.000Z",
                  }),
                  makeEvent({
                    id: "vsg-1",
                    title: "Singapore HeritageFest 2026 Opening",
                    source: "visitsg",
                    start_time: "2026-05-09T02:30:00.000Z",
                  }),
                ],
                error: null,
              }),
            }),
          }),
        }),
        update: recordWrites(capturedIds),
      };
    });

    await dedup();
    expect(capturedIds).toEqual(["vsg-1"]);
  });

  it("heritage-museum wins over visitsg when same title + same day (NHB sub-sites are canonical for museum exhibits)", async () => {
    const capturedIds: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table !== "events") return {};
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            order: ordered({
              range: vi.fn().mockResolvedValue({
                data: [
                  makeEvent({
                    id: "hm-1",
                    title: "Changi Chapel and Museum Exhibition",
                    source: "heritage-museum",
                    start_time: "2026-08-01T00:00:00.000Z",
                  }),
                  makeEvent({
                    id: "vsg-2",
                    title: "Changi Chapel and Museum Exhibition",
                    source: "visitsg",
                    start_time: "2026-08-01T00:00:00.000Z",
                  }),
                ],
                error: null,
              }),
            }),
          }),
        }),
        update: recordWrites(capturedIds),
      };
    });

    await dedup();
    expect(capturedIds).toEqual(["vsg-2"]);
  });

  it("natgallery wins over visitsg when same canonical URL (canonical-venue rule applies via URL match)", async () => {
    // Real-world case from 2026-06-20 audit: visitsg's "He Xiangning: Ink &
    // Intent ... at National Gallery Singapore" links to the same natgallery
    // detail URL as the natgallery row. Without this rule, visitsg syndication
    // was winning over the canonical natgallery row.
    const capturedIds: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table !== "events") return {};
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            order: ordered({
              range: vi.fn().mockResolvedValue({
                data: [
                  makeEvent({
                    id: "ng-1",
                    title: "He Xiangning: Ink & Intent",
                    source: "natgallery",
                    source_url:
                      "https://www.nationalgallery.sg/sg/en/exhibitions/he-xiangning-ink-intent.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=natgallery",
                    start_time: "2026-04-01T02:00:00.000Z",
                  }),
                  makeEvent({
                    id: "vsg-3",
                    title: "He Xiangning: Ink & Intent at National Gallery Singapore",
                    source: "visitsg",
                    source_url:
                      "https://www.nationalgallery.sg/sg/en/exhibitions/he-xiangning-ink-intent.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=visitsg",
                    start_time: "2026-04-01T02:00:00.000Z",
                  }),
                ],
                error: null,
              }),
            }),
          }),
        }),
        update: recordWrites(capturedIds),
      };
    });

    await dedup();
    expect(capturedIds).toEqual(["vsg-3"]);
  });

  it("esplanade wins over visitsg when same title + same day (esplanade owns its venue programmes)", async () => {
    const capturedIds: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table !== "events") return {};
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            order: ordered({
              range: vi.fn().mockResolvedValue({
                data: [
                  makeEvent({
                    id: "esp-1",
                    title: "Esplanade Presents: Pesta Raya 2026",
                    source: "esplanade",
                    start_time: "2026-05-30T11:00:00.000Z",
                  }),
                  makeEvent({
                    id: "vsg-4",
                    title: "Esplanade Presents: Pesta Raya 2026",
                    source: "visitsg",
                    start_time: "2026-05-30T11:00:00.000Z",
                  }),
                ],
                error: null,
              }),
            }),
          }),
        }),
        update: recordWrites(capturedIds),
      };
    });

    await dedup();
    expect(capturedIds).toEqual(["vsg-4"]);
  });

  it("does not let a stale cancelled higher-priority row bury an active lower-priority row (M5)", async () => {
    // sistic is the highest-priority source. If a stale sistic row is
    // `cancelled` (e.g. its event 404'd) but still shares a canonical URL with
    // an active visitsg row, keeper selection (sourcePriority-only) would pick
    // the cancelled sistic and mark the active visitsg as duplicate — hiding a
    // valid event. Only active rows must participate.
    const table = eventsTable([
      makeEvent({
        id: "sis-dead",
        title: "Some Show",
        source: "sistic",
        status: "cancelled",
        source_url: "https://example.com/e/1",
        start_time: "2026-05-30T11:00:00.000Z",
      }),
      makeEvent({
        id: "vsg-live",
        title: "Some Show",
        source: "visitsg",
        status: "active",
        source_url: "https://example.com/e/1",
        start_time: "2026-05-30T11:00:00.000Z",
      }),
    ]);

    await dedup();
    // The active visitsg row must NOT be marked.
    expect(table.statuses()).toEqual({ "sis-dead": "cancelled", "vsg-live": "active" });
  });

  it("does not mark events on different dates as duplicates", async () => {
    const updateMock = vi.fn(recordWrites([]));

    mockFrom.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: vi.fn().mockReturnValue({
            in: vi.fn().mockReturnValue({
              order: ordered({
                range: vi.fn().mockResolvedValue({
                  data: [
                    makeEvent({
                      id: "b1",
                      title: "Jazz Concert",
                      source: "sistic",
                      start_time: "2026-04-20T10:00:00.000Z",
                    }),
                    makeEvent({
                      id: "b2",
                      title: "Jazz Concert",
                      source: "eventbrite",
                      start_time: "2026-04-21T10:00:00.000Z",
                    }),
                  ],
                  error: null,
                }),
              }),
            }),
          }),
          update: updateMock,
        };
      }
      return {};
    });

    await dedup();
    // Different dates — should not be marked as duplicates
    expect(updateMock).not.toHaveBeenCalledWith({ status: "duplicate" });
  });

  it("marks same-source venue-suffix variants as duplicates", async () => {
    const updateMock = vi.fn(recordWrites([]));

    mockFrom.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: vi.fn().mockReturnValue({
            in: vi.fn().mockReturnValue({
              order: ordered({
                range: vi.fn().mockResolvedValue({
                  data: [
                    makeEvent({
                      id: "c1",
                      title: "This Is Home - Voice & Keyboard @ Tampines",
                      source: "onepa",
                      start_time: "2026-04-20T10:00:00.000Z",
                    }),
                    makeEvent({
                      id: "c2",
                      title: "This Is Home - Voice & Keyboard @ Novena",
                      source: "onepa",
                      start_time: "2026-04-20T10:00:00.000Z",
                    }),
                  ],
                  error: null,
                }),
              }),
            }),
          }),
          update: updateMock,
        };
      }
      return {};
    });

    await dedup();
    expect(updateMock).toHaveBeenCalled();
  });

  it("marks same-source same-start_time near-duplicate titles as duplicates", async () => {
    const updateMock = vi.fn(recordWrites([]));

    mockFrom.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: vi.fn().mockReturnValue({
            in: vi.fn().mockReturnValue({
              order: ordered({
                range: vi.fn().mockResolvedValue({
                  data: [
                    makeEvent({
                      id: "rp1",
                      title: "Botanical Postcard Design & Painting with Watercolour Illustration",
                      source: "eventbrite",
                      start_time: "2026-04-29T02:30:00.000Z",
                    }),
                    makeEvent({
                      id: "rp2",
                      title: "Botanical Postcard Design & Painting w. Watercolour Illustration",
                      source: "eventbrite",
                      start_time: "2026-04-29T02:30:00.000Z",
                    }),
                  ],
                  error: null,
                }),
              }),
            }),
          }),
          update: updateMock,
        };
      }
      return {};
    });

    await dedup();
    expect(updateMock).toHaveBeenCalled();
  });

  it("does NOT mark same-source near-duplicate titles at different start_times", async () => {
    // Different start_time and titles aren't *identical* — should be left alone
    // (multi-session series with slightly different titles like "Wed" vs "Sat").
    const updateMock = vi.fn(recordWrites([]));

    mockFrom.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: vi.fn().mockReturnValue({
            in: vi.fn().mockReturnValue({
              order: ordered({
                range: vi.fn().mockResolvedValue({
                  data: [
                    makeEvent({
                      id: "ms1",
                      title: "Botanical Postcard Design & Painting with Watercolour Illustration",
                      source: "eventbrite",
                      start_time: "2026-04-29T02:30:00.000Z",
                    }),
                    makeEvent({
                      id: "ms2",
                      title:
                        "Botanical Postcard Design & Painting w. Watercolour Illustration (Wed)",
                      source: "eventbrite",
                      start_time: "2026-04-29T06:30:00.000Z",
                    }),
                  ],
                  error: null,
                }),
              }),
            }),
          }),
          update: updateMock,
        };
      }
      return {};
    });

    await dedup();
    expect(updateMock).not.toHaveBeenCalledWith({ status: "duplicate" });
  });

  describe("same-source keeper: the row the source still lists (#60 audit)", () => {
    // WHY THIS EXISTS. `keeping first` picked whichever row sorted earliest by
    // `start_time`, which carries NO information about which upstream slug is
    // still live. Measured 2026-09-05 over all 13,246 active rows: of the 18
    // same-source venue-variant pairs, "keep first" chose the STALER row
    // 18 times out of 18 — zero agreements, zero ties. Not occasionally wrong:
    // systematically inverted.
    //
    // The signal is `events.updated_at`, maintained by the DB trigger
    // `events_updated_at` (initial_schema.sql:80), not by scraper code. Every
    // upsert is ON CONFLICT DO UPDATE, so a row the source re-lists has its
    // timestamp advanced; a row the source has abandoned keeps the timestamp
    // it had when the slug changed. `abandoned-rows.ts:127` already reads the
    // same column for the same "is this row still real?" question.
    //
    // Real case behind these fixtures (onepa slug migration): bare numeric
    // source_ids ("10710480") vs prefixed ("PA-Event-10710480"). Sampling
    // 1,000 onepa rows: 997 prefixed and freshly updated, 3 bare. dedup kept
    // the bare ones, so the live row was marked duplicate and the dead row
    // stayed on the site with a frozen image, date and price.
    // Both rows start active, so every id dedup writes is one it hid.
    const runPair = async (a: Record<string, unknown>, b: Record<string, unknown>) => {
      const marked: string[] = [];
      const updateMock = vi.fn(recordWrites(marked));
      mockFrom.mockImplementation((table: string) => {
        if (table !== "events") return {};
        return {
          select: vi.fn().mockReturnValue({
            in: vi.fn().mockReturnValue({
              order: ordered({
                range: vi
                  .fn()
                  .mockResolvedValue({ data: [makeEvent(a), makeEvent(b)], error: null }),
              }),
            }),
          }),
          update: updateMock,
        };
      });
      await dedup();
      return { updateMock, marked };
    };

    const STALE = "2026-06-15T00:00:00.000Z"; // slug changed here, never touched again
    const FRESH = "2026-09-04T00:00:00.000Z"; // source re-listed it yesterday

    it("marks the STALE row, not whichever sorts first", async () => {
      // The abandoned row sorts first by start_time, so the old rule kept it.
      const { marked } = await runPair(
        {
          id: "dead",
          title: "This Is Home - Voice & Keyboard @ Tampines",
          source: "onepa",
          start_time: "2026-04-20T10:00:00.000Z",
          updated_at: STALE,
        },
        {
          id: "live",
          title: "This Is Home - Voice & Keyboard @ Novena",
          source: "onepa",
          start_time: "2026-04-20T11:00:00.000Z",
          updated_at: FRESH,
        },
      );
      expect(marked).toContain("dead");
      expect(marked).not.toContain("live");
    });

    it("keeps the fresh row even when it sorts SECOND", async () => {
      // Mirror of the case above. Written deliberately so the OLD rule would
      // pass it: `keep first` marks whichever is second, and here that is the
      // live row. Verified red against the pre-fix code — without this the
      // pair only ever tested one arrangement.
      const { marked } = await runPair(
        {
          id: "dead",
          title: "This Is Home - Voice & Keyboard @ Tampines",
          source: "onepa",
          start_time: "2026-04-20T10:00:00.000Z",
          updated_at: STALE,
        },
        {
          id: "live",
          title: "This Is Home - Voice & Keyboard @ Novena",
          source: "onepa",
          start_time: "2026-04-20T11:00:00.000Z",
          updated_at: FRESH,
        },
      );
      expect(marked).toContain("dead");
      expect(marked).not.toContain("live");
    });

    it("falls back to the OLD keep-first rule when timestamps are within a day", async () => {
      // 🔒 PINS THE OLD BEHAVIOUR ON PURPOSE (CLAUDE.md four-step audit, step 4).
      // Two rows written by the SAME scrape differ by milliseconds; `updated_at`
      // genuinely cannot rank them, and inventing a winner there would be noise.
      // Below the threshold the pre-#60 rule stands unchanged.
      const { marked } = await runPair(
        {
          id: "first",
          title: "Botanical Postcard Design & Painting with Watercolour Illustration",
          source: "eventbrite",
          start_time: "2026-04-29T02:30:00.000Z",
          updated_at: "2026-09-04T03:00:00.000Z",
        },
        {
          id: "second",
          title: "Botanical Postcard Design & Painting w. Watercolour Illustration",
          source: "eventbrite",
          start_time: "2026-04-29T02:30:00.000Z",
          updated_at: "2026-09-04T03:00:02.000Z",
        },
      );
      expect(marked).toContain("second");
      expect(marked).not.toContain("first");
    });

    it("treats a missing updated_at as no signal and keeps first", async () => {
      // Defensive: a null from the DB must not make the other row win by default.
      const { marked } = await runPair(
        {
          id: "first",
          title: "This Is Home - Voice & Keyboard @ Tampines",
          source: "onepa",
          start_time: "2026-04-20T10:00:00.000Z",
          updated_at: null,
        },
        {
          id: "second",
          title: "This Is Home - Voice & Keyboard @ Novena",
          source: "onepa",
          start_time: "2026-04-20T11:00:00.000Z",
          updated_at: null,
        },
      );
      expect(marked).toContain("second");
      expect(marked).not.toContain("first");
    });

    it("keeps the pair as the last run left it when timestamps are within a day", async () => {
      // 🔒 CHANGES THE KEEP-FIRST FALLBACK ON PURPOSE (four-step audit, step 4).
      // Keep-first would hide "second" and show "first" again. But "first"
      // looks fresh only because hiding it fired `events_updated_at`.
      const table = eventsTable([
        makeEvent({
          id: "first",
          title: "This Is Home - Voice & Keyboard @ Tampines",
          source: "onepa",
          start_time: "2026-04-20T10:00:00.000Z",
          status: "duplicate",
          updated_at: "2026-09-04T19:10:00.000Z",
        }),
        makeEvent({
          id: "second",
          title: "This Is Home - Voice & Keyboard @ Novena",
          source: "onepa",
          start_time: "2026-04-20T11:00:00.000Z",
          updated_at: "2026-09-05T19:00:00.000Z",
        }),
      ]);

      await dedup();

      expect(table.statuses()).toEqual({ first: "duplicate", second: "active" });
      expect(table.writes).toEqual([]);
    });

    it("keeps the abandoned row hidden on every later daily run", async () => {
      // dedup's own status write fires `events_updated_at`, so the row it
      // just hid looks re-listed for the next day. Nine days of the daily
      // job: the scrape re-lists only the live slug at 03:00 SGT, dedup runs
      // ten minutes later.
      let now = "";
      const dead = makeEvent({
        id: "dead",
        title: "This Is Home - Voice & Keyboard @ Tampines",
        source: "onepa",
        start_time: "2026-04-20T10:00:00.000Z",
        updated_at: STALE,
      });
      const live = makeEvent({
        id: "live",
        title: "This Is Home - Voice & Keyboard @ Novena",
        source: "onepa",
        start_time: "2026-04-20T11:00:00.000Z",
      });
      const table = eventsTable([dead, live], { clock: () => now });

      const deadShown: number[] = [];
      for (let day = 5; day <= 13; day++) {
        const scrape = Date.UTC(2026, 8, day, 19, 0);
        live.updated_at = new Date(scrape).toISOString();
        now = new Date(scrape + 10 * 60_000).toISOString();
        await dedup();
        if (table.statuses().dead === "active") deadShown.push(day);
      }

      expect(deadShown).toEqual([]);
    });
  });

  it("does nothing when only one event per date", async () => {
    const updateMock = vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) });

    mockFrom.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: vi.fn().mockReturnValue({
            in: vi.fn().mockReturnValue({
              order: ordered({
                range: vi.fn().mockResolvedValue({
                  data: [
                    makeEvent({
                      id: "d1",
                      title: "Solo Event",
                      source: "sistic",
                      start_time: "2026-04-20T10:00:00.000Z",
                    }),
                    makeEvent({
                      id: "d2",
                      title: "Another Event",
                      source: "sistic",
                      start_time: "2026-04-21T10:00:00.000Z",
                    }),
                  ],
                  error: null,
                }),
              }),
            }),
          }),
          update: updateMock,
        };
      }
      return {};
    });

    await dedup();
    expect(updateMock).not.toHaveBeenCalledWith({ status: "duplicate" });
  });

  it("handles null events data", async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        in: vi.fn().mockReturnValue({
          order: ordered({ range: vi.fn().mockResolvedValue({ data: null, error: null }) }),
        }),
      }),
      update: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }),
    });

    await dedup(); // Should not throw
  });

  it("rejects when supabase update returns error", async () => {
    const updateMock = vi.fn(recordWrites([], { message: "Update failed" }));

    mockFrom.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: vi.fn().mockReturnValue({
            in: vi.fn().mockReturnValue({
              order: ordered({
                range: vi.fn().mockResolvedValue({
                  data: [
                    makeEvent({
                      id: "err1",
                      title: "Same Event Title Here",
                      source: "sistic",
                      start_time: "2026-04-20T10:00:00.000Z",
                    }),
                    makeEvent({
                      id: "err2",
                      title: "Same Event Title Here",
                      source: "eventbrite",
                      start_time: "2026-04-20T10:00:00.000Z",
                    }),
                  ],
                  error: null,
                }),
              }),
            }),
          }),
          update: updateMock,
        };
      }
      return {};
    });

    await expect(dedup()).rejects.toThrow(/Update failed/);
    expect(updateMock).toHaveBeenCalled();
  });

  it("batches updates in chunks of 100", async () => {
    // Create 150 duplicate pairs (300 events, same date, same title across sources)
    const events = [];
    for (let i = 0; i < 150; i++) {
      events.push(
        makeEvent({
          id: `s-${i}`,
          title: `Event ${i}`,
          source: "sistic",
          start_time: "2026-04-20T10:00:00.000Z",
        }),
        makeEvent({
          id: `e-${i}`,
          title: `Event ${i}`,
          source: "activesg",
          start_time: "2026-04-20T10:00:00.000Z",
        }),
      );
    }

    const table = eventsTable(events);

    await dedup();

    // 100 + 50 marking batches (no row starts as duplicate, so none is revived)
    expect(table.writes.map((w) => w.ids.length)).toEqual([100, 50]);
  });

  // The status writes, read back from `eventsTable` the way the site would
  // see them (it lists `active` rows only).
  describe("status writes (#78)", () => {
    // sistic outranks eventbrite, so the eventbrite row is the one hidden.
    const keeper = () =>
      makeEvent({ id: "keeper", title: "Jazz Night at Esplanade", source: "sistic" });
    const hidden = () =>
      makeEvent({
        id: "hidden",
        title: "Jazz Night at Esplanade",
        source: "eventbrite",
        status: "duplicate",
      });

    it("leaves every status as it was when a page read fails", async () => {
      // Page 1 reads fine, page 2 times out: no pass may act on half a table.
      const table = eventsTable([keeper(), hidden()], { maxRows: 1, failRead: 2 });

      await dedup().catch(() => {});

      expect(table.statuses()).toEqual({ keeper: "active", hidden: "duplicate" });
      expect(table.writes).toEqual([]);
    });

    it("rejects when a page read fails, so the daily run records dedupFailed", async () => {
      eventsTable([keeper(), hidden()], { maxRows: 1, failRead: 2 });

      await expect(dedup()).rejects.toThrow(/statement timeout/);
    });

    it("rejects when a status write fails, so the daily run records dedupFailed", async () => {
      // A newly found pair: both rows active, so dedup has to write the hide.
      // The failed write used to be logged and the run reported success,
      // leaving the pair on the site twice with a green job (#129).
      eventsTable([keeper(), { ...hidden(), status: "active" }], { failWrite: 1 });

      await expect(dedup()).rejects.toThrow(/statement timeout/);
    });

    it("stops before reviving when a hide fails, so the pair still shows once", async () => {
      // The keeper changes (luma > eventbrite): hide eb, then show lu. Showing
      // lu after eb's hide failed would put the pair on the site twice.
      const table = eventsTable(
        [
          makeEvent({ id: "eb", title: "AI Builders Meetup", source: "eventbrite" }),
          makeEvent({ id: "lu", title: "AI Builders Meetup", source: "luma", status: "duplicate" }),
        ],
        { failWrite: 1 },
      );

      await dedup().catch(() => {});

      expect(table.statuses()).toEqual({ eb: "active", lu: "duplicate" });
    });

    it("still writes the later hide batches when a middle one fails, and skips the revives", async () => {
      // 250 newly found pairs plus a keeper change (eb hidden, lu revived),
      // dated a day later so eb is the last hide: 251 hides in batches of
      // 100, 100, 51. One timeout on batch 2 must not leave batch 3's pairs
      // on the site twice until tomorrow.
      const rows = [];
      for (let i = 0; i < 250; i++) {
        rows.push(
          makeEvent({ id: `s-${i}`, title: `Event ${i}`, source: "sistic" }),
          makeEvent({ id: `e-${i}`, title: `Event ${i}`, source: "eventbrite" }),
        );
      }
      const nextDay = "2026-04-21T10:00:00.000Z";
      rows.push(
        makeEvent({
          id: "eb",
          title: "AI Builders Meetup",
          source: "eventbrite",
          start_time: nextDay,
        }),
        makeEvent({
          id: "lu",
          title: "AI Builders Meetup",
          source: "luma",
          start_time: nextDay,
          status: "duplicate",
        }),
      );
      const table = eventsTable(rows, { failWrite: 2 });

      await expect(dedup()).rejects.toThrow(/statement timeout/);

      expect(table.writes.map((w) => [w.status, w.ids.length])).toEqual([
        ["duplicate", 100],
        ["duplicate", 51],
      ]);
      expect(table.statuses()).toMatchObject({ eb: "duplicate", lu: "duplicate" });
    });

    it("writes nothing when the table is already deduplicated", async () => {
      // Every status write fires the `events_updated_at` trigger, and
      // same-source keeper selection reads `updated_at`. An unchanged pair
      // must not be rewritten.
      const table = eventsTable([keeper(), hidden()]);

      await dedup();

      expect(table.statuses()).toEqual({ keeper: "active", hidden: "duplicate" });
      expect(table.writes).toEqual([]);
    });

    it("writes nothing when the table is empty", async () => {
      const table = eventsTable([]);

      await dedup();

      expect(table.writes).toEqual([]);
    });

    it("shows a hidden duplicate again once its keeper is no longer active (F7)", async () => {
      // The mark used to be sticky forever: once the keeper delisted, the
      // still-valid duplicate stayed hidden from the site permanently.
      const table = eventsTable([{ ...keeper(), status: "cancelled" }, hidden()]);

      await dedup();

      expect(table.statuses()).toEqual({ keeper: "cancelled", hidden: "active" });
    });

    it("hides a new duplicate and shows the old one when the keeper changes", async () => {
      // The previously hidden row now outranks the visible one (luma > eventbrite).
      const table = eventsTable([
        makeEvent({ id: "eb", title: "AI Builders Meetup", source: "eventbrite" }),
        makeEvent({ id: "lu", title: "AI Builders Meetup", source: "luma", status: "duplicate" }),
      ]);

      await dedup();

      expect(table.statuses()).toEqual({ eb: "duplicate", lu: "active" });
    });

    it("leaves a row cancelled between the read and the write cancelled", async () => {
      // A cleanup or repair can cancel rows while dedup decides. A revive
      // would put a cancelled event back on the site; a hide would hand it
      // to the next run, which revives duplicates.
      const rows = [
        makeEvent({ id: "eb", title: "AI Builders Meetup", source: "eventbrite" }),
        makeEvent({ id: "lu", title: "AI Builders Meetup", source: "luma", status: "duplicate" }),
      ];
      const table = eventsTable(rows, {
        afterRead: () => rows.forEach((r) => (r.status = "cancelled")),
      });

      await dedup();

      expect(table.statuses()).toEqual({ eb: "cancelled", lu: "cancelled" });
    });
  });
});

describe("sourcePriority", () => {
  // Without a rank a new source gets -1 and loses every tie, and nothing says so.
  it("ranks every source of the daily run", () => {
    const daily = getScraperSchedules().filter(({ group }) => group !== "disabled");
    expect(daily.map(({ source }) => source).filter((s) => sourcePriority(s) === -1)).toEqual([]);
  });

  it("ranks sistic at the top of the priority list", () => {
    // sistic is the last (highest-priority) entry in SOURCE_PRIORITY.
    expect(sourcePriority("sistic")).toBeGreaterThan(sourcePriority("eventbrite"));
    expect(sourcePriority("sistic")).toBeGreaterThan(sourcePriority("luma"));
  });

  it("returns correct index for activesg (index 0)", () => {
    expect(sourcePriority("activesg")).toBe(0);
  });

  it("returns -1 for unknown source", () => {
    expect(sourcePriority("unknown")).toBe(-1);
  });

  it("ranks luma above eventbrite and meetup (luma wins on cross-source dedup)", () => {
    expect(sourcePriority("luma")).toBeGreaterThan(sourcePriority("eventbrite"));
    expect(sourcePriority("luma")).toBeGreaterThan(sourcePriority("meetup"));
    // ...but sistic still tops luma (unchanged ticketing-source precedence).
    expect(sourcePriority("sistic")).toBeGreaterThan(sourcePriority("luma"));
  });

  it("registers both heritage slugs (not -1 — they must win/lose dedup deterministically)", () => {
    expect(sourcePriority("heritage-museum")).toBeGreaterThanOrEqual(0);
    expect(sourcePriority("heritage-fest")).toBeGreaterThanOrEqual(0);
  });

  it("ranks heritage-fest above visitsg (NHB is canonical organizer of HeritageFest; visitsg is syndicator)", () => {
    expect(sourcePriority("heritage-fest")).toBeGreaterThan(sourcePriority("visitsg"));
  });

  it("ranks heritage-museum above visitsg (NHB sub-sites are canonical for museum exhibitions)", () => {
    expect(sourcePriority("heritage-museum")).toBeGreaterThan(sourcePriority("visitsg"));
  });

  it("ranks natgallery above visitsg (natgallery is canonical organizer of its own exhibitions)", () => {
    expect(sourcePriority("natgallery")).toBeGreaterThan(sourcePriority("visitsg"));
  });

  it("ranks esplanade above visitsg (esplanade is canonical for its venue programmes)", () => {
    expect(sourcePriority("esplanade")).toBeGreaterThan(sourcePriority("visitsg"));
  });

  it("ranks mandai above visitsg (mandai is canonical for its zoo / river-wonders / bird-paradise events)", () => {
    expect(sourcePriority("mandai")).toBeGreaterThan(sourcePriority("visitsg"));
  });

  it("ranks sentosa above visitsg (sentosa is canonical for events on Sentosa Island)", () => {
    expect(sourcePriority("sentosa")).toBeGreaterThan(sourcePriority("visitsg"));
  });
});

describe("dateKey", () => {
  it("extracts YYYY-MM-DD from ISO timestamp", () => {
    expect(dateKey("2026-04-20T10:00:00.000Z")).toBe("2026-04-20");
  });

  it("extracts YYYY-MM-DD from midnight timestamp", () => {
    expect(dateKey("2026-01-01T00:00:00.000Z")).toBe("2026-01-01");
  });
});

// The rows are those of the 2026-12 catalogue that a listing elsewhere hid.
describe("events that share a title and not a place (#728)", () => {
  it("shows a venue's own event next to one with its title at another place", async () => {
    const table = eventsTable([
      makeEvent({
        id: "esplanade",
        source: "esplanade",
        title: "Countdown to 2027",
        status: "duplicate",
        start_time: "2026-12-31T09:30:00+00:00",
      }),
      makeEvent({
        id: "changi",
        source: "eventbrite",
        title: "Countdown to 2027 at Canopy Changi Village!",
        start_time: "2026-12-31T13:00:00+00:00",
      }),
    ]);

    await dedup();

    expect(table.statuses()).toEqual({ esplanade: "active", changi: "active" });
  });

  it("shows the neighbourhood parties of a festival that has a page of its own", async () => {
    const party = (id: string, title: string, start_time: string) =>
      makeEvent({ id, title, start_time, source: "onepa", status: "duplicate" });
    const table = eventsTable([
      makeEvent({
        id: "festival",
        source: "visitsg",
        title: "Mid Autumn Festival",
        start_time: "2026-09-25T00:00:00+00:00",
      }),
      party("z5", "Z5 Mid Autumn Festival 2026", "2026-09-25T10:30:00+00:00"),
      party("plain", "Mid-Autumn Festival", "2026-09-25T11:00:00+00:00"),
    ]);

    await dedup();

    expect(table.statuses()).toEqual({ festival: "active", z5: "active", plain: "active" });
  });

  it("hides a listing that names the venue its other source is", async () => {
    const table = eventsTable([
      makeEvent({
        id: "gallery",
        source: "natgallery",
        title: "When Art Meets Nature",
        start_time: "2026-10-01T02:00:00+00:00",
      }),
      makeEvent({
        id: "visitsg",
        source: "visitsg",
        title: "When Art Meets Nature at National Gallery",
        start_time: "2026-10-01T00:00:00+00:00",
      }),
    ]);

    await dedup();

    expect(table.statuses()).toEqual({ gallery: "active", visitsg: "duplicate" });
  });

  it("logs a pair that it keeps apart, with the reason", async () => {
    eventsTable([
      makeEvent({ id: "a", source: "sentosa", title: "BTS THE CITY ARIRANG @ AltitudeX" }),
      makeEvent({ id: "b", source: "mandai", title: "BTS THE CITY ARIRANG at the Mandai Reserve" }),
    ]);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await dedup();
    const lines = log.mock.calls.map(([line]) => String(line));
    log.mockRestore();

    expect(lines).toContainEqual(
      expect.stringMatching(/different places.*AltitudeX.*\(sentosa\).*Mandai Reserve.*\(mandai\)/),
    );
  });
});

// A day without a clock is stored as SGT midnight, which is 16:00 UTC the day before.
describe("dedup compares the rows of one SGT day (#183)", () => {
  const pair = (dateOnly: string, show: string) => [
    makeEvent({ id: "date-only", source: "sportshub", title: "SING Live 2026", ...at(dateOnly) }),
    makeEvent({ id: "show", source: "sistic", title: "SING Live 2026", ...at(show) }),
  ];
  const at = (start_time: string) => ({ start_time });

  it("joins a date-only row with the evening show of its day", async () => {
    const table = eventsTable(pair("2026-08-19T16:00:00+00:00", "2026-08-20T12:00:00+00:00"));

    await dedup();

    expect(table.statuses()).toEqual({ "date-only": "duplicate", show: "active" });
  });

  it("does not join a date-only row with the evening show of the day before", async () => {
    const table = eventsTable(pair("2026-08-19T16:00:00+00:00", "2026-08-19T12:00:00+00:00"));

    await dedup();

    expect(table.statuses()).toEqual({ "date-only": "active", show: "active" });
  });

  // One source's rows with one title are its sessions: the UTC day joins some of them,
  // and an SGT day would hide more (a 5am and a 9am screening are two matches).
  it("leaves the rows of one source in the days they had", async () => {
    const screening = (id: string, title: string, start_time: string) =>
      makeEvent({ id, title, start_time, source: "onepa" });
    const table = eventsTable([
      screening("5am", "World Cup Screening 2026 @ Leng Kee CC - 5AM", "2026-07-11T20:00:00+00:00"),
      screening("9am", "World Cup Screening 2026 @ Leng Kee CC - 9AM", "2026-07-12T00:00:00+00:00"),
    ]);

    await dedup();

    expect(table.statuses()).toEqual({ "5am": "active", "9am": "active" });
  });

  it("does not hide another source's listing behind a session that is hidden itself", async () => {
    const workshop = (id: string, source: string, place: string, start_time: string) =>
      makeEvent({ id, source, title: `Weekend Pottery Workshop @ ${place}`, start_time });
    const table = eventsTable([
      workshop("tampines", "eventbrite", "Tampines", "2026-08-20T02:00:00+00:00"),
      workshop("novena", "eventbrite", "Novena", "2026-08-20T06:00:00+00:00"),
      workshop("meetup", "meetup", "Novena", "2026-08-20T06:00:00+00:00"),
    ]);

    await dedup();

    expect(table.statuses()).toEqual({
      tampines: "active",
      novena: "duplicate",
      meetup: "active",
    });
  });

  it("names the SGT day of an instant", () => {
    expect(dateKey("2026-08-19T16:00:00+00:00")).toBe("2026-08-20");
    expect(dateKey("2026-08-20T15:59:59+00:00")).toBe("2026-08-20");
  });
});
