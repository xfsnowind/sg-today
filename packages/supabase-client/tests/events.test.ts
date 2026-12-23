import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getEvents, fetchAllPages } from "../src/events";

// M1 (round-3): the recurring-occurrence query used a single .limit(CAP), so a
// window with more than CAP occurrences silently dropped its furthest days.
// fetchAllPages walks pages until a short page proves exhaustion, only flagging
// `truncated` if it hits the safety page cap.
describe("fetchAllPages (M1 occurrence pagination)", () => {
  it("accumulates across pages until the exact count is reached", async () => {
    const all = Array.from({ length: 23 }, (_, i) => i);
    const calls: number[] = [];
    const { rows, truncated } = await fetchAllPages(
      (offset, size) => {
        calls.push(offset);
        return Promise.resolve({ rows: all.slice(offset, offset + size), total: all.length });
      },
      10,
      50,
    );
    expect(rows).toEqual(all); // 10 + 10 + 3
    expect(truncated).toBe(false);
    expect(calls).toEqual([0, 10, 20]); // stopped once rows.length reached total (23)
  });

  it("falls back to the short-page signal when no count is available", async () => {
    const { rows, truncated } = await fetchAllPages(
      (offset, size) => Promise.resolve({ rows: [1, 2].slice(offset, offset + size), total: null }),
      10,
      50,
    );
    expect(rows).toEqual([1, 2]);
    expect(truncated).toBe(false);
  });

  it("flags truncation when the safety page cap is hit", async () => {
    // Every page is full and total never reached → stops at maxPages.
    const { rows, truncated } = await fetchAllPages(
      (_offset, size) =>
        Promise.resolve({ rows: Array.from({ length: size }, () => 1), total: 999 }),
      10,
      3,
    );
    expect(rows).toHaveLength(30); // 3 pages × 10
    expect(truncated).toBe(true);
  });

  // STAB-3 (round-5): PostgREST clamps EVERY response to the project's
  // db-max-rows. Exhaustion is driven by the exact `total` (count:"exact"),
  // NOT page-fullness — so pagination is robust to the server clamping a page
  // below the requested pageSize (the old `batch.length < pageSize` heuristic
  // silently truncated whenever pageSize exceeded the server cap).
  describe("is robust to the server clamping pages below pageSize (STAB-3)", () => {
    const serverMaxRows = 500;
    const clampedFetch = (total: number) => (offset: number, size: number) =>
      Promise.resolve({
        rows: Array.from(
          { length: Math.min(size, serverMaxRows, Math.max(0, total - offset)) },
          (_, i) => offset + i,
        ),
        total,
      });

    it("retrieves every row even when the server cap is BELOW pageSize", async () => {
      // pageSize 1000 > server cap 500: every page clamps to 500, but the exact
      // total drives the walk so all 1500 rows are collected (the old heuristic
      // would have stopped after page 0 with only 500).
      const { rows, truncated } = await fetchAllPages(clampedFetch(1500), 1000, 10);
      expect(rows).toHaveLength(1500);
      expect(truncated).toBe(false);
    });

    it("exits in a single round-trip when the whole window fits one page", async () => {
      const calls: number[] = [];
      const { rows } = await fetchAllPages(
        (offset, size) => {
          calls.push(offset);
          return Promise.resolve({
            rows: Array.from({ length: Math.min(size, 40 - offset) }, (_, i) => offset + i),
            total: 40,
          });
        },
        1000,
        10,
      );
      expect(rows).toHaveLength(40);
      expect(calls).toEqual([0]); // total (40) collected on page 0 → no extra request
    });
  });
});

// Issue #31: getEvents now reads the local clock instead of calling
// `client.rpc("now")`. Tests freeze the clock per-scenario via
// `createClient({ serverNow })` and we restore it after each test so
// scenarios stay isolated.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// Helpers to build a mock Supabase query-builder chain
// ---------------------------------------------------------------------------

/**
 * Creates a chainable query mock that records calls and returns provided data.
 * `count` defaults to the returned rows' length — mirroring an un-truncated,
 * un-paginated query — so callers only pass an explicit count when they want to
 * model a DB total that differs from the page slice (H3 pagination tests).
 */
function createQueryMock(resolvedData: unknown[], count: number = resolvedData.length) {
  const chain: Record<string, ReturnType<typeof vi.fn>> = {};
  const methods = [
    "select",
    "eq",
    "gt",
    "gte",
    "lt",
    "or",
    "in",
    "contains",
    "textSearch",
    "order",
    "range",
  ];
  for (const m of methods) {
    chain[m] = vi.fn().mockReturnThis();
  }
  // Terminal — returns the promise
  chain.then = undefined as never; // make it thenable via override below

  const result = { data: resolvedData, error: null, count };
  // Make the chain itself thenable so `await query` works
  const proxy = new Proxy(chain, {
    get(target, prop) {
      if (prop === "then") {
        return (resolve: (v: unknown) => void) => resolve(result);
      }
      return target[prop as string] ?? vi.fn().mockReturnValue(proxy);
    },
  });
  return proxy;
}

