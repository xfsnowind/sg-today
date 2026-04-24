import { describe, it, expect, vi, beforeEach } from "vitest";
import { getEvents } from "../src/events";

// ---------------------------------------------------------------------------
// Helpers to build a mock Supabase query-builder chain
// ---------------------------------------------------------------------------

/** Creates a chainable query mock that records calls and returns provided data */
function createQueryMock(resolvedData: unknown[], count: number | null = null) {
  const chain: Record<string, ReturnType<typeof vi.fn>> = {};
  const methods = ["select", "eq", "gte", "lt", "or", "contains", "textSearch", "order", "range"];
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
  serverNow = new Date("2026-04-18T08:00:00+08:00"),
}: {
  eventsData?: unknown[];
  occurrencesData?: unknown[];
  serverNow?: Date;
} = {}) {
  const eventsQuery = createQueryMock(eventsData);
  const occurrencesQuery = createQueryMock(occurrencesData);

  const client = {
    rpc: vi.fn().mockResolvedValue({ data: serverNow.toISOString() }),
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
      // Parent end_time is also midnight, use raw parent end_time as final fallback
      expect(recurring!.end_time).toBe("2026-04-30T00:00:00+08:00");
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

    it("count reflects total merged results", async () => {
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

      expect(result.count).toBe(result.data.length);
    });
  });

  describe("weekend filter", () => {
    it("on Sunday, shows only Sunday (not past Saturday)", async () => {
      // Sunday Apr 19, 2026 SGT
      const sunday = new Date("2026-04-19T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: sunday });

      await getEvents(client as never, { date: "weekend" });

      // Should start from Sunday Apr 19, not Saturday Apr 18
      const gteArg = eventsQuery.gte.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(gteArg).toBeDefined();
      // Sunday Apr 19 00:00 SGT = Apr 18 16:00 UTC
      expect(gteArg![1]).toBe("2026-04-18T16:00:00.000Z");

      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg).toBeDefined();
      // Monday Apr 20 00:00 SGT = Apr 19 16:00 UTC
      expect(ltArg![1]).toBe("2026-04-19T16:00:00.000Z");
    });

    it("on Saturday, shows Sat-Sun", async () => {
      // Saturday Apr 18, 2026 SGT
      const saturday = new Date("2026-04-18T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: saturday });

      await getEvents(client as never, { date: "weekend" });

      const gteArg = eventsQuery.gte.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(gteArg).toBeDefined();
      // Saturday Apr 18 00:00 SGT = Apr 17 16:00 UTC
      expect(gteArg![1]).toBe("2026-04-17T16:00:00.000Z");

      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      // Monday Apr 20 00:00 SGT = Apr 19 16:00 UTC
      expect(ltArg![1]).toBe("2026-04-19T16:00:00.000Z");
    });

    it("on Wednesday, shows this coming Sat-Sun", async () => {
      // Wednesday Apr 22, 2026 SGT
      const wednesday = new Date("2026-04-22T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: wednesday });

      await getEvents(client as never, { date: "weekend" });

      const gteArg = eventsQuery.gte.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      // Saturday Apr 25 00:00 SGT = Apr 24 16:00 UTC
      expect(gteArg![1]).toBe("2026-04-24T16:00:00.000Z");
    });
  });

  describe("week filter (Mon-Sun calendar week)", () => {
    it("on Wednesday, shows this Monday through Sunday", async () => {
      const wednesday = new Date("2026-04-22T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: wednesday });

      await getEvents(client as never, { date: "week" });

      const gteArg = eventsQuery.gte.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(gteArg![1]).toBe("2026-04-19T16:00:00.000Z"); // Mon Apr 20 00:00 SGT

      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg![1]).toBe("2026-04-26T16:00:00.000Z"); // Mon Apr 27 00:00 SGT
    });

    it("on Monday, shows full week Mon-Sun", async () => {
      const monday = new Date("2026-04-20T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: monday });

      await getEvents(client as never, { date: "week" });

      const gteArg = eventsQuery.gte.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(gteArg![1]).toBe("2026-04-19T16:00:00.000Z"); // Mon Apr 20 00:00 SGT

      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg![1]).toBe("2026-04-26T16:00:00.000Z"); // Mon Apr 27 00:00 SGT
    });

    it("on Sunday, shows this Monday through Sunday", async () => {
      const sunday = new Date("2026-04-26T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: sunday });

      await getEvents(client as never, { date: "week" });

      const gteArg = eventsQuery.gte.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(gteArg![1]).toBe("2026-04-19T16:00:00.000Z"); // Mon Apr 20 00:00 SGT

      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg![1]).toBe("2026-04-26T16:00:00.000Z"); // Mon Apr 27 00:00 SGT
    });

    it("week filter does NOT include ongoing-event clause", async () => {
      const { client, eventsQuery } = createClient({
        serverNow: new Date("2026-04-22T10:00:00+08:00"),
      });
      await getEvents(client as never, { date: "week" });

      const hasEndTimeClause = eventsQuery.or.mock.calls.some(
        (c: unknown[]) => typeof c[0] === "string" && (c[0] as string).includes("end_time.gt"),
      );
      expect(hasEndTimeClause).toBe(false);
    });
  });

  describe("next-week filter (next Mon-Sun calendar week)", () => {
    it("on Sunday Apr 19, shows Apr 20-26 (next Mon-Sun)", async () => {
      const sunday = new Date("2026-04-19T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: sunday });

      await getEvents(client as never, { date: "next-week" });

      const gteArg = eventsQuery.gte.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(gteArg![1]).toBe("2026-04-19T16:00:00.000Z"); // Mon Apr 20 00:00 SGT

      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg![1]).toBe("2026-04-26T16:00:00.000Z"); // Mon Apr 27 00:00 SGT
    });

    it("on Saturday Apr 18, shows Apr 20-26 (next Mon-Sun)", async () => {
      const saturday = new Date("2026-04-18T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: saturday });

      await getEvents(client as never, { date: "next-week" });

      const gteArg = eventsQuery.gte.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(gteArg![1]).toBe("2026-04-19T16:00:00.000Z"); // Mon Apr 20 00:00 SGT
    });

    it("on Wednesday Apr 22, shows Apr 27-May 3 (next Mon-Sun)", async () => {
      const wednesday = new Date("2026-04-22T10:00:00+08:00");
      const { client, eventsQuery } = createClient({ serverNow: wednesday });

      await getEvents(client as never, { date: "next-week" });

      const gteArg = eventsQuery.gte.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(gteArg![1]).toBe("2026-04-26T16:00:00.000Z"); // Mon Apr 27 00:00 SGT

      const ltArg = eventsQuery.lt.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      expect(ltArg![1]).toBe("2026-05-03T16:00:00.000Z"); // Mon May 4 00:00 SGT
    });

    it("next-week filter does NOT include ongoing-event clause", async () => {
      const { client, eventsQuery } = createClient({
        serverNow: new Date("2026-04-19T10:00:00+08:00"),
      });
      await getEvents(client as never, { date: "next-week" });

      const hasEndTimeClause = eventsQuery.or.mock.calls.some(
        (c: unknown[]) => typeof c[0] === "string" && (c[0] as string).includes("end_time.gt"),
      );
      expect(hasEndTimeClause).toBe(false);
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

      const gteArg = eventsQuery.gte.mock.calls.find((c: unknown[]) => c[0] === "start_time");
      // Should start from Mon Apr 20, not Wed Apr 22
      expect(gteArg![1]).toBe("2026-04-19T16:00:00.000Z"); // Mon Apr 20 00:00 SGT
    });

    it("mockDate time affects isEventOver filtering", async () => {
      // mockDate at 22:00 SGT — an event ending at 21:00 should be filtered out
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

      // Event ended at 21:00 SGT, mockDate is 22:00 SGT → should be filtered out
      expect(result.data).toHaveLength(0);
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
});
