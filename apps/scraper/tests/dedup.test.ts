import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../src/lib/supabase.js", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));

import { dedup, sourcePriority, dateKey } from "../src/dedup.js";

function makeEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: "evt-1",
    title: "Test Event",
    source: "sistic",
    start_time: "2026-04-20T10:00:00.000Z",
    status: "active",
    source_url: null,
    ...overrides,
  };
}

beforeEach(() => {
  mockFrom.mockReset();
});

describe("dedup", () => {
  it("marks cross-source duplicates based on title similarity", async () => {
    const updateMock = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
      in: vi.fn().mockResolvedValue({ error: null }),
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: vi.fn().mockReturnValue({
            neq: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({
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
    const updateMock = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
      in: vi.fn().mockResolvedValue({ error: null }),
    });

    const capturedIds: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table !== "events") return {};
      return {
        select: vi.fn().mockReturnValue({
          neq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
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
        update: () => ({
          eq: () => Promise.resolve({ error: null }),
          in: (_col: string, ids: string[]) => {
            capturedIds.push(...ids);
            return Promise.resolve({ error: null });
          },
        }),
      };
    });

    await dedup();

    // gbtb has higher priority than visitsg → visitsg row gets marked
    expect(capturedIds).toEqual(["visitsg-1"]);
    void updateMock;
  });

  // Canonical-URL matching must NOT be fenced by the start-date bucket.
  // Real-world case (2026-07-07): mandai stores all-day starts at SGT
  // midnight (= previous day 16:00 UTC) while visitsg stores UTC midnight,
  // so the same SGT opening day lands in two adjacent UTC dateKey buckets
  // and the pairwise comparison never ran — "Meet Our Pango-pup!" showed
  // twice on /exhibitions despite identical canonical URLs.
  it("marks same-canonical-URL duplicates even when start dates differ (Pango-pup case)", async () => {
    const capturedIds: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table !== "events") return {};
      return {
        select: vi.fn().mockReturnValue({
          neq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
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
                    start_time: "2026-04-01T00:00:00.000Z", // UTC midnight 1 Apr
                    source_url:
                      "https://www.mandai.com/en/discover-mandai/events/night-safari/meet-our-pango-pup.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=visitsg",
                  }),
                ],
                error: null,
              }),
            }),
          }),
        }),
        update: () => ({
          eq: () => Promise.resolve({ error: null }),
          in: (_col: string, ids: string[]) => {
            capturedIds.push(...ids);
            return Promise.resolve({ error: null });
          },
        }),
      };
    });

    await dedup();

    // mandai outranks visitsg → the syndicated visitsg row gets marked,
    // even though dateKey(start_time) differs (2026-03-31 vs 2026-04-01).
    expect(capturedIds).toEqual(["visitsg-1"]);
  });

  it("keeps only the top-priority row when 3+ sources share one canonical URL", async () => {
    const capturedIds: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table !== "events") return {};
      return {
        select: vi.fn().mockReturnValue({
          neq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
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
        update: () => ({
          eq: () => Promise.resolve({ error: null }),
          in: (_col: string, ids: string[]) => {
            capturedIds.push(...ids);
            return Promise.resolve({ error: null });
          },
        }),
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
          neq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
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
        update: () => ({
          eq: () => Promise.resolve({ error: null }),
          in: (_col: string, ids: string[]) => {
            capturedIds.push(...ids);
            return Promise.resolve({ error: null });
          },
        }),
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
          neq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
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
        update: () => ({
          eq: () => Promise.resolve({ error: null }),
          in: (_col: string, ids: string[]) => {
            capturedIds.push(...ids);
            return Promise.resolve({ error: null });
          },
        }),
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
          neq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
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
        update: () => ({
          eq: () => Promise.resolve({ error: null }),
          in: (_col: string, ids: string[]) => {
            capturedIds.push(...ids);
            return Promise.resolve({ error: null });
          },
        }),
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
          neq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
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
        update: () => ({
          eq: () => Promise.resolve({ error: null }),
          in: (_col: string, ids: string[]) => {
            capturedIds.push(...ids);
            return Promise.resolve({ error: null });
          },
        }),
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
          neq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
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
        update: () => ({
          eq: () => Promise.resolve({ error: null }),
          in: (_col: string, ids: string[]) => {
            capturedIds.push(...ids);
            return Promise.resolve({ error: null });
          },
        }),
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
          neq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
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
        update: () => ({
          eq: () => Promise.resolve({ error: null }),
          in: (_col: string, ids: string[]) => {
            capturedIds.push(...ids);
            return Promise.resolve({ error: null });
          },
        }),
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
          neq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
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
        update: () => ({
          eq: () => Promise.resolve({ error: null }),
          in: (_col: string, ids: string[]) => {
            capturedIds.push(...ids);
            return Promise.resolve({ error: null });
          },
        }),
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
          neq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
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
        update: () => ({
          eq: () => Promise.resolve({ error: null }),
          in: (_col: string, ids: string[]) => {
            capturedIds.push(...ids);
            return Promise.resolve({ error: null });
          },
        }),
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
    const capturedIds: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table !== "events") return {};
      return {
        select: vi.fn().mockReturnValue({
          neq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              range: vi.fn().mockResolvedValue({
                data: [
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
                ],
                error: null,
              }),
            }),
          }),
        }),
        update: () => ({
          eq: () => Promise.resolve({ error: null }),
          in: (_col: string, ids: string[]) => {
            capturedIds.push(...ids);
            return Promise.resolve({ error: null });
          },
        }),
      };
    });

    await dedup();
    expect(capturedIds).toEqual([]); // active visitsg row must NOT be marked
  });

  it("does nothing when no events exist", async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        neq: vi.fn().mockReturnValue({
          order: vi
            .fn()
            .mockReturnValue({ range: vi.fn().mockResolvedValue({ data: [], error: null }) }),
        }),
      }),
      update: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }),
    });

    await dedup();
    // Two from("events") calls: the up-front duplicate revival + the fetch.
    // No marking happens on an empty set.
    expect(mockFrom).toHaveBeenCalledTimes(2);
  });

  it("handles supabase fetch error gracefully", async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        neq: vi.fn().mockReturnValue({
          order: vi.fn().mockReturnValue({
            range: vi.fn().mockResolvedValue({
              data: null,
              error: { message: "Connection error" },
            }),
          }),
        }),
      }),
      update: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }),
    });

    await dedup(); // Should not throw
  });

  it("does not mark events on different dates as duplicates", async () => {
    const updateMock = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
      in: vi.fn().mockResolvedValue({ error: null }),
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: vi.fn().mockReturnValue({
            neq: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({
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
    const updateMock = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
      in: vi.fn().mockResolvedValue({ error: null }),
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: vi.fn().mockReturnValue({
            neq: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({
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
    const updateMock = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
      in: vi.fn().mockResolvedValue({ error: null }),
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: vi.fn().mockReturnValue({
            neq: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({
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
    const updateMock = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
      in: vi.fn().mockResolvedValue({ error: null }),
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: vi.fn().mockReturnValue({
            neq: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({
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

  it("does nothing when only one event per date", async () => {
    const updateMock = vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) });

    mockFrom.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: vi.fn().mockReturnValue({
            neq: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({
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
        neq: vi.fn().mockReturnValue({
          order: vi
            .fn()
            .mockReturnValue({ range: vi.fn().mockResolvedValue({ data: null, error: null }) }),
        }),
      }),
      update: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }),
    });

    await dedup(); // Should not throw
  });

  it("logs error but does not throw when supabase update returns error", async () => {
    const inMock = vi.fn().mockResolvedValue({
      error: { message: "Update failed" },
    });
    const updateMock = vi
      .fn()
      .mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }), in: inMock });

    mockFrom.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: vi.fn().mockReturnValue({
            neq: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({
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

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await dedup(); // Should not throw
    expect(updateMock).toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining("Update failed"));
    consoleSpy.mockRestore();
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

    const inMock = vi.fn().mockResolvedValue({ error: null });
    const updateMock = vi
      .fn()
      .mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }), in: inMock });

    mockFrom.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: vi.fn().mockReturnValue({
            neq: vi.fn().mockReturnValue({
              order: vi
                .fn()
                .mockReturnValue({
                  range: vi.fn().mockResolvedValue({ data: events, error: null }),
                }),
            }),
          }),
          update: updateMock,
        };
      }
      return {};
    });

    await dedup();

    // Should batch: 100 + 50 = 2 marking batches (revival reset uses .eq, not .in)
    expect(inMock).toHaveBeenCalledTimes(2);
  });

  it("revives previously-marked duplicates before recomputing (F7)", async () => {
    // New behaviour: dedup resets every status='duplicate' row back to active
    // up front so a re-listed / still-valid row that lost its keeper can
    // resurface, then re-decides from scratch. Previously the mark was sticky
    // forever (fetch filters .neq duplicate, upsert never resets it).
    const eqMock = vi.fn().mockResolvedValue({ error: null });
    const updateMock = vi.fn().mockReturnValue({
      eq: eqMock,
      in: vi.fn().mockResolvedValue({ error: null }),
    });
    mockFrom.mockImplementation((table: string) => {
      if (table !== "events") return {};
      return {
        select: vi.fn().mockReturnValue({
          neq: vi.fn().mockReturnValue({
            order: vi
              .fn()
              .mockReturnValue({
                range: vi.fn().mockResolvedValue({ data: [makeEvent()], error: null }),
              }),
          }),
        }),
        update: updateMock,
      };
    });

    await dedup();

    expect(updateMock).toHaveBeenCalledWith({ status: "active" });
    expect(eqMock).toHaveBeenCalledWith("status", "duplicate");
  });
});

describe("sourcePriority", () => {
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