function createClient({
  eventsData = [] as unknown[],
  occurrencesData = [] as unknown[],
  eventsCount,
  occurrencesCount,
  serverNow = new Date("2026-04-18T08:00:00+08:00"),
}: {
  eventsData?: unknown[];
  occurrencesData?: unknown[];
  eventsCount?: number;
  occurrencesCount?: number;
  serverNow?: Date;
} = {}) {
  // Issue #31: getEvents now reads `new Date()` directly instead of an
  // RPC call, so we freeze the system clock here to control "now" in
  // each scenario. Tests reset the clock in afterEach.
  vi.setSystemTime(serverNow);

  const eventsQuery = createQueryMock(eventsData, eventsCount ?? eventsData.length);
  const occurrencesQuery = createQueryMock(
    occurrencesData,
    occurrencesCount ?? occurrencesData.length,
  );

  const client = {
    from: vi.fn().mockImplementation((table: string) => {
      if (table === "event_occurrences") return occurrencesQuery;
      return eventsQuery; // "events"
    }),
  };
  return { client: client as unknown, eventsQuery, occurrencesQuery };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("getEvents", () => {
  describe("non-recurring events (backward compatibility)", () => {
    it("returns non-recurring events from the events table", async () => {
      const fakeEvent = {
        id: "evt-1",
        title: "Concert",
        start_time: "2026-04-18T19:00:00+08:00",
        end_time: "2026-04-18T22:00:00+08:00",
        status: "active",
        is_recurring: false,
        venue: null,
      };
      const { client } = createClient({ eventsData: [fakeEvent] });

      const result = await getEvents(client as never, { date: "today" });

      expect(result.data).toHaveLength(1);
      expect(result.data[0].title).toBe("Concert");
      // No _occurrence_date on non-recurring
      expect(result.data[0]._occurrence_date).toBeUndefined();
    });

    it("filters by is_recurring=false on the events query", async () => {
      const { client, eventsQuery } = createClient();

      await getEvents(client as never, { date: "today" });

      // The events query should have .eq("is_recurring", false) called
      expect(eventsQuery.eq).toHaveBeenCalledWith("is_recurring", false);
    });

    it("sanitizes PostgREST metacharacters out of the search .or() clause (L2)", async () => {
      const { client, eventsQuery } = createClient();

      await getEvents(client as never, { date: "today", search: "foo),status.eq.cancelled(" });

      const orArg = eventsQuery.or.mock.calls
        .map((c: unknown[]) => c[0] as string)
        .find((s: string) => s.includes("title.ilike"));
      expect(orArg).toBeDefined();
      // The injected commas/parens must not survive into the filter grammar.
      expect(orArg).not.toContain("),status.eq");
      expect(orArg).toContain("title.ilike.%foo status.eq.cancelled%");
    });
  });

  describe("recurring events via event_occurrences", () => {
    it("queries event_occurrences table for recurring events", async () => {
      const { client } = createClient();

      await getEvents(client as never, { date: "today" });

      // Should query both tables
      expect((client as any).from).toHaveBeenCalledWith("events");
      expect((client as any).from).toHaveBeenCalledWith("event_occurrences");
    });

    it("returns recurring events with assembled timestamps and _occurrence_date", async () => {
      const recurringOcc = {
        date: "2026-04-18",
        start_time: "14:00:00",
        end_time: "16:00:00",
        event: {
          id: "evt-rec-1",
          title: "Weekly Yoga",
          start_time: "2026-04-11T14:00:00+08:00",
          end_time: "2026-04-11T16:00:00+08:00",
          status: "active",
          is_recurring: true,
          venue: null,
        },
      };

      const { client } = createClient({ occurrencesData: [recurringOcc] });

      const result = await getEvents(client as never, { date: "today" });

      const recurring = result.data.find((e) => e.id === "evt-rec-1");
      expect(recurring).toBeDefined();
      expect(recurring!._occurrence_date).toBe("2026-04-18");
      // Timestamps assembled from occurrence date + time
      expect(recurring!.start_time).toBe("2026-04-18T14:00:00+08:00");
      expect(recurring!.end_time).toBe("2026-04-18T16:00:00+08:00");
      // Parent series boundaries preserved alongside per-occurrence timestamps
      // so exhibition-level dedup can recover the full campaign window.
      expect(recurring!._parent_start_time).toBe("2026-04-11T14:00:00+08:00");
      expect(recurring!._parent_end_time).toBe("2026-04-11T16:00:00+08:00");
    });

    it("preserves null parent end_time on Daily-style recurring events", async () => {
      const recurringOcc = {
        date: "2026-05-01",
        start_time: null,
        end_time: null,
        event: {
          id: "evt-rec-daily",
          title: "Ranger Buddies Quest",
          start_time: "2026-04-30T16:00:00Z", // SGT midnight 2026-05-01
          end_time: null, // Daily / open-ended
          status: "active",
          is_recurring: true,
          source: "mandai",
          venue: null,
        },
      };

      const { client } = createClient({ occurrencesData: [recurringOcc] });

      const result = await getEvents(client as never, { date: "today" });

      const daily = result.data.find((e) => e.id === "evt-rec-daily");
      expect(daily).toBeDefined();
      expect(daily!._parent_start_time).toBe("2026-04-30T16:00:00Z");
      expect(daily!._parent_end_time).toBeNull();
    });

    it("extracts time from parent event when occurrence has no time", async () => {
      const recurringOcc = {
        date: "2026-04-18",
        start_time: null,
        end_time: null,
        event: {
          id: "evt-rec-2",
          title: "Art Exhibition",
          start_time: "2026-04-01T10:00:00+08:00",
          end_time: "2026-04-30T18:00:00+08:00",
          status: "active",
          is_recurring: true,
          venue: null,
        },
      };

      const { client } = createClient({ occurrencesData: [recurringOcc] });

      const result = await getEvents(client as never, { date: "today" });

      const recurring = result.data.find((e) => e.id === "evt-rec-2");
      expect(recurring).toBeDefined();
      expect(recurring!._occurrence_date).toBe("2026-04-18");
      // Extract time from parent (10:00 SGT), combine with occurrence date
      expect(recurring!.start_time).toBe("2026-04-18T10:00:00+08:00");
      // Extract end time from parent (18:00 SGT), combine with occurrence date
      expect(recurring!.end_time).toBe("2026-04-18T18:00:00+08:00");
    });

    it("falls back to midnight when parent start_time is also midnight", async () => {
      const recurringOcc = {
        date: "2026-04-18",
        start_time: null,
        end_time: null,
        event: {
          id: "evt-midnight",
          title: "All Day Event",
          start_time: "2026-04-01T00:00:00+08:00",
          end_time: "2026-04-30T00:00:00+08:00", // midnight-to-midnight = all-day
          status: "active",
          is_recurring: true,
          venue: null,
        },
      };

      const { client } = createClient({ occurrencesData: [recurringOcc] });

      const result = await getEvents(client as never, { date: "today" });

      const recurring = result.data.find((e) => e.id === "evt-midnight");
      expect(recurring).toBeDefined();
      // Parent is midnight = no meaningful time info, fall back to midnight
      expect(recurring!.start_time).toBe("2026-04-18T00:00:00+08:00");
      // Parent end_time is the SERIES boundary (Apr 30), not this occurrence's
      // session end — must NOT be inherited. Leaving end_time null lets
      // isEventOver use the start+3h default for over-detection, and the UI
      // simply renders this as an all-day occurrence with no end label.
      expect(recurring!.end_time).toBeNull();
    });

    it("does not inherit parent end_time when parent end is on a far-future date (series boundary)", async () => {
      // Esplanade Tour-style: parent is a year-long recurrence with
      // start_time = Jan 5 1pm, end_time = Dec 29 midnight (series boundary,
      // not a per-session end). For an occurrence on Apr 27 1pm, the
      // assembled end_time must NOT inherit Dec 29 — that would make
      // isEventOver always false and leak past sessions into upcoming filters.
      const wednesday = new Date("2026-04-29T10:00:00+08:00"); // after Apr 27
      const parent = {
        id: "evt-tour",
        title: "Esplanade Tour",
        start_time: "2026-01-05T13:00:00+08:00",
        end_time: "2026-12-29T00:00:00+08:00", // series boundary, midnight
        status: "active",
        is_recurring: true,
        venue: null,
      };
      const pastOcc = {
        date: "2026-04-27",
        start_time: "13:00:00",
        end_time: null,
        event: parent,
      };

      const { client } = createClient({
        serverNow: wednesday,
        occurrencesData: [pastOcc],
      });

      const result = await getEvents(client as never, { date: "week" });

      // The Apr 27 1pm occurrence is in the past (today Apr 29) and must be
      // filtered out by isEventOver (start + 3h default duration).
      expect(result.data.find((e) => e.id === "evt-tour")).toBeUndefined();
    });

    it("uses occurrence date with parent time for correct day (null time regression)", async () => {
      // Regression: occurrence on Apr 19 (Sunday) had null start_time.
      // Must use occurrence DATE + parent TIME (not parent's full timestamp).
      const sunday = new Date("2026-04-19T10:00:00+08:00");
      const recurringOcc = {
        date: "2026-04-19",
        start_time: null,
        end_time: null,
        event: {
          id: "evt-wrong-day",
          title: "Tuesday Workshop",
          start_time: "2026-04-21T10:00:00+08:00", // parent starts on Tuesday
          end_time: "2026-04-21T12:00:00+08:00",
          status: "active",
          is_recurring: true,
          category: ["others"],
          venue: null,
        },
      };

      const { client } = createClient({
        serverNow: sunday,
        occurrencesData: [recurringOcc],
      });

      const result = await getEvents(client as never, { date: "weekend" });

      const event = result.data.find((e) => e.id === "evt-wrong-day");
      expect(event).toBeDefined();
      // Uses occurrence date (Apr 19) + parent time (10:00), NOT parent's full timestamp
      expect(event!.start_time).toBe("2026-04-19T10:00:00+08:00");
      expect(event!.end_time).toBe("2026-04-19T12:00:00+08:00");
      expect(event!._occurrence_date).toBe("2026-04-19");
    });
  });

  describe("merged results", () => {
    it("merges non-recurring and recurring events", async () => {
      const nonRecurring = {
        id: "evt-1",
        title: "Concert",
        start_time: "2026-04-18T19:00:00+08:00",
        end_time: "2026-04-18T22:00:00+08:00",
        status: "active",
        is_recurring: false,
        venue: null,
      };
      const recurringOcc = {
        date: "2026-04-18",
        start_time: "14:00:00",
        end_time: "16:00:00",
        event: {
          id: "evt-rec-1",
          title: "Weekly Yoga",
          start_time: "2026-04-11T14:00:00+08:00",
          end_time: "2026-04-11T16:00:00+08:00",
          status: "active",
          is_recurring: true,
          venue: null,
        },
      };

      const { client } = createClient({
        eventsData: [nonRecurring],
        occurrencesData: [recurringOcc],
      });

      const result = await getEvents(client as never, { date: "today" });

      expect(result.data).toHaveLength(2);
      const titles = result.data.map((e) => e.title);
      expect(titles).toContain("Concert");
      expect(titles).toContain("Weekly Yoga");
    });

    it("keeps every occurrence of the same recurring event as a separate entry", async () => {
      // Esplanade Tour-style: same event_id has occurrences on Mon/Tue/Wed
      // within an upcoming week. The result must contain ONE entry per
      // occurrence, each carrying a distinct _occurrence_date and start_time.
      // (All occurrences chosen to be in the FUTURE so isEventOver doesn't
      // filter them — that is covered by a separate test.)
      const today = new Date("2026-04-19T10:00:00+08:00"); // Sunday
      const parent = {
        id: "evt-tour",
        title: "Esplanade Tour",
        start_time: "2026-01-05T13:00:00+08:00",
        end_time: "2026-12-29T00:00:00+08:00",
        status: "active",
        is_recurring: true,
        venue: null,
      };
      const occs = [
        { date: "2026-04-20", start_time: "13:00:00", end_time: null, event: parent },
        { date: "2026-04-21", start_time: "13:00:00", end_time: null, event: parent },
        { date: "2026-04-22", start_time: "13:00:00", end_time: null, event: parent },
      ];

      const { client } = createClient({
        serverNow: today,
        occurrencesData: occs,
      });

      const result = await getEvents(client as never, { date: "week" });

      const tourEntries = result.data.filter((e) => e.id === "evt-tour");
      expect(tourEntries).toHaveLength(3);
      const dates = tourEntries.map((e) => e._occurrence_date).sort();
      expect(dates).toEqual(["2026-04-20", "2026-04-21", "2026-04-22"]);
    });

    it("dedupes when the same event id appears in BOTH non-recurring and recurring queries", async () => {
      // Defensive: if data is inconsistent and the same event.id surfaces from
      // both events table and event_occurrences, keep the events-table entry
      // and drop the recurring one (avoids double-rendering).
      const conflict = {
        id: "evt-conflict",
        title: "Conflicted",
        start_time: "2026-04-22T19:00:00+08:00",
        end_time: "2026-04-22T22:00:00+08:00",
        status: "active",
        is_recurring: false,
        venue: null,
      };
      const occ = {
        date: "2026-04-22",
        start_time: "19:00:00",
        end_time: "22:00:00",
        event: { ...conflict, is_recurring: true },
      };

      const { client } = createClient({
        serverNow: new Date("2026-04-22T10:00:00+08:00"),
        eventsData: [conflict],
        occurrencesData: [occ],
      });

      const result = await getEvents(client as never, { date: "today" });

      const matches = result.data.filter((e) => e.id === "evt-conflict");
      expect(matches).toHaveLength(1);
      // Should be the non-recurring entry (no _occurrence_date)
      expect(matches[0]._occurrence_date).toBeUndefined();
    });

    it("count reflects the true DB total of both queries (non-recurring + occurrences)", async () => {
      const nonRecurring = {
        id: "evt-1",
        title: "Concert",
        start_time: "2026-04-18T19:00:00+08:00",
        end_time: "2026-04-18T22:00:00+08:00",
        status: "active",
        is_recurring: false,
        venue: null,
      };
      const recurringOcc = {
        date: "2026-04-18",
        start_time: "10:00:00",
        end_time: "11:00:00",
        event: {
          id: "evt-rec-1",
          title: "Morning Yoga",
          start_time: "2026-04-11T10:00:00+08:00",
          end_time: "2026-04-11T11:00:00+08:00",
          status: "active",
          is_recurring: true,
          venue: null,
        },
      };

      const { client } = createClient({
        eventsData: [nonRecurring],
        occurrencesData: [recurringOcc],
      });

      const result = await getEvents(client as never, { date: "today" });

      // Both fully returned this page → count == data length here.
      expect(result.count).toBe(2);
      expect(result.data.length).toBe(2);
    });

    it("count returns the true DB total, not the page slice, so load-more can trigger (H3)", async () => {
      // The page returns one row but 50 non-recurring events match in the DB.
      // Before the round-3 fix, getEvents returned count = filtered.length (=1),
      // making the home load-more gate `events.length < totalCount` permanently
      // false. count must reflect the real total so pagination works.
      const oneEvent = {
        id: "evt-page1",
        title: "Concert",
        start_time: "2026-04-18T19:00:00+08:00",
        end_time: "2026-04-18T22:00:00+08:00",
        status: "active",
        is_recurring: false,
        venue: null,
      };
      const { client } = createClient({
        eventsData: [oneEvent],
        eventsCount: 50,
        occurrencesData: [],
        occurrencesCount: 0,
      });

      const result = await getEvents(client as never, { date: "today", offset: 0, limit: 30 });

      expect(result.count).toBe(50);
      expect(result.count).toBeGreaterThan(result.data.length);
    });

    it("does not re-fetch recurring occurrences on load-more (offset>0), avoiding duplicates (H4)", async () => {
      // q2 has no offset — before the fix, every load-more re-pulled the whole
      // window's occurrences and appended them again. Recurring occurrences
      // belong only on the first page; later pages extend the non-recurring
      // (q1) list. The occurrence table must be queried count-only (head) on
      // offset>0 so no duplicate occurrence rows are emitted.
      const nonRecurring = {
        id: "evt-page2",
        title: "Concert",
        start_time: "2026-04-18T19:00:00+08:00",
        end_time: "2026-04-18T22:00:00+08:00",
        status: "active",
        is_recurring: false,
        venue: null,
      };
      const recurringOcc = {
        date: "2026-04-18",
        start_time: "10:00:00",
        end_time: "11:00:00",
        event: {
          id: "evt-rec-dup",
          title: "Morning Yoga",
          start_time: "2026-04-11T10:00:00+08:00",
          end_time: "2026-04-11T11:00:00+08:00",
          status: "active",
          is_recurring: true,
          venue: null,
        },
      };
      const { client, occurrencesQuery } = createClient({
        eventsData: [nonRecurring],
        eventsCount: 50,
        occurrencesData: [recurringOcc],
        occurrencesCount: 10,
      });

      const result = await getEvents(client as never, { date: "today", offset: 30, limit: 30 });

      // No recurring occurrence entries on a load-more page.
      expect(result.data.some((e) => e._occurrence_date)).toBe(false);
      // The occurrence table is queried count-only (head:true) on offset>0.
      const selectOpts = occurrencesQuery.select.mock.calls[0]?.[1] as
        | { head?: boolean }
        | undefined;
      expect(selectOpts?.head).toBe(true);
      // Total still counts the recurring occurrences (stable across pages).
      expect(result.count).toBe(60);
    });

    it("hasMore is false when Query 1 returns a short page, even if count over-counts (M4)", async () => {
      // The over-counted `total` (r1.count + r2count, ignoring display-time
      // isEventOver filtering + dedup) previously kept the load-more gate
      // `events.length < totalCount` true forever → repeated empty fetches.
      // hasMore is driven by Query 1 page-fullness instead: one row < limit 30
      // ⇒ no more pages, regardless of the inflated count.
      const oneEvent = {
        id: "evt-short",
        title: "Concert",
        start_time: "2026-04-18T19:00:00+08:00",
        end_time: "2026-04-18T22:00:00+08:00",
        status: "active",
        is_recurring: false,
        venue: null,
      };
      const { client } = createClient({
        eventsData: [oneEvent],
        eventsCount: 50,
        occurrencesData: [],
        occurrencesCount: 0,
      });

      const result = await getEvents(client as never, { date: "today", offset: 0, limit: 30 });

      // count (50 DB total) still exceeds the single displayed row — the old
      // `events.length < totalCount` gate would show "Load more" forever.
      expect(result.count).toBe(50);
      expect(result.count).toBeGreaterThan(result.data.length);
      expect(result.hasMore).toBe(false); // but load-more stops at the true end
    });

    it("hasMore is true when Query 1 fills its page (another page may exist)", async () => {
      const fullPage = Array.from({ length: 30 }, (_, i) => ({
        id: `evt-${i}`,
        title: "Concert",
        start_time: "2026-04-18T19:00:00+08:00",
        end_time: "2026-04-18T22:00:00+08:00",
        status: "active",
        is_recurring: false,
        venue: null,
      }));
      const { client } = createClient({
        eventsData: fullPage,
        eventsCount: 200,
        occurrencesData: [],
        occurrencesCount: 0,
      });

      const result = await getEvents(client as never, { date: "today", offset: 0, limit: 30 });

      expect(result.hasMore).toBe(true);
    });
  });

  describe("weekend filter", () => {
    it("on Sunday, shows only Sunday (not past Saturday)", async () => {
      // Sunday Apr 19, 2026 SGT
      const sunday = new Date("2026-04-19T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: sunday });

      await getEvents(client as never, { date: "weekend" });

      // start_time < Mon Apr 20 00:00 SGT = Apr 19 16:00 UTC
      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg).toBeDefined();
      expect(ltArg![1]).toBe("2026-04-19T16:00:00.000Z");

      // Overlap clause references Sun Apr 19 00:00 SGT = Apr 18 16:00 UTC as range start
      const orArg = eventsQuery.or.mock.calls
        .map((c: unknown[]) => c[0] as string)
        .find((s: string) => s.includes("end_time.gte"));
      expect(orArg).toContain("2026-04-18T16:00:00.000Z");
    });

    it("on Saturday, shows Sat-Sun", async () => {
      // Saturday Apr 18, 2026 SGT
      const saturday = new Date("2026-04-18T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: saturday });

      await getEvents(client as never, { date: "weekend" });

      // start_time < Mon Apr 20 00:00 SGT = Apr 19 16:00 UTC
      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg![1]).toBe("2026-04-19T16:00:00.000Z");

      // Overlap clause references Sat Apr 18 00:00 SGT = Apr 17 16:00 UTC as range start
      const orArg = eventsQuery.or.mock.calls
        .map((c: unknown[]) => c[0] as string)
        .find((s: string) => s.includes("end_time.gte"));
      expect(orArg).toContain("2026-04-17T16:00:00.000Z");
    });

    it("on Wednesday, shows this coming Sat-Sun", async () => {
      // Wednesday Apr 22, 2026 SGT
      const wednesday = new Date("2026-04-22T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: wednesday });

      await getEvents(client as never, { date: "weekend" });

      // start_time < end (Mon Apr 27 00:00 SGT = Apr 26 16:00 UTC)
      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg![1]).toBe("2026-04-26T16:00:00.000Z");

      // overlap clause references end_time >= range start (Sat Apr 25 00:00 SGT = Apr 24 16:00 UTC)
      const orArg = eventsQuery.or.mock.calls
        .map((c: unknown[]) => c[0] as string)
        .find((s: string) => s.includes("end_time.gte"));
      expect(orArg).toContain("2026-04-24T16:00:00.000Z");
    });

    it("includes long-running exhibition that started before Saturday", async () => {
      // Wednesday Apr 22; exhibition runs Jan 1 → Aug 30, 2026
      const wednesday = new Date("2026-04-22T10:00:00+08:00");
      const exhibition = {
        id: "evt-exh-1",
        title: "Tulipmania at Gardens by the Bay",
        start_time: "2026-01-01T00:00:00+08:00",
        end_time: "2026-08-30T00:00:00+08:00",
        status: "active",
        is_recurring: false,
        venue: null,
      };
      const { client } = createClient({
        serverNow: wednesday,
        eventsData: [exhibition],
      });

      const result = await getEvents(client as never, { date: "weekend" });

      // The exhibition (start before Saturday, end after Saturday) should appear
      expect(result.data.find((e) => e.id === "evt-exh-1")).toBeDefined();
    });

    it("week filter includes event whose interval overlaps the week", async () => {
      const wednesday = new Date("2026-04-22T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: wednesday });

      await getEvents(client as never, { date: "week" });

      // start_time < end (Mon Apr 27 00:00 SGT = Apr 26 16:00 UTC)
      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg![1]).toBe("2026-04-26T16:00:00.000Z");

      // overlap clause references end_time >= range start (Mon Apr 20 00:00 SGT = Apr 19 16:00 UTC)
      const orArg = eventsQuery.or.mock.calls
        .map((c: unknown[]) => c[0] as string)
        .find((s: string) => s.includes("end_time.gte"));
      expect(orArg).toContain("2026-04-19T16:00:00.000Z");
    });
  });

  describe("week filter (Mon-Sun calendar week)", () => {
    function getRangeStart(eventsQuery: any): string | undefined {
      // Range start now lives inside the overlap `.or()` clause as `end_time.gte.<iso>`.
      const orArg = eventsQuery.or.mock.calls
        .map((c: unknown[]) => c[0] as string)
        .find((s: string) => s.includes("end_time.gte"));
      const m = orArg?.match(/end_time\.gte\.([^,)]+)/);
      return m?.[1];
    }

    it("on Wednesday, shows this Monday through Sunday", async () => {
      const wednesday = new Date("2026-04-22T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: wednesday });

      await getEvents(client as never, { date: "week" });

      expect(getRangeStart(eventsQuery)).toBe("2026-04-19T16:00:00.000Z"); // Mon Apr 20 00:00 SGT

      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg![1]).toBe("2026-04-26T16:00:00.000Z"); // Mon Apr 27 00:00 SGT
    });

    it("on Monday, shows full week Mon-Sun", async () => {
      const monday = new Date("2026-04-20T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: monday });

      await getEvents(client as never, { date: "week" });

      expect(getRangeStart(eventsQuery)).toBe("2026-04-19T16:00:00.000Z"); // Mon Apr 20 00:00 SGT

      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg![1]).toBe("2026-04-26T16:00:00.000Z"); // Mon Apr 27 00:00 SGT
    });

    it("on Sunday, shows this Monday through Sunday", async () => {
      const sunday = new Date("2026-04-26T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: sunday });

      await getEvents(client as never, { date: "week" });

      expect(getRangeStart(eventsQuery)).toBe("2026-04-19T16:00:00.000Z"); // Mon Apr 20 00:00 SGT

      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg![1]).toBe("2026-04-26T16:00:00.000Z"); // Mon Apr 27 00:00 SGT
    });

    it("week filter includes overlap clause (end_time >= range start)", async () => {
      const { client, eventsQuery } = createClient({
        serverNow: new Date("2026-04-22T10:00:00+08:00"),
      });
      await getEvents(client as never, { date: "week" });

      const hasOverlapClause = eventsQuery.or.mock.calls.some(
        (c: unknown[]) => typeof c[0] === "string" && (c[0] as string).includes("end_time.gte"),
      );
      expect(hasOverlapClause).toBe(true);
    });

    it("computes preset window bounds with UTC day math — immune to browser DST (STAB-1)", async () => {
      // SGT 2026-03-08 (Sunday) — the US spring-forward day. The "week" window's
      // next-Monday end bound is sod+1day; browser-local setDate("+1d") in
      // America/New_York crossed the 02:00 DST transition and landed the bound at
      // 15:00Z (23h) instead of the correct 16:00Z (SGT midnight), dropping the
      // last SGT hour of the window. ms-based math on the +08:00 instant is exact.
      const origTZ = process.env.TZ;
      process.env.TZ = "America/New_York";
      try {
        const { client, eventsQuery } = createClient({
          serverNow: new Date("2026-03-08T10:00:00+08:00"),
        });
        await getEvents(client as never, { date: "week" });
        const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
        expect(ltArg![1]).toBe("2026-03-08T16:00:00.000Z");
      } finally {
        process.env.TZ = origTZ;
      }
    });
  });

  describe("next-week filter (next Mon-Sun calendar week)", () => {
    function getRangeStart(eventsQuery: any): string | undefined {
      const orArg = eventsQuery.or.mock.calls
        .map((c: unknown[]) => c[0] as string)
        .find((s: string) => s.includes("end_time.gte"));
      const m = orArg?.match(/end_time\.gte\.([^,)]+)/);
      return m?.[1];
    }

    it("on Sunday Apr 19, shows Apr 20-26 (next Mon-Sun)", async () => {
      const sunday = new Date("2026-04-19T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: sunday });

      await getEvents(client as never, { date: "next-week" });

      expect(getRangeStart(eventsQuery)).toBe("2026-04-19T16:00:00.000Z"); // Mon Apr 20 00:00 SGT

      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg![1]).toBe("2026-04-26T16:00:00.000Z"); // Mon Apr 27 00:00 SGT
    });

    it("on Saturday Apr 18, shows Apr 20-26 (next Mon-Sun)", async () => {
      const saturday = new Date("2026-04-18T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: saturday });

      await getEvents(client as never, { date: "next-week" });

      expect(getRangeStart(eventsQuery)).toBe("2026-04-19T16:00:00.000Z"); // Mon Apr 20 00:00 SGT
    });

    it("on Wednesday Apr 22, shows Apr 27-May 3 (next Mon-Sun)", async () => {
      const wednesday = new Date("2026-04-22T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: wednesday });

      await getEvents(client as never, { date: "next-week" });

      expect(getRangeStart(eventsQuery)).toBe("2026-04-26T16:00:00.000Z"); // Mon Apr 27 00:00 SGT

      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg![1]).toBe("2026-05-03T16:00:00.000Z"); // Mon May 4 00:00 SGT
    });

    it("next-week filter includes overlap clause (end_time >= range start)", async () => {
      const { client, eventsQuery } = createClient({
        serverNow: new Date("2026-04-19T10:00:00+08:00"),
      });
      await getEvents(client as never, { date: "next-week" });

      const hasOverlapClause = eventsQuery.or.mock.calls.some(
        (c: unknown[]) => typeof c[0] === "string" && (c[0] as string).includes("end_time.gte"),
      );
      expect(hasOverlapClause).toBe(true);
    });
  });

  // Issue #45 — home page arbitrary date-range filter. `from`/`to` are
  // YYYY-MM-DD (SGT day bounds) and take precedence over the discrete
  // `date` preset when either bound is set.
  describe("custom date range (from/to)", () => {
    function getRangeStart(eventsQuery: any): string | undefined {
      const orArg = eventsQuery.or.mock.calls
        .map((c: unknown[]) => c[0] as string)
        .find((s: string) => s.includes("end_time.gte"));
      const m = orArg?.match(/end_time\.gte\.([^,)]+)/);
      return m?.[1];
    }

    it("filters events to the [from, to] window (inclusive of the to-day)", async () => {
      const wednesday = new Date("2026-04-22T10:00:00+08:00");
      const { client, eventsQuery, occurrencesQuery } = createClient({ serverNow: wednesday });

      await getEvents(client as never, { from: "2026-07-18", to: "2026-07-24" });

      // start_time < Jul 25 00:00 SGT = Jul 24 16:00 UTC (to-day inclusive)
      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg![1]).toBe("2026-07-24T16:00:00.000Z");
      // overlap clause references Jul 18 00:00 SGT = Jul 17 16:00 UTC as range start
      expect(getRangeStart(eventsQuery)).toBe("2026-07-17T16:00:00.000Z");

      // Occurrence query bounded to the same SGT day window
      expect(occurrencesQuery.gte).toHaveBeenCalledWith("date", "2026-07-18");
      expect(occurrencesQuery.lt).toHaveBeenCalledWith("date", "2026-07-25");
    });

    it("takes precedence over the discrete date preset", async () => {
      const wednesday = new Date("2026-04-22T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: wednesday });

      await getEvents(client as never, { date: "today", from: "2026-07-18", to: "2026-07-24" });

      // Bounds come from the range, not from "today" (Apr 22)
      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg![1]).toBe("2026-07-24T16:00:00.000Z");
      const orArgs = eventsQuery.or.mock.calls.map((c: unknown[]) => c[0] as string);
      expect(orArgs.join()).not.toContain("2026-04-21T16:00:00.000Z");
    });

    it("from-only range gets an implicit 30-day horizon — NOT open-ended (review F3)", async () => {
      // Deliberate behaviour change: a from-only range used to drop the
      // upper bound entirely, which made q2 fetch every future occurrence
      // of every recurring event unordered — past PostgREST's max-rows cap
      // that silently truncates to non-deterministic missing days. The open
      // end now caps at from+30d, matching the picker's maxAheadDays.
      const wednesday = new Date("2026-04-22T10:00:00+08:00");
      const { client, eventsQuery, occurrencesQuery } = createClient({ serverNow: wednesday });

      await getEvents(client as never, { from: "2026-07-18" });

      expect(getRangeStart(eventsQuery)).toBe("2026-07-17T16:00:00.000Z");
      // Upper bound = Jul 18 + 31d midnight SGT (day window Jul 18…Aug 17
      // inclusive — the same shape as the Next 30 days preset).
      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg![1]).toBe("2026-08-17T16:00:00.000Z");
      expect(occurrencesQuery.gte).toHaveBeenCalledWith("date", "2026-07-18");
      expect(occurrencesQuery.lt).toHaveBeenCalledWith("date", "2026-08-18");
    });

    it("orders the occurrence query by date so any row-cap truncation is deterministic (review F3)", async () => {
      const { client, occurrencesQuery } = createClient({
        serverNow: new Date("2026-04-22T10:00:00+08:00"),
      });

      await getEvents(client as never, { from: "2026-07-18" });

      expect(occurrencesQuery.order).toHaveBeenCalledWith("date", { ascending: true });
    });

    it("computes the to+1d upper bound with UTC day math — immune to browser DST (review F4)", async () => {
      // 2026-03-08 is the US spring-forward day. Browser-local setDate made
      // "+1 day" 23h in America/New_York, landing the bound at 15:00Z
      // instead of 16:00Z and excluding every recurring occurrence on the
      // last selected day. SGT has no DST; the browser zone does.
      const origTZ = process.env.TZ;
      process.env.TZ = "America/New_York";
      try {
        const { client, eventsQuery, occurrencesQuery } = createClient({
          serverNow: new Date("2026-03-02T10:00:00+08:00"),
        });

        await getEvents(client as never, { from: "2026-03-05", to: "2026-03-08" });

        const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
        expect(ltArg![1]).toBe("2026-03-08T16:00:00.000Z");
        expect(occurrencesQuery.lt).toHaveBeenCalledWith("date", "2026-03-09");
      } finally {
        process.env.TZ = origTZ;
      }
    });

    it("to-only range starts from today (SGT)", async () => {
      const wednesday = new Date("2026-04-22T10:00:00+08:00");
      const { client, eventsQuery, occurrencesQuery } = createClient({ serverNow: wednesday });

      await getEvents(client as never, { to: "2026-07-24" });

      // Range start defaults to today Apr 22 00:00 SGT = Apr 21 16:00 UTC
      expect(getRangeStart(eventsQuery)).toBe("2026-04-21T16:00:00.000Z");
      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg![1]).toBe("2026-07-24T16:00:00.000Z");
      expect(occurrencesQuery.gte).toHaveBeenCalledWith("date", "2026-04-22");
    });

    it("drops already-ended events inside the range (like other non-today filters)", async () => {
      const pastEvent = {
        id: "evt-range-past",
        title: "Yesterday Workshop",
        start_time: "2026-04-21T02:00:00Z", // Tue 10:00 SGT
        end_time: "2026-04-21T04:00:00Z", // Tue 12:00 SGT
        status: "active",
        is_recurring: false,
        venue: null,
      };
      const futureEvent = {
        id: "evt-range-future",
        title: "Friday Workshop",
        start_time: "2026-04-24T05:00:00Z", // Fri 13:00 SGT
        end_time: "2026-04-24T07:00:00Z",
        status: "active",
        is_recurring: false,
        venue: null,
      };
      const { client } = createClient({
        eventsData: [pastEvent, futureEvent],
        serverNow: new Date("2026-04-22T10:00:00+08:00"),
      });

      const result = await getEvents(client as never, { from: "2026-04-21", to: "2026-04-25" });

      expect(result.data.find((e) => e.id === "evt-range-past")).toBeUndefined();
      expect(result.data.find((e) => e.id === "evt-range-future")).toBeDefined();
    });

    it("ignores malformed bounds and falls back to the date preset", async () => {
      const { client, eventsQuery } = createClient({
        serverNow: new Date("2026-04-22T10:00:00+08:00"),
      });

      await getEvents(client as never, { date: "today", from: "18/07/2026" as never });

      // Falls back to "today" (Apr 22 00:00 SGT = Apr 21 16:00 UTC)
      const orArg = eventsQuery.or.mock.calls[0]?.[0] as string;
      expect(orArg).toContain("2026-04-21T16:00:00.000Z");
    });

    it("ignores shape-valid but semantically-invalid bounds (2026-13-01)", async () => {
      const { client, eventsQuery } = createClient({
        serverNow: new Date("2026-04-22T10:00:00+08:00"),
      });

      // Passes a YYYY-MM-DD shape check but is not a real calendar date —
      // must not reach getCustomRange (whose toISOString would throw).
      await getEvents(client as never, { date: "today", from: "2026-13-01", to: "2026-02-30" });

      const orArg = eventsQuery.or.mock.calls[0]?.[0] as string;
      expect(orArg).toContain("2026-04-21T16:00:00.000Z");
    });

    it("ignores an inverted from > to window and falls back to the date preset", async () => {
      const { client, eventsQuery } = createClient({
        serverNow: new Date("2026-04-22T10:00:00+08:00"),
      });

      await getEvents(client as never, { date: "today", from: "2026-07-20", to: "2026-07-10" });

      const orArg = eventsQuery.or.mock.calls[0]?.[0] as string;
      expect(orArg).toContain("2026-04-21T16:00:00.000Z");
    });

    it("mockDate drives the default start of a to-only range", async () => {
      const { client, eventsQuery } = createClient({
        serverNow: new Date("2026-04-18T08:00:00+08:00"),
      });

      await getEvents(client as never, { to: "2026-07-24", mockDate: "2026-04-22T14:00:00" });

      // Default start comes from mockDate (Apr 22), not real now (Apr 18)
      expect(getRangeStart(eventsQuery)).toBe("2026-04-21T16:00:00.000Z");
    });
  });

  describe("past filter", () => {
    it("does not query event_occurrences for past filter", async () => {
      const { client } = createClient({
        serverNow: new Date("2026-04-18T08:00:00+08:00"),
      });

      await getEvents(client as never, { date: "past" });

      // For past filter, we still call from("events") but should skip occurrences
      const fromCalls = (client as any).from.mock.calls.map((c: unknown[]) => c[0]);
      expect(fromCalls).toContain("events");
      expect(fromCalls).not.toContain("event_occurrences");
    });
  });

  describe("mockDate (dev-only datetime override)", () => {
    it("uses mockDate as serverNow when provided", async () => {
      // Real server time is Apr 18, but mockDate says Apr 22 (Wednesday) 14:00 SGT
      const { client, eventsQuery } = createClient({
        serverNow: new Date("2026-04-18T08:00:00+08:00"),
      });

      await getEvents(client as never, {
        date: "today",
        mockDate: "2026-04-22T14:00:00",
      });

      // The "today" range should be based on Apr 22, not Apr 18
      const orArg = eventsQuery.or.mock.calls[0]?.[0] as string;
      // Apr 22 00:00 SGT = Apr 21 16:00 UTC
      expect(orArg).toContain("2026-04-21T16:00:00.000Z");
      // Should NOT contain Apr 18 dates
      expect(orArg).not.toContain("2026-04-17T16:00:00.000Z");
    });

    it("mockDate affects week filter day-of-week logic", async () => {
      // mockDate is Wednesday Apr 22 → "week" should be Mon Apr 20 → Mon Apr 27
      const { client, eventsQuery } = createClient({
        serverNow: new Date("2026-04-19T08:00:00+08:00"), // Sunday
      });

      await getEvents(client as never, {
        date: "week",
        mockDate: "2026-04-22T10:00:00", // Wednesday
      });

      // Range start lives in the overlap `or` clause as `end_time.gte.<iso>`.
      const orArg = eventsQuery.or.mock.calls
        .map((c: unknown[]) => c[0] as string)
        .find((s: string) => s.includes("end_time.gte"));
      // Should start from Mon Apr 20, not Wed Apr 22
      expect(orArg).toContain("2026-04-19T16:00:00.000Z"); // Mon Apr 20 00:00 SGT
    });

    it("today filter keeps already-ended events so 'Ended' time sections stay visible", async () => {
      // mockDate at 22:00 SGT — an event ending at 21:00 has finished, but
      // for "today" filter we keep it visible so the Early Birds /
      // Afternoon Plans sections stay populated all day. The UI dims
      // ended sections and shows an "Ended" badge.
      const eveningEvent = {
        id: "evt-1",
        title: "Evening Show",
        start_time: "2026-04-22T11:00:00Z", // 19:00 SGT
        end_time: "2026-04-22T13:00:00Z", // 21:00 SGT
        status: "active",
        is_recurring: false,
        venue: null,
      };
      const { client } = createClient({
        eventsData: [eveningEvent],
        serverNow: new Date("2026-04-22T08:00:00+08:00"), // morning
      });

      const result = await getEvents(client as never, {
        date: "today",
        mockDate: "2026-04-22T22:00:00", // 22:00 SGT — after event ends
      });

      // Today filter keeps the ended event so the section still renders.
      expect(result.data).toHaveLength(1);
      expect(result.data[0].id).toBe("evt-1");
    });

    it("non-today filters still drop already-ended events from the result", async () => {
      // Regression guard: the today-keeps-ended-events change must not leak
      // into week / weekend / next-week, which should still strip past
      // occurrences so users only see attendable sessions in the future
      // window.
      const pastEvent = {
        id: "evt-past",
        title: "Past Workshop",
        start_time: "2026-04-21T01:00:00Z", // Mon 09:00 SGT
        end_time: "2026-04-21T03:00:00Z", // Mon 11:00 SGT
        status: "active",
        is_recurring: false,
        venue: null,
      };
      const futureEvent = {
        id: "evt-future",
        title: "Future Workshop",
        start_time: "2026-04-25T05:00:00Z", // Fri 13:00 SGT
        end_time: "2026-04-25T07:00:00Z", // Fri 15:00 SGT
        status: "active",
        is_recurring: false,
        venue: null,
      };
      const { client } = createClient({
        eventsData: [pastEvent, futureEvent],
        serverNow: new Date("2026-04-22T22:00:00+08:00"), // Wed 22:00 SGT
      });

      const result = await getEvents(client as never, { date: "week" });
      expect(result.data.find((e) => e.id === "evt-past")).toBeUndefined();
      expect(result.data.find((e) => e.id === "evt-future")).toBeDefined();
    });

    it("ignores invalid mockDate format", async () => {
      const { client, eventsQuery } = createClient({
        serverNow: new Date("2026-04-18T08:00:00+08:00"),
      });

      await getEvents(client as never, {
        date: "today",
        mockDate: "not-a-date",
      });

      // Should fall back to real serverNow (Apr 18)
      const orArg = eventsQuery.or.mock.calls[0]?.[0] as string;
      expect(orArg).toContain("2026-04-17T16:00:00.000Z"); // Apr 18 00:00 SGT
    });
  });

  // -------------------------------------------------------------------------
  // A search is a LOOKUP, not a browse. Reported 2026-09-12 against
  // /?date=weekend&category=tech&search=ai: the hero read "5 events" and the
  // list rendered 2. All five matched the DB window; the three missing ones had
  // ENDED earlier that same Saturday, so `isEventOver` stripped them from
  // `data` while `count` — the pre-filter DB total (see the `total` note at the
  // end of getEvents) — still counted them. Hiding a named thing the user
  // explicitly asked for is the wrong answer to "where is my event": the search
  // path now KEEPS ended rows and the card greys them with an "Ended" badge, so
  // the stat and the list agree again.
  describe("search keeps already-ended events", () => {
    // Mirrors the reported rows (onepa "Tanglin CC AI Ready workshop" and
    // "Kembangan YN AI Character Design") at the hour the screenshot was taken.
    const SAT_2155 = new Date("2026-09-12T21:55:00+08:00");
    const endedThisAfternoon = {
      id: "evt-ended",
      title: "Tanglin CC AI Ready workshop",
      start_time: "2026-09-12T01:00:00Z", // Sat 09:00 SGT
      end_time: "2026-09-12T05:30:00Z", // Sat 13:30 SGT — over by 21:55
      status: "active",
      is_recurring: false,
      venue: null,
    };
    const stillToCome = {
      id: "evt-live",
      title: "Kembangan YN AI Character Design",
      start_time: "2026-09-13T05:00:00Z", // Sun 13:00 SGT
      end_time: "2026-09-13T07:00:00Z",
      status: "active",
      is_recurring: false,
      venue: null,
    };

    it("keeps them in a multi-day window, so count and data agree", async () => {
      const { client } = createClient({
        eventsData: [endedThisAfternoon, stillToCome],
        serverNow: SAT_2155,
      });

      const result = await getEvents(client as never, { date: "weekend", search: "ai" });

      expect(result.data.map((e) => e.id)).toEqual(["evt-ended", "evt-live"]);
      // The whole point: the hero stat no longer over-reports the list.
      expect(result.count).toBe(result.data.length);
    });

    it("still drops the same ended row when no search is active", async () => {
      const { client } = createClient({
        eventsData: [endedThisAfternoon, stillToCome],
        serverNow: SAT_2155,
      });

      const result = await getEvents(client as never, { date: "weekend" });

      expect(result.data.map((e) => e.id)).toEqual(["evt-live"]);
    });

    it("keeps them for a custom from/to range too", async () => {
      // `hasRange` takes precedence over the `date` preset, so the carve-out
      // must key off the search — not off whichever window branch ran.
      const { client } = createClient({
        eventsData: [endedThisAfternoon, stillToCome],
        serverNow: SAT_2155,
      });

      const result = await getEvents(client as never, {
        from: "2026-09-12",
        to: "2026-09-13",
        search: "ai",
      });

      expect(result.data.map((e) => e.id)).toEqual(["evt-ended", "evt-live"]);
    });

    it("does NOT keep them when the search sanitizes away to nothing", async () => {
      // sanitizeSearch strips the PostgREST metacharacters; `search: "***"`
      // leaves an empty string, which means no search clause reached the query.
      // Keying the carve-out off the RAW input would widen the result set for
      // a query that was never applied.
      const { client } = createClient({
        eventsData: [endedThisAfternoon, stillToCome],
        serverNow: SAT_2155,
      });

      const result = await getEvents(client as never, { date: "weekend", search: "***" });

      expect(result.data.map((e) => e.id)).toEqual(["evt-live"]);
    });

    it("does NOT keep them for concertsOnly, which has no Ended treatment", async () => {
      // The concert rail is a shelf of what is coming up. It renders through
      // ConcertCard, which has no greyed/Ended state, so a past concert there
      // is indistinguishable noise rather than an answered lookup.
      const { client } = createClient({
        eventsData: [endedThisAfternoon, stillToCome],
        serverNow: SAT_2155,
      });

      const result = await getEvents(client as never, { concertsOnly: true, search: "ai" });

      expect(result.data.map((e) => e.id)).toEqual(["evt-live"]);
    });
  });

  // fetchAll — the home page must show the WHOLE window, not the first
  // `limit` rows: Query 1 orders by raw start_time ascending, so ongoing
  // long-runners (months-old start_times) monopolise the head of page 1 and
  // every non-recurring event after mid-morning fell behind the "Load more"
  // gate once a day exceeded the page size (353 events on 2026-08-01; the
  // afternoon "Walk & Dine: Rail Corridor" report). With fetchAll, Query 1
  // walks pages via fetchAllPages driven by the exact count — robust to the
  // PostgREST db-max-rows clamp (limit=1M returns 1000 rows, so a giant
  // single page is NOT a fix; it silently truncates AND kills hasMore).
  describe("fetchAll (whole-window Query 1)", () => {
    /**
     * Page-aware events-table mock: `from("events")` returns a FRESH builder
     * per call (PostgREST builders are single-use, and the fetch-all walk
     * issues one builder per page). `.range(from, to)` slices `allEvents`,
     * clamped to `serverMaxRows` per response — modelling the PostgREST
     * db-max-rows cap that ignores how many rows the client asked for.
     */
    function createPagedClient({
      allEvents,
      serverMaxRows = 2,
      occurrencesData = [] as unknown[],
      serverNow = new Date("2026-04-18T08:00:00+08:00"),
    }: {
      allEvents: unknown[];
      serverMaxRows?: number;
      occurrencesData?: unknown[];
      serverNow?: Date;
    }) {
      vi.setSystemTime(serverNow);
      const rangeCalls: Array<[number, number]> = [];
      const makeEventsChain = () => {
        let from = 0;
        let to = 0;
        const chain: Record<string, unknown> = {};
        for (const m of ["select", "eq", "gte", "lt", "or", "contains", "order"]) {
          chain[m] = vi.fn().mockImplementation(() => chain);
        }
        chain.range = vi.fn().mockImplementation((f: number, t: number) => {
          from = f;
          to = t;
          rangeCalls.push([f, t]);
          return chain;
        });
        chain.then = (resolve: (v: unknown) => void) => {
          const clamped = Math.min(to - from + 1, serverMaxRows);
          return resolve({
            data: allEvents.slice(from, from + clamped),
            error: null,
            count: allEvents.length,
          });
        };
        return chain;
      };
      const occurrencesQuery = createQueryMock(occurrencesData, occurrencesData.length);
      const client = {
        from: vi
          .fn()
          .mockImplementation((table: string) =>
            table === "event_occurrences" ? occurrencesQuery : makeEventsChain(),
          ),
      };
      return { client: client as unknown, rangeCalls, occurrencesQuery };
    }

    const evt = (i: number) => ({
      id: `evt-${i}`,
      title: `Event ${i}`,
      start_time: "2026-04-18T19:00:00+08:00",
      end_time: "2026-04-18T22:00:00+08:00",
      status: "active",
      is_recurring: false,
      venue: null,
    });

    it("walks every Query-1 page past the server row clamp and returns the whole window", async () => {
      // 5 rows match; the server clamps every page to 2 rows regardless of the
      // requested size. A single-page fetch would return 2 rows and hasMore
      // logic would misfire; the walk must collect all 5.
      const { client, rangeCalls } = createPagedClient({
        allEvents: Array.from({ length: 5 }, (_, i) => evt(i)),
        serverMaxRows: 2,
      });

      const result = await getEvents(client as never, { date: "today", fetchAll: true });

      expect(result.data.map((e) => e.id)).toEqual(["evt-0", "evt-1", "evt-2", "evt-3", "evt-4"]);
      expect(result.count).toBe(5);
      expect(result.hasMore).toBe(false);
      expect(result.nextOffset).toBe(5);
      // Offsets advance by rows actually collected (2+2+1), not page stride.
      expect(rangeCalls.map(([f]) => f)).toEqual([0, 2, 4]);
    });

    it("reports hasMore + nextOffset when the safety page cap truncates, and resumes from nextOffset", async () => {
      // 12 rows, 1 row per clamped page, cap of 10 pages → first call collects
      // 10 rows and flags more; a follow-up from nextOffset collects the rest.
      const allEvents = Array.from({ length: 12 }, (_, i) => evt(i));
      const { client } = createPagedClient({ allEvents, serverMaxRows: 1 });

      const first = await getEvents(client as never, { date: "today", fetchAll: true });
      expect(first.data).toHaveLength(10);
      expect(first.hasMore).toBe(true);
      expect(first.nextOffset).toBe(10);

      const rest = await getEvents(client as never, {
        date: "today",
        fetchAll: true,
        offset: first.nextOffset,
      });
      expect(rest.data.map((e) => e.id)).toEqual(["evt-10", "evt-11"]);
      expect(rest.hasMore).toBe(false);
      expect(rest.nextOffset).toBe(12);
    });

    it("still merges recurring occurrences on the first page", async () => {
      const recurringOcc = {
        date: "2026-04-18",
        start_time: "14:00:00",
        end_time: "16:00:00",
        event: {
          id: "evt-rec-1",
          title: "Weekly Yoga",
          start_time: "2026-04-11T14:00:00+08:00",
          end_time: "2026-04-11T16:00:00+08:00",
          status: "active",
          is_recurring: true,
          venue: null,
        },
      };
      const { client } = createPagedClient({
        allEvents: [evt(0), evt(1), evt(2)],
        serverMaxRows: 2,
        occurrencesData: [recurringOcc],
      });

      const result = await getEvents(client as never, { date: "today", fetchAll: true });

      expect(result.data.filter((e) => !e._occurrence_date)).toHaveLength(3);
      expect(result.data.find((e) => e.id === "evt-rec-1")?._occurrence_date).toBe("2026-04-18");
      expect(result.count).toBe(4);
    });

    it("ignores fetchAll for the past filter — the archive keeps offset/limit pagination", async () => {
      // The past branch has no lower bound on start_time (it is the full
      // history), so a whole-window walk would pull every event ever scraped.
      const over = (i: number) => ({
        ...evt(i),
        start_time: "2026-04-10T19:00:00+08:00",
        end_time: "2026-04-10T22:00:00+08:00",
      });
      const { client, rangeCalls } = createPagedClient({
        allEvents: Array.from({ length: 5 }, (_, i) => over(i)),
        serverMaxRows: 2,
      });

      const result = await getEvents(client as never, {
        date: "past",
        fetchAll: true,
        offset: 0,
        limit: 2,
      });

      // Exactly one page requested at the caller's offset/limit.
      expect(rangeCalls).toEqual([[0, 1]]);
      expect(result.data).toHaveLength(2);
      expect(result.hasMore).toBe(true);
      expect(result.nextOffset).toBe(2);
    });

    it("single-page mode (no fetchAll) is unchanged and reports nextOffset as the page stride", async () => {
      const { client, rangeCalls } = createPagedClient({
        allEvents: Array.from({ length: 5 }, (_, i) => evt(i)),
        serverMaxRows: 500,
      });

      const result = await getEvents(client as never, { date: "today", offset: 0, limit: 3 });

      expect(rangeCalls).toEqual([[0, 2]]);
      expect(result.data).toHaveLength(3);
      expect(result.hasMore).toBe(true); // page full → maybe more
      expect(result.nextOffset).toBe(3);
    });
  });

  // I4 — schedule_pattern flows through getEvents via the `select("*")`.
  // The consumer side (web UI time-line, JSON-LD emit) reads it
  // preferentially over inferring from event_occurrences.
  describe("schedule_pattern pass-through (I4)", () => {
    it("returns schedule_pattern from non-recurring query", async () => {
      const fakeEvent = {
        id: "evt-sp",
        title: "Weekly Workshop",
        start_time: "2026-04-18T19:00:00+08:00",
        end_time: "2026-04-18T21:00:00+08:00",
        status: "active",
        is_recurring: false,
        recurrence_pattern: null,
        schedule_pattern: {
          repeatFrequency: "P1W",
          byDay: ["WE"],
          startTime: "19:00",
          endTime: "21:00",
          scheduleTimezone: "Asia/Singapore",
        },
      };
      const { client } = createClient({ eventsData: [fakeEvent] });

      const result = await getEvents(client as never, { date: "today" });

      expect(result.data[0].schedule_pattern).toEqual({
        repeatFrequency: "P1W",
        byDay: ["WE"],
        startTime: "19:00",
        endTime: "21:00",
        scheduleTimezone: "Asia/Singapore",
      });
    });

    it("returns null schedule_pattern unchanged when DB has no pattern", async () => {
      const fakeEvent = {
        id: "evt-no-sp",
        title: "One-off",
        start_time: "2026-04-18T19:00:00+08:00",
        end_time: null,
        status: "active",
        is_recurring: false,
        schedule_pattern: null,
      };
      const { client } = createClient({ eventsData: [fakeEvent] });

      const result = await getEvents(client as never, { date: "today" });

      expect(result.data[0].schedule_pattern).toBeNull();
    });
  });
});

