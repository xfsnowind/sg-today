import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Event } from "@sg-today/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ replace: vi.fn() }),
  Link: "a",
}));

const mockedGetEvents = vi.fn();
const mockedGetConcerts = vi.fn();

vi.mock("@sg-today/supabase-client", () => ({
  getEvents: (...args: unknown[]) => mockedGetEvents(...args),
  getConcerts: (...args: unknown[]) => mockedGetConcerts(...args),
}));

vi.mock("@/lib/supabase-server", () => ({
  getServerSupabase: () => ({}) as unknown,
}));

import { GET } from "@/app/api/md/[[...path]]/route";

function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: "e1",
    title: "Test Concert",
    description: "An evening of jazz.",
    language: "en",
    start_time: "2026-04-25T11:00:00.000Z",
    end_time: "2026-04-25T14:00:00.000Z",
    venue_id: "v1",
    category: ["music"],
    price_min: 25,
    price_max: 50,
    currency: "SGD",
    is_free: false,
    is_sold_out: false,
    on_sale_at: null,
    is_sold_out_known: false,
    ticket_url: "https://example.com/tickets",
    image_url: null,
    source: "sistic",
    source_id: "abc",
    source_url: "https://sistic.example/abc",
    status: "active",
    created_at: "2026-04-01T00:00:00.000Z",
    updated_at: "2026-04-01T00:00:00.000Z",
    raw_date_text: null,
    raw_price_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    schedule_pattern: null,
    venue: {
      id: "v1",
      name: "Esplanade",
      address: null,
      area: "Marina Bay",
      location: null,
      website: null,
    },
    ...overrides,
  };
}

function makeRequest(path: string): Request {
  return new Request(`https://sgtoday.sg${path}`);
}

async function callGet(path: string, pathParam: string[] | undefined): Promise<Response> {
  return GET(makeRequest(path), { params: Promise.resolve({ path: pathParam }) });
}

/** Every row starts inside the window: the parts `running` and `over` are empty. */
function serveEvents(page: { data: Event[]; dbMatchCount: number; hasMore: boolean }) {
  mockedGetEvents.mockImplementation((_client: unknown, { part }: { part?: string }) =>
    Promise.resolve(
      part === "running" || part === "over"
        ? { data: [], dbMatchCount: 0, hasMore: false, nextOffset: 0 }
        : { ...page, nextOffset: page.data.length },
    ),
  );
}

