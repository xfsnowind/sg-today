/**
 * dedup must PAGE its read.
 *
 * The fetch had no pagination, so PostgREST's `db-max-rows` (1000) silently
 * truncated it. Measured on prod 2026-08-17: 1,000 of 11,743 eligible rows
 * fetched — 91.5% of the catalogue never entered dedup at all. Because the query
 * orders by `start_time` ascending, the cut fell at 2026-05-10, so EVERY event
 * after that date was invisible to dedup. The symptom that surfaced it was a
 * "Mindstone Singapore August AI Meetup" pair (meetup + eventbrite, same day,
 * identical title) rendering twice on the site while `areDuplicates` returned
 * true for it — the pair was simply never compared.
 *
 * The run log gave no hint: "Done — 56 duplicates marked" looks healthy while
 * scanning 8.5% of the data.
 *
 * Same bug class as `fetchAllPages`, `loadCategoryKeywords`,
 * `/admin/category-keywords`, `/admin/review` and `/admin/runs`. Exhaustion MUST
 * be driven by the exact `count` — a full-but-clamped page is indistinguishable
 * from a short final page, so a page-fullness heuristic re-introduces the bug.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { inMock, rangeMock } = vi.hoisted(() => ({
  inMock: vi.fn(),
  rangeMock: vi.fn(),
}));

vi.mock("../src/lib/store/supabase.js", () => ({
  supabase: {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        // The read of `scraper_runs`: no run is known.
        order: () => ({ limit: async () => ({ data: [], error: null }) }),
        in: vi.fn(() => ({
          order: vi.fn(() => ({ order: vi.fn(() => ({ range: rangeMock })) })),
          // The read of the descriptions filters twice: none is known.
          in: () => ({
            order: () => ({ range: async () => ({ data: [], error: null, count: 0 }) }),
          }),
        })),
      })),
      // both status writes match the status read, then batch via .in()
      update: vi.fn(() => ({ eq: vi.fn(() => ({ in: inMock })) })),
    })),
  },
}));

function evt(i: number, over: Record<string, unknown> = {}) {
  return {
    id: `id-${i}`,
    title: `Event ${i}`,
    source: "meetup",
    start_time: "2026-08-18T11:00:00+00:00",
    status: "active",
    source_url: `https://meetup.com/e/${i}`,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  inMock.mockResolvedValue({ error: null });
});

describe("dedup pagination", () => {
  it("keeps paging while the exact count exceeds rows collected", async () => {
    // 2,500 total across 3 clamped pages. A page-fullness heuristic would stop
    // after page 1; only the count-driven walk reaches page 3.
    const page = (n: number, offset: number) =>
      Array.from({ length: n }, (_, k) => evt(offset + k));
    rangeMock
      .mockResolvedValueOnce({ data: page(1000, 0), error: null, count: 2500 })
      .mockResolvedValueOnce({ data: page(1000, 1000), error: null, count: 2500 })
      .mockResolvedValueOnce({ data: page(500, 2000), error: null, count: 2500 });

    const { dedup } = await import("../src/dedup.js");
    await dedup();

    expect(rangeMock).toHaveBeenCalledTimes(3);
  });

  it("advances the offset by rows actually collected, not page*pageSize", async () => {
    // A server clamping BELOW the requested page size is exactly the case a
    // pageSize stride would skip rows in.
    rangeMock
      .mockResolvedValueOnce({ data: [evt(1), evt(2)], error: null, count: 3 })
      .mockResolvedValueOnce({ data: [evt(3)], error: null, count: 3 });

    const { dedup } = await import("../src/dedup.js");
    await dedup();

    expect(rangeMock).toHaveBeenCalledTimes(2);
    // Second call must start at 2 (rows collected), not at the page size.
    expect(rangeMock.mock.calls[1][0]).toBe(2);
  });

  it("stops after one page when the count is already satisfied", async () => {
    rangeMock.mockResolvedValueOnce({ data: [evt(1), evt(2)], error: null, count: 2 });

    const { dedup } = await import("../src/dedup.js");
    await dedup();

    expect(rangeMock).toHaveBeenCalledTimes(1);
  });

  it("stops on an empty page even if the count disagrees", async () => {
    // Defensive: a count that over-reports (concurrent deletes) must not spin.
    rangeMock
      .mockResolvedValueOnce({ data: [evt(1)], error: null, count: 99 })
      .mockResolvedValueOnce({ data: [], error: null, count: 99 });

    const { dedup } = await import("../src/dedup.js");
    await dedup();

    expect(rangeMock).toHaveBeenCalledTimes(2);
  });

  // The regression that started this: a cross-source pair sitting past row 1000.
  it("compares a cross-source duplicate pair that falls on a later page", async () => {
    const eventbrite = evt(1, {
      id: "eb-1",
      title: "Mindstone Singapore August AI Meetup",
      source: "eventbrite",
      source_url: "https://eventbrite.sg/e/1993326044859",
    });
    const meetup = evt(2, {
      id: "mu-1",
      title: "Mindstone Singapore August AI Meetup",
      source: "meetup",
      source_url: "https://meetup.com/mindstone-singapore-ai-meetup/events/315569551",
    });
    // Page 1 is filler; the pair only appears on page 2.
    rangeMock
      .mockResolvedValueOnce({
        data: Array.from({ length: 3 }, (_, k) => evt(100 + k)),
        error: null,
        count: 5,
      })
      .mockResolvedValueOnce({ data: [eventbrite, meetup], error: null, count: 5 });

    const { dedup } = await import("../src/dedup.js");
    await dedup();

    // eventbrite outranks meetup in SOURCE_PRIORITY, so meetup is the one marked.
    const markedIds = inMock.mock.calls.flatMap((c) => c[1] as string[]);
    expect(markedIds).toContain("mu-1");
    expect(markedIds).not.toContain("eb-1");
  });
});