// ---------------------------------------------------------------------------
// #60 — the concert section's own query branch
// ---------------------------------------------------------------------------
//
// These assert the QUERY we emit, not the rows we get back. This package's
// tests are hand-written mocks: `createQueryMock` is a `mockReturnThis()`
// chain, so `.order()` does not actually sort and `.contains()` does not
// actually filter. Asserting returned rows would only re-check the fixture.
// The emitted query is the only thing this layer owns.
//
// "Future" for a concert read at 12:00 SGT on 15 Apr 2026, for both kinds of
// row: a one-night show by its start, a recurring one by an occurrence that has
// not started (#417). A start at today's midnight is an unknown time, so tonight's
// show is still ahead, stored either way (#430). A run stored as one row between two
// midnights is ahead until its last day is over: one pair per day it may have
// started, for a run of up to a week (#461).
const RUN_DAYS: [first: string, lasts: string[]][] = [
  ["08", ["14"]],
  ["09", ["14", "15"]],
  ["10", ["14", "15", "16"]],
  ["11", ["14", "15", "16", "17"]],
  ["12", ["14", "15", "16", "17", "18"]],
  ["13", ["14", "15", "16", "17", "18", "19"]],
];
const midnightAfter = (day: string) => `2026-04-${day}T16:00:00.000Z`; // 00:00 SGT, the next day
const RUNS_UNDER_WAY = RUN_DAYS.map(
  ([first, lasts]) =>
    `and(start_time.eq.${midnightAfter(first)},end_time.in.(${lasts.map(midnightAfter).join(",")}))`,
).join(",");
const FUTURE = [
  [
    "and(is_recurring.eq.false,start_time.gt.2026-04-15T04:00:00.000Z)," +
      "and(is_recurring.eq.false,start_time.eq.2026-04-14T16:00:00.000Z)," +
      "and(is_recurring.eq.true,event_occurrences.not.is.null)," +
      `and(is_recurring.eq.false,source.in.(sistic,sportshub),or(${RUNS_UNDER_WAY}))`,
  ],
  [
    "date.gt.2026-04-15,start_time.is.null,start_time.eq.00:00:00,start_time.gt.12:00:00",
    { referencedTable: "event_occurrences" },
  ],
];

