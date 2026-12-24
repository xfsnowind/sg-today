import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getEvents = vi.hoisted(() => vi.fn());
vi.mock("@sg-today/supabase-client", () => ({ getEvents }));
vi.mock("@/lib/supabase-server", () => ({ getServerSupabase: () => ({}) }));

import { GET } from "@/app/feed.xml/route";

const CACHED = "public, max-age=3600, s-maxage=3600";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /feed.xml", () => {
  const jazz = {
    title: "Jazz & Blues",
    description: "An evening.",
    start_time: "2026-12-24T11:00:00.000Z",
    end_time: "2026-12-24T14:00:00.000Z",
    created_at: "2026-12-01T03:30:00.000Z",
    source: "sistic",
    source_id: "abc",
    source_url: "https://example.com/abc",
    venue: { name: "Esplanade" },
  };
  const serve = (...events: object[]) =>
    getEvents.mockImplementation(async (_client, { part }) => ({
      data: part === "starting" ? events : [],
      hasMore: false,
    }));

  it("lists today's events and may be cached for an hour", async () => {
    serve(jazz);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/rss+xml; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe(CACHED);
    expect(await res.text()).toContain("<title>Jazz &amp; Blues · Esplanade</title>");
  });

  // A reader may hold back an item whose pubDate is in the future (RSS 2.0).
  it("dates an item by the day we stored it, and says when it starts in the text (#771)", async () => {
    serve(
      jazz,
      { ...jazz, created_at: null },
      { ...jazz, description: null, start_time: "2026-12-24T12:00:00.000Z" },
    );
    const items = (await (await GET()).text()).split("<item>").slice(1);

    expect(items.map((item) => /<pubDate>(.*)<\/pubDate>/.exec(item)?.[1])).toEqual([
      "Tue, 01 Dec 2026 03:30:00 GMT",
      undefined,
      "Tue, 01 Dec 2026 03:30:00 GMT",
    ]);
    expect(items.map((item) => /<description>(.*)<\/description>/.exec(item)?.[1])).toEqual([
      "Thu 24 Dec · 7:00pm–10:00pm. An evening.",
      "Thu 24 Dec · 7:00pm–10:00pm. An evening.",
      "Thu 24 Dec · 8:00pm–10:00pm",
    ]);
  });

  it("is an empty feed on a day without events", async () => {
    getEvents.mockResolvedValue({ data: [], hasMore: false });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(CACHED);
    expect(await res.text()).not.toContain("<item>");
  });

  it("answers 503 when the read fails, and keeps that out of the cache (#590)", async () => {
    const failed = new Error("fetch failed");
    getEvents.mockRejectedValue(failed);
    const res = await GET();
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("60");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).not.toContain("<rss");
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("/feed.xml"), failed);
  });
});