beforeEach(() => {
  mockedGetEvents.mockReset();
  serveEvents({ data: [makeEvent()], dbMatchCount: 1, hasMore: false });
  mockedGetConcerts.mockReset();
  mockedGetConcerts.mockResolvedValue({ data: [makeEvent()], dbMatchCount: 1 });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/md", () => {
  it("returns markdown for the homepage when path is empty", async () => {
    const res = await callGet("/api/md", undefined);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    const body = await res.text();
    expect(body).toMatch(/^# /);
    expect(body).toContain("Test Concert");
  });

  it("sets x-markdown-tokens, vary: accept, and cache-control headers", async () => {
    const res = await callGet("/api/md", undefined);
    expect(res.headers.get("vary")?.toLowerCase()).toContain("accept");
    expect(res.headers.get("cache-control")).toMatch(/max-age/);
    const tokens = Number(res.headers.get("x-markdown-tokens"));
    expect(tokens).toBeGreaterThan(0);
  });

  it("asks for more concerts than the catalogue holds (#417)", async () => {
    // "Every upcoming concert" is what the page says. `limit` counts the
    // recurring runs too, and 200 cut the 276 of 2026-12-23.
    await callGet("/api/md/concerts", ["concerts"]);
    expect(mockedGetConcerts.mock.calls[0][1]).toMatchObject({ limit: 400 });
  });

  it("passes validated ?from=&to= through to getEvents on the homepage (review F12)", async () => {
    // The middleware rewrite preserves the query — a range URL fetched with
    // Accept: text/markdown must show the range view, not silently Today.
    const res = await callGet("/api/md?from=2026-07-10&to=2026-07-12", undefined);
    expect(res.status).toBe(200);
    expect(mockedGetEvents).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ from: "2026-07-10", to: "2026-07-12" }),
    );
    const body = await res.text();
    expect(body).toContain("2026-07-10");
    // Canonical link keeps the shareable range params.
    expect(body).toContain("from=2026-07-10");
    expect(body).toContain("to=2026-07-12");
  });

  it("drops malformed or inverted range params like the HTML page (review F12)", async () => {
    await callGet("/api/md?from=2026-13-01&to=2026-07-12", undefined);
    let args = mockedGetEvents.mock.calls[0]?.[1] as { from?: string; to?: string };
    expect(args.from).toBeUndefined();
    expect(args.to).toBe("2026-07-12");

    mockedGetEvents.mockClear();
    await callGet("/api/md?from=2026-07-20&to=2026-07-10", undefined);
    args = mockedGetEvents.mock.calls[0]?.[1] as { from?: string; to?: string };
    expect(args.from).toBeUndefined();
    expect(args.to).toBeUndefined();
  });

  describe("when the database read fails (#590)", () => {
    const failed = new Error("canceling statement due to statement timeout");
    beforeEach(() => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockedGetEvents.mockRejectedValue(failed);
      mockedGetConcerts.mockRejectedValue(failed);
    });

    it.each([
      ["/", undefined],
      ["/?search=jazz", undefined],
      ["/events/today", ["events", "today"]],
      ["/events/weekend/music", ["events", "weekend", "music"]],
      ["/exhibitions", ["exhibitions"]],
      ["/concerts", ["concerts"]],
    ])("%s says so instead of listing nothing", async (path, segments) => {
      const res = await callGet(path, segments);
      expect(res.status).toBe(503);
      expect(res.headers.get("retry-after")).toBe("60");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("vary")).toBe("Accept");
      expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
      const body = await res.text();
      expect(body).toMatch(/^# Temporarily unavailable/);
      expect(body).not.toMatch(/no (events|concerts|exhibitions)/i);
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining(path), failed);
    });

    it("the pages that read nothing still answer", async () => {
      expect((await callGet("/about", ["about"])).status).toBe(200);
      expect((await callGet("/nope", ["nope"])).status).toBe(404);
    });
  });

  it.each([
    ["/", undefined, "No events match this view right now"],
    ["/events/today", ["events", "today"], "No events match this view right now"],
    ["/exhibitions", ["exhibitions"], "No exhibitions match this view right now"],
    ["/concerts", ["concerts"], "No upcoming concerts right now"],
  ])("%s without rows is still an answer that may be cached", async (path, segments, says) => {
    mockedGetEvents.mockResolvedValue({ data: [], hasMore: false });
    mockedGetConcerts.mockResolvedValue({ data: [], hasMore: false });
    const res = await callGet(path, segments);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600, s-maxage=3600");
    expect(await res.text()).toContain(says);
  });

  it("a row that cannot be written out is an error of ours, not a read to try again", async () => {
    mockedGetConcerts.mockResolvedValue({ data: [null], hasMore: false });
    await expect(callGet("/concerts", ["concerts"])).rejects.toThrow(TypeError);
  });

  it("returns 404 markdown for unknown paths", async () => {
    const res = await callGet("/api/md/totally-bogus", ["totally-bogus"]);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    const body = await res.text();
    expect(body).toMatch(/# Not found/i);
  });

  it("dispatches /about to the about generator", async () => {
    const res = await callGet("/api/md/about", ["about"]);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("# About SG Today");
  });

  it("dispatches /faq to the faq generator", async () => {
    const res = await callGet("/api/md/faq", ["faq"]);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toMatch(/^# Frequently asked questions/m);
  });

  it("dispatches /contact to the contact generator", async () => {
    const res = await callGet("/api/md/contact", ["contact"]);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("# Contact");
    expect(body).toContain("ops@sgtoday.sg");
  });

  it("dispatches /privacy to the privacy generator", async () => {
    const res = await callGet("/api/md/privacy", ["privacy"]);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("# Privacy");
  });

  it("dispatches /exhibitions to the exhibitions generator", async () => {
    mockedGetEvents.mockResolvedValueOnce({
      data: [
        makeEvent({
          id: "ex",
          source: "natgallery",
          start_time: "2026-04-24T16:00:00.000Z",
          end_time: "2026-05-31T16:00:00.000Z",
          is_free: true,
        }),
      ],
      dbMatchCount: 1,
    });
    const res = await callGet("/api/md/exhibitions", ["exhibitions"]);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("# Exhibitions");
  });

  // #79: the markdown twin must list what the HTML /exhibitions page lists.
  describe("/exhibitions lists what the HTML page lists (#79)", () => {
    // Multi-day NatGallery exhibition: all-day, so the HTML page lists it.
    const exhibition = (id: string, title: string) =>
      makeEvent({
        id,
        title,
        source: "natgallery",
        category: ["arts"],
        start_time: "2026-04-24T16:00:00.000Z",
        end_time: "2026-05-31T16:00:00.000Z",
      });

    async function exhibitionsMarkdown(): Promise<string> {
      const res = await callGet("/api/md/exhibitions", ["exhibitions"]);
      return res.text();
    }

    it("drops timed events", async () => {
      // makeEvent's default is an 8pm-ish SISTIC concert: a timed event.
      const concert = makeEvent({ id: "concert", title: "Evening Concert" });
      mockedGetEvents.mockResolvedValue({
        data: [exhibition("ex", "Long Exhibition"), concert],
        dbMatchCount: 2,
      });
      const body = await exhibitionsMarkdown();
      expect(body).toContain("Long Exhibition");
      expect(body).not.toContain("Evening Concert");
      expect(body).toContain("_1 exhibition across 1 venue._");
    });

    it("lists a recurring event once, not once per occurrence", async () => {
      const occurrence = (day: string) =>
        makeEvent({
          id: "daily",
          title: "Daily Wildlife Show",
          source: "mandai",
          category: ["family"],
          is_recurring: true,
          start_time: `${day}T16:00:00.000Z`,
          end_time: null,
          _occurrence_date: day,
          _parent_start_time: "2026-04-01T16:00:00.000Z",
          _parent_end_time: "2026-06-30T16:00:00.000Z",
        });
      mockedGetEvents.mockResolvedValue({
        data: [occurrence("2026-04-25"), occurrence("2026-04-26")],
        dbMatchCount: 2,
      });
      const body = await exhibitionsMarkdown();
      expect(body.split("### Daily Wildlife Show").length - 1).toBe(1);
    });

    // Stands in for getEvents over one week of Query 1 rows, keeping the parts
    // of its contract a caller can see: `data` comes back AFTER the
    // isEventOver filter, so a page that held ended rows returns short, while
    // `hasMore`/`nextOffset` follow the raw page. `fetchAll` returns the whole
    // window, and `source` restricts it.
    function serveWeek(rows: Event[], isEnded: (e: Event) => boolean) {
      mockedGetEvents.mockImplementation(
        (
          _client: unknown,
          opts: { offset?: number; limit?: number; fetchAll?: boolean; source?: string | string[] },
        ) => {
          const sources = opts.source === undefined ? null : [opts.source].flat();
          const window = rows.filter((e) => !sources || sources.includes(e.source));
          const offset = opts.offset ?? 0;
          const limit = opts.limit ?? 30;
          const page = opts.fetchAll ? window.slice(offset) : window.slice(offset, offset + limit);
          return Promise.resolve({
            data: page.filter((e) => !isEnded(e)),
            dbMatchCount: window.length,
            hasMore: !opts.fetchAll && page.length >= limit,
            nextOffset: offset + page.length,
          });
        },
      );
    }

    it("lists an exhibition past row 200 when the first rows have ended", async () => {
      // Query 1 sorts by start_time, so the week's first rows are its earliest
      // and by midweek many have ended: getEvents returns that page short.
      const ended = Array.from({ length: 60 }, (_, i) => makeEvent({ id: `ended${i}` }));
      const running = Array.from({ length: 240 }, (_, i) => exhibition(`ex${i}`, `Show ${i}`));
      serveWeek([...ended, ...running, exhibition("late", "Late Exhibition")], (e) =>
        e.id.startsWith("ended"),
      );
      const body = await exhibitionsMarkdown();
      // Not toContain: its failure diff would print every card.
      expect(body.includes("Late Exhibition"), "row 301 is missing").toBe(true);
    });

    it("reads only the sources that can list an exhibition", async () => {
      // An edge request on the Workers Free plan (10 ms CPU). The whole week
      // is ~1,000 rows, ~860 of them OnePA, Meetup, NLB and Luma sessions
      // that are never exhibitions. Reading them too about doubled the
      // handler's CPU (2.5 -> 5.5 ms p50, ~20 ms p90 from GC, replayed).
      await exhibitionsMarkdown();
      expect(mockedGetEvents).toHaveBeenCalledTimes(1);
      const opts = mockedGetEvents.mock.calls[0][1];
      expect(opts).toMatchObject({ date: "week", fetchAll: true });
      expect(opts.source).toEqual(expect.arrayContaining(["natgallery", "gbtb", "sistic"]));
      for (const never of ["onepa", "meetup", "nlb", "luma", "eventbrite"]) {
        expect(opts.source).not.toContain(never);
      }
    });

    it("dates a recurring series by its whole window", async () => {
      // A GBTB daily long-runner. Its occurrences fold into one row that
      // carries the series window, 09:00 to 21:00 SGT, so neither end is
      // SGT midnight.
      const occurrence = (day: string) =>
        makeEvent({
          id: "floral",
          title: "Floral Fantasy",
          source: "gbtb",
          category: ["family"],
          is_recurring: true,
          schedule_pattern: null,
          start_time: `${day}T01:00:00.000Z`,
          end_time: `${day}T13:00:00.000Z`,
          _occurrence_date: day,
          _parent_start_time: "2026-11-01T01:00:00.000Z",
          _parent_end_time: "2027-01-31T13:00:00.000Z",
        });
      mockedGetEvents.mockResolvedValue({
        data: [occurrence("2026-12-19"), occurrence("2026-12-20")],
        dbMatchCount: 2,
      });
      const body = await exhibitionsMarkdown();
      expect(body).toContain("- **When:** 1 Nov 2026 → 31 Jan 2027");
    });
  });

  it("dispatches /events/today to the events generator with the date filter", async () => {
    const res = await callGet("/api/md/events/today", ["events", "today"]);
    expect(res.status).toBe(200);
    expect(mockedGetEvents).toHaveBeenCalled();
    const calledWith = mockedGetEvents.mock.calls[0]?.[1];
    expect(calledWith?.date).toBe("today");
    const body = await res.text();
    expect(body).toMatch(/^# Singapore Events Today/m);
  });

  it("returns 404 for unknown date param under /events", async () => {
    const res = await callGet("/api/md/events/yesterweek", ["events", "yesterweek"]);
    expect(res.status).toBe(404);
  });

  it("dispatches /events/today/music with both date and category", async () => {
    const res = await callGet("/api/md/events/today/music", ["events", "today", "music"]);
    expect(res.status).toBe(200);
    const calledWith = mockedGetEvents.mock.calls[0]?.[1];
    expect(calledWith?.date).toBe("today");
    expect(calledWith?.category).toBe("music");
  });

  it("returns 404 for unknown category", async () => {
    const res = await callGet("/api/md/events/today/bogus", ["events", "today", "bogus"]);
    expect(res.status).toBe(404);
  });

  // #104: getEvents' `dbMatchCount` is the DB match total before the isEventOver
  // filter and the r1/r2 merge (prod 2026-09-12: `week` 1,035 against 279
  // cards). The HTML page stopped showing it in fc3e552d; the count line must
  // describe the cards this response holds.
  describe("the count line describes the listed events, not getEvents().dbMatchCount (#104)", () => {
    const countLine = (body: string) => body.split("\n").find((l) => /^_.*events?\b.*\._$/.test(l));

    for (const [label, path, param] of [
      ["/events/week", "/api/md/events/week", ["events", "week"]],
      ["/?date=week", "/api/md?date=week", undefined],
    ] as const) {
      it(`${label} counts the rows it lists`, async () => {
        // Nine rows matched the window; seven had ended, so two came back.
        serveEvents({
          data: [makeEvent({ id: "a" }), makeEvent({ id: "b" })],
          dbMatchCount: 9,
          hasMore: false,
        });
        const body = await (await callGet(path, param ? [...param] : undefined)).text();
        expect(countLine(body)).toBe("_2 events._");
      });

      it(`${label} says the list is cut off when the window holds more`, async () => {
        // No time of day and no end: never over, whatever the clock of this run says.
        const undated = { start_time: "2026-04-24T16:00:00.000Z", end_time: null };
        const data = Array.from({ length: 51 }, (_, i) => makeEvent({ id: `e${i}`, ...undated }));
        serveEvents({ data, dbMatchCount: 900, hasMore: true });
        const body = await (await callGet(path, param ? [...param] : undefined)).text();
        expect(body).not.toContain("900");
        expect(countLine(body)).toBe(
          "_Showing the first 50 events; more are listed on the web page._",
        );
      });
    }

    it("a search says the list is cut off when the bounded read hit its limit", async () => {
      // The 200-row page filled, so more rows match than this read returned,
      // and `dbMatchCount` (900) is no total for what renders either.
      serveEvents({
        data: [makeEvent({ id: "a" }), makeEvent({ id: "b" }), makeEvent({ id: "c" })],
        dbMatchCount: 900,
        hasMore: true,
      });
      const body = await (await callGet("/api/md?date=week&search=jazz", undefined)).text();
      expect(body).not.toContain("900");
      expect(countLine(body)).toBe(
        "_Showing the first 3 events; more are listed on the web page._",
      );
    });
  });
});