describe("getEvents — concertsOnly (#60)", () => {
  const wednesday = new Date("2026-04-15T12:00:00+08:00");

  it("filters to future music and ignores the date window", async () => {
    const { client, eventsQuery, occurrencesQuery } = createClient({ serverNow: wednesday });

    await getEvents(client as never, { concertsOnly: true, date: "today" });

    expect(eventsQuery.or.mock.calls).toEqual(FUTURE);
    expect(eventsQuery.contains).toHaveBeenCalledWith("category", ["music"]);
    // No date window may be applied — bypassing it is the whole point.
    expect(eventsQuery.lt).not.toHaveBeenCalled();
    // And the occurrence query must not run at all.
    expect(occurrencesQuery.select).not.toHaveBeenCalled();
  });

  // The concert branch returns early, so it skips the shared category filter.
  // A caller's `category` would otherwise be silently dropped — no error, just
  // an unfiltered result that looks plausible.
  it("ANDs a caller category on top of music", async () => {
    const { client, eventsQuery } = createClient({ serverNow: wednesday });

    await getEvents(client as never, { concertsOnly: true, category: "family" });

    expect(eventsQuery.contains).toHaveBeenCalledWith("category", ["music"]);
    expect(eventsQuery.contains).toHaveBeenCalledWith("category", ["family"]);
  });

  it("does not re-apply music when the caller already asked for music", async () => {
    const { client, eventsQuery } = createClient({ serverNow: wednesday });

    await getEvents(client as never, { concertsOnly: true, category: "music" });

    const musicCalls = eventsQuery.contains.mock.calls.filter(
      (c: unknown[]) => JSON.stringify(c) === JSON.stringify(["category", ["music"]]),
    );
    expect(musicCalls).toHaveLength(1);
  });

  it("still applies a search term inside the concert branch", async () => {
    const { client, eventsQuery } = createClient({ serverNow: wednesday });

    await getEvents(client as never, { concertsOnly: true, search: "taylor" });

    expect(eventsQuery.or).toHaveBeenCalledWith("title.ilike.%taylor%,description.ilike.%taylor%");
  });

  it("orders by on_sale_at desc nulls last", async () => {
    const { client, eventsQuery } = createClient({ serverNow: wednesday });

    await getEvents(client as never, { concertsOnly: true, orderBy: "on_sale_at" });

    // nullsFirst:false keeps rows without a release time at the tail rather
    // than leading the rail with unknowns.
    expect(eventsQuery.order).toHaveBeenCalledWith("on_sale_at", {
      ascending: false,
      nullsFirst: false,
    });
  });

  it("keeps the existing start_time ordering when orderBy is absent", async () => {
    const { client, eventsQuery } = createClient({ serverNow: wednesday });

    await getEvents(client as never, { date: "today" });

    expect(eventsQuery.order).toHaveBeenCalledWith("start_time", { ascending: true });
  });

  // 🚨 The count must be ZEROED, not merely the rows. createQueryMock defaults
  // `count` to the row count, so an empty occurrencesData makes
  // `count === data.length` true whether or not the fix is present. A NON-ZERO
  // Q2 count makes the zeroing the only reason this can pass.
  it("does not fold occurrence counts into the total", async () => {
    const futureConcert = {
      id: "c1",
      start_time: "2026-06-01T12:00:00Z",
      end_time: null,
      is_recurring: false,
      category: ["music"],
    };
    const { client, occurrencesQuery } = createClient({
      serverNow: wednesday,
      eventsData: [futureConcert],
      occurrencesData: [{ date: "2026-04-20", start_time: null, end_time: null, event: {} }],
      occurrencesCount: 47,
    });

    const { data, count } = await getEvents(client as never, { concertsOnly: true });

    expect(count).toBe(data.length);
    expect(occurrencesQuery.select).not.toHaveBeenCalled();
  });

  // 🚨 `date: "past"` is contradictory with a future-only branch. Left alone it
  // yields `start_time > now AND start_time < today-00:00` — an empty set — and
  // the past branch also returns BEFORE the Q2 patch can run. `date` is a
  // runtime UI value on an edge route where a throw is a full 500 page, so
  // normalise rather than throw: a contradictory filter is bad input, not a bug.
  it("neutralises a contradictory past filter instead of returning nothing", async () => {
    const { client, eventsQuery } = createClient({ serverNow: wednesday });

    await getEvents(client as never, { concertsOnly: true, date: "past" });

    expect(eventsQuery.lt).not.toHaveBeenCalled();
    expect(eventsQuery.or.mock.calls).toEqual(FUTURE);
  });
});

