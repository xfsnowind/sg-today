/**
 * The detail-page JSON-LD passes of luma, meetup and visitsg correct dates and
 * prices from one page per event. A 403, 5xx or timeout on those pages used to
 * be skipped without a trace, so a block stopped every correction and the
 * digest never said so (#126). A failed page is still skipped, but recorded:
 * a block (any 403, or more than a tenth of the pages) escalates, a stray
 * timeout among many pages is `scattered`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { EventInsert } from "@sg-today/types";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));

import { enrichFromDetailJsonLd } from "../../src/sources/luma.js";
import { enrichOnlineEventTimezones } from "../../src/sources/meetup.js";
import { enrichFromVenueJsonLd } from "../../src/sources/stb.js";
import {
  drainFetchFailures,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";

type Loop = (events: EventInsert[], fetchFn: typeof fetch) => Promise<number>;

const LOOPS: Array<{
  source: string;
  run: Loop;
  url: (slug: string) => string;
  extra?: object;
  /** Two events of one run can share a detail page. */
  repeats?: boolean;
}> = [
  { source: "luma", run: enrichFromDetailJsonLd, url: (s) => `https://lu.ma/${s}` },
  {
    source: "meetup",
    run: enrichOnlineEventTimezones,
    url: (s) => `https://www.meetup.com/g/events/${s}`,
    extra: { _meetupOnline: true },
    repeats: true,
  },
  {
    source: "visitsg",
    run: enrichFromVenueJsonLd,
    url: (s) => `https://www.esplanade.com/whats-on/${s}`,
    repeats: true,
  },
];

function events(loop: (typeof LOOPS)[number], slugs: string[]): EventInsert[] {
  return slugs.map(
    (s) =>
      ({
        title: "T",
        start_time: "2026-12-24T11:00:00.000Z",
        end_time: null,
        source_url: loop.url(s),
        ...loop.extra,
      }) as unknown as EventInsert,
  );
}

const page = () => new Response("<html><body>no json-ld</body></html>", { status: 200 });

beforeEach(() => resetFetchFailures());

describe.each(LOOPS)("$source detail-page pass records its fetch failures", (loop) => {
  it("records a 403 and a network error, and a 403 is a block", async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url.endsWith("/b")) return new Response("blocked", { status: 403 });
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;

    // The refusal last: luma asks for nothing after one.
    await loop.run(events(loop, ["a", "b"]), fetchFn);

    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(drainFetchFailures()).toEqual([
      expect.objectContaining({ source: loop.source, url: loop.url("a"), error: "fetch failed" }),
      expect.objectContaining({ source: loop.source, url: loop.url("b"), status: 403 }),
    ]);
  });

  it("records a body that fails to stream as a network error", async () => {
    const fetchFn = vi.fn(async () => {
      const res = page();
      vi.spyOn(res, "text").mockRejectedValue(
        new Error("The operation was aborted due to timeout"),
      );
      return res;
    }) as unknown as typeof fetch;

    await loop.run(events(loop, ["a"]), fetchFn);

    expect(drainFetchFailures()).toEqual([
      expect.objectContaining({
        source: loop.source,
        error: "The operation was aborted due to timeout",
      }),
    ]);
  });

  it("files one timeout among 20 pages as scattered, not a block", async () => {
    const slugs = Array.from({ length: 20 }, (_, i) => `e${i}`);
    const fetchFn = vi.fn(async (url: string) => {
      if (url.endsWith("/e7")) throw new Error("The operation was aborted due to timeout");
      return page();
    }) as unknown as typeof fetch;

    await loop.run(events(loop, slugs), fetchFn);

    const failures = drainFetchFailures();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ source: loop.source, scattered: { checked: 20 } });
  });

  it("escalates 3 timeouts among 20 pages (over a tenth) as a block", async () => {
    const slugs = Array.from({ length: 20 }, (_, i) => `e${i}`);
    const fetchFn = vi.fn(async (url: string) => {
      if (/\/e[123]$/.test(url)) throw new Error("The operation was aborted due to timeout");
      return page();
    }) as unknown as typeof fetch;

    await loop.run(events(loop, slugs), fetchFn);

    const [f, ...rest] = drainFetchFailures();
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ source: loop.source, count: 3 });
    expect(f.scattered).toBeUndefined();
  });

  // #442: a failed page counts once however often it is requested, so the pages
  // it is measured against must be counted the same way.
  it.runIf(loop.repeats)("counts a page that two events share once", async () => {
    const slugs = Array.from({ length: 20 }, (_, i) => `e${i % 14}`);
    const fetchFn = vi.fn(async (url: string) => {
      if (/\/e[12]$/.test(url)) throw new Error("The operation was aborted due to timeout");
      return page();
    }) as unknown as typeof fetch;

    await loop.run(events(loop, slugs), fetchFn);

    const [f] = drainFetchFailures();
    expect(f).toMatchObject({ source: loop.source, urlCount: 2 });
    expect(f.scattered).toBeUndefined();
  });

  it.runIf(loop.repeats)("sees that every page moved when each is requested twice", async () => {
    const slugs = Array.from({ length: 12 }, (_, i) => `e${i % 6}`);
    const gone = vi.fn(async () => new Response("", { status: 404 })) as unknown as typeof fetch;

    await loop.run(events(loop, slugs), gone);

    expect(drainFetchFailures()).toEqual([expect.objectContaining({ moved: { checked: 6 } })]);
  });

  it("records nothing when every page answers", async () => {
    await loop.run(events(loop, ["a", "b"]), vi.fn(async () => page()) as unknown as typeof fetch);
    expect(drainFetchFailures()).toEqual([]);
  });
});
