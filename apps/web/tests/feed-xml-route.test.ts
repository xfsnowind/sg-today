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
  it("lists today's events and may be cached for an hour", async () => {
    const jazz = {
      title: "Jazz & Blues",
      description: "An evening.",
      start_time: "2026-12-24T11:00:00.000Z",
      source: "sistic",
      source_id: "abc",
      source_url: "https://example.com/abc",
      venue: { name: "Esplanade" },
    };
    getEvents.mockImplementation(async (_client, { part }) => ({
      data: part === "starting" ? [jazz] : [],
      hasMore: false,
    }));
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/rss+xml; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe(CACHED);
    expect(await res.text()).toContain("<title>Jazz &amp; Blues · Esplanade</title>");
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