// The branch above bypasses the date WINDOW in SQL, but the post-query
// `isEventOver` filter still keys off `date` — so `date` could still change the
// result of a filter that claims to ignore it. It must not.
describe("getEvents — concertsOnly is insensitive to date (#60)", () => {
  const wednesday = new Date("2026-04-15T12:00:00+08:00");
  const futureConcert = {
    id: "c1",
    start_time: "2026-06-01T12:00:00Z",
    end_time: "2026-06-01T15:00:00Z",
    is_recurring: false,
    category: ["music"],
  };

  it("returns the same rows whichever date preset is passed", async () => {
    const results: number[] = [];
    for (const date of ["today", "tomorrow", "weekend", "week", "next-week", "past"] as const) {
      const { client } = createClient({ serverNow: wednesday, eventsData: [futureConcert] });
      const { data } = await getEvents(client as never, { concertsOnly: true, date });
      results.push(data.length);
    }
    expect(new Set(results)).toEqual(new Set([1]));
  });

  // A concert whose end_time has already passed must NOT survive, even though
  // the SQL lower bound is on start_time — a multi-day festival that started
  // before now and ended yesterday would otherwise linger.
  it("still drops a concert that is genuinely over", async () => {
    const over = {
      id: "c2",
      start_time: "2026-04-10T12:00:00Z",
      end_time: "2026-04-11T12:00:00Z",
      is_recurring: false,
      category: ["music"],
    };
    const { client } = createClient({ serverNow: wednesday, eventsData: [over] });

    const { data } = await getEvents(client as never, { concertsOnly: true });

    expect(data).toHaveLength(0);
  });
});

describe("getEvents — source filter (#60 SSR payload)", () => {
  const wednesday = new Date("2026-04-15T12:00:00+08:00");

  // Why this filter exists: the /concerts SSR read is bounded, and ordering it
  // by `on_sale_at` put ZERO thekallang rows in the payload (every headliner
  // has a null release time, so they sort to the tail of ~250). Ordering by
  // `start_time` instead still cut 19 of 22, because 100 chronological rows
  // only reach a month out. Fetching them explicitly is the only fix.
  it("restricts to the requested source", async () => {
    const { client, eventsQuery } = createClient({ serverNow: wednesday });

    await getEvents(client as never, { source: "sportshub" });

    expect(eventsQuery.eq).toHaveBeenCalledWith("source", "sportshub");
  });

  it("applies alongside concertsOnly, which returns early", async () => {
    // The concert branch short-circuits past the shared filters below it, so a
    // filter added there would be silently dropped on this exact path — the
    // one it was added for.
    const { client, eventsQuery } = createClient({ serverNow: wednesday });

    await getEvents(client as never, { concertsOnly: true, source: "sportshub" });

    expect(eventsQuery.eq).toHaveBeenCalledWith("source", "sportshub");
    expect(eventsQuery.contains).toHaveBeenCalledWith("category", ["music"]);
    expect(eventsQuery.or.mock.calls).toEqual(FUTURE);
  });

  it("is not applied when omitted", async () => {
    const { client, eventsQuery } = createClient({ serverNow: wednesday });

    await getEvents(client as never, { concertsOnly: true });

    const sourceCalls = eventsQuery.eq.mock.calls.filter((c: unknown[]) => c[0] === "source");
    expect(sourceCalls).toHaveLength(0);
  });

  // /exhibitions (#79) reads only the sources that can list an exhibition: the
  // week's other ~860 rows about doubled its edge route's CPU.
  it("restricts to a list of sources, recurring occurrences included", async () => {
    const { client, eventsQuery, occurrencesQuery } = createClient({ serverNow: wednesday });

    await getEvents(client as never, { date: "week", source: ["natgallery", "gbtb"] });

    expect(eventsQuery.in).toHaveBeenCalledWith("source", ["natgallery", "gbtb"]);
    expect(occurrencesQuery.in).toHaveBeenCalledWith("event.source", ["natgallery", "gbtb"]);
  });
});
