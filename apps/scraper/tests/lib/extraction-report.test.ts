import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => {
  const mockChain = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    gte: vi.fn().mockResolvedValue({ data: [], error: null }),
  };
  return {
    supabase: {
      from: vi.fn().mockReturnValue(mockChain),
      __mockChain: mockChain,
    },
  };
});

import { buildExtractionReport } from "../../src/lib/extraction-report.js";
import { supabase } from "../../src/lib/supabase.js";

const mockChain = (supabase as unknown as { __mockChain: Record<string, ReturnType<typeof vi.fn>> })
  .__mockChain;

describe("buildExtractionReport", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset the chain so each test starts fresh
    mockChain.select.mockReturnThis();
    mockChain.eq.mockReturnThis();
    mockChain.gte.mockResolvedValue({ data: [], error: null });
    (supabase.from as ReturnType<typeof vi.fn>).mockReturnValue(mockChain);
  });

  it("returns empty report when no events found", async () => {
    mockChain.gte.mockResolvedValue({ data: [], error: null });

    const report = await buildExtractionReport("sistic", "2026-04-13T00:00:00Z");

    expect(report.source).toBe("sistic");
    expect(report.total).toBe(0);
    expect(report.ok).toBe(0);
    expect(report.midnight_utc).toBe(0);
    expect(report.needs_review).toBe(0);
    expect(report.failed_events).toEqual([]);
    expect(report.generated_at).toBeTruthy();
  });

  it("returns empty report when data is null", async () => {
    mockChain.gte.mockResolvedValue({ data: null, error: null });

    const report = await buildExtractionReport("sistic", "2026-04-13T00:00:00Z");

    expect(report.total).toBe(0);
    expect(report.ok).toBe(0);
    expect(report.failed_events).toEqual([]);
  });

  it("returns empty report on supabase error", async () => {
    mockChain.gte.mockResolvedValue({
      data: null,
      error: { message: "connection failed" },
    });

    const report = await buildExtractionReport("sistic", "2026-04-13T00:00:00Z");

    expect(report.source).toBe("sistic");
    expect(report.total).toBe(0);
    expect(report.ok).toBe(0);
  });

  it("classifies needs_review events correctly", async () => {
    mockChain.gte.mockResolvedValue({
      data: [
        {
          id: "1",
          title: "Jazz Night",
          source_url: "https://example.com/jazz",
          raw_date_text: "Every Friday",
          start_time: "2026-04-13T20:00:00.000Z",
          review_status: "needs_review",
        },
      ],
      error: null,
    });

    const report = await buildExtractionReport("sistic", "2026-04-13T00:00:00Z");

    expect(report.total).toBe(1);
    expect(report.needs_review).toBe(1);
    expect(report.ok).toBe(0);
    expect(report.midnight_utc).toBe(0);
    expect(report.failed_events).toHaveLength(1);
    expect(report.failed_events[0].issue).toBe("needs_review");
    expect(report.failed_events[0].title).toBe("Jazz Night");
  });

  // A date-only row is stored at SGT midnight, and PostgREST returns a
  // timestamptz as `+00:00`: SGT 2026-04-10 00:00 reads back as
  // `2026-04-09T16:00:00+00:00`.
  // The row is counted but not listed: the admin "Run AI Fix" and "Run AI
  // Audit" routes send every listed row to DeepSeek and rewrite its dates.
  it("counts a date-only (SGT midnight) row with raw_date_text without listing it", async () => {
    mockChain.gte.mockResolvedValue({
      data: [
        {
          id: "2",
          title: "Art Exhibition",
          source_url: "https://example.com/art",
          raw_date_text: "10 Apr - 20 Apr 2026",
          start_time: "2026-04-09T16:00:00+00:00",
          review_status: null,
        },
      ],
      error: null,
    });

    const report = await buildExtractionReport("natgallery", "2026-04-13T00:00:00Z");

    expect(report.total).toBe(1);
    expect(report.midnight_utc).toBe(1);
    expect(report.ok).toBe(0);
    expect(report.failed_events).toEqual([]);
  });

  // The admin AI fix writes a date-only answer back at SGT midnight with
  // review_status "auto_resolved". Listing it again would re-bill DeepSeek
  // for the same answer on every click.
  it("does not list an auto_resolved date-only row", async () => {
    mockChain.gte.mockResolvedValue({
      data: [
        {
          id: "7",
          title: "Resolved Exhibition",
          source_url: null,
          raw_date_text: "10 Apr - 20 Apr 2026",
          start_time: "2026-04-09T16:00:00+00:00",
          review_status: "auto_resolved",
        },
      ],
      error: null,
    });

    const report = await buildExtractionReport("natgallery", "2026-04-13T00:00:00Z");

    expect(report.midnight_utc).toBe(1);
    expect(report.failed_events).toEqual([]);
  });

  it("classifies a date-only (SGT midnight) row without raw_date_text as ok", async () => {
    mockChain.gte.mockResolvedValue({
      data: [
        {
          id: "3",
          title: "All Day Event",
          source_url: "https://example.com/allday",
          raw_date_text: null,
          start_time: "2026-04-09T16:00:00+00:00",
          review_status: null,
        },
      ],
      error: null,
    });

    const report = await buildExtractionReport("visitsg", "2026-04-13T00:00:00Z");

    expect(report.total).toBe(1);
    expect(report.midnight_utc).toBe(1);
    expect(report.ok).toBe(1);
    expect(report.failed_events).toHaveLength(0);
  });

  // UTC midnight is 08:00 SGT, a real start time. The old check counted
  // exactly this instant as date only.
  it("classifies a UTC-midnight start (08:00 SGT) as ok", async () => {
    mockChain.gte.mockResolvedValue({
      data: [
        {
          id: "6",
          title: "Morning Walk",
          source_url: null,
          raw_date_text: "10 Apr 2026, 8am",
          start_time: "2026-04-10T00:00:00.000Z",
          review_status: null,
        },
      ],
      error: null,
    });

    const report = await buildExtractionReport("nparks", "2026-04-13T00:00:00Z");

    expect(report.ok).toBe(1);
    expect(report.midnight_utc).toBe(0);
    expect(report.failed_events).toHaveLength(0);
  });

  it("classifies events with proper times as ok", async () => {
    mockChain.gte.mockResolvedValue({
      data: [
        {
          id: "4",
          title: "Concert",
          source_url: "https://example.com/concert",
          raw_date_text: "13 Apr 2026, 8pm",
          start_time: "2026-04-13T12:00:00.000Z",
          review_status: null,
        },
      ],
      error: null,
    });

    const report = await buildExtractionReport("sistic", "2026-04-13T00:00:00Z");

    expect(report.total).toBe(1);
    expect(report.ok).toBe(1);
    expect(report.midnight_utc).toBe(0);
    expect(report.needs_review).toBe(0);
    expect(report.failed_events).toHaveLength(0);
  });

  it("handles a mixed set of events", async () => {
    mockChain.gte.mockResolvedValue({
      data: [
        {
          id: "1",
          title: "Needs Review Event",
          source_url: null,
          raw_date_text: "TBD",
          start_time: "2026-04-13T00:00:00.000Z",
          review_status: "needs_review",
        },
        {
          id: "2",
          title: "Date only with text",
          source_url: null,
          raw_date_text: "April 2026",
          start_time: "2026-03-31T16:00:00+00:00",
          review_status: null,
        },
        {
          id: "3",
          title: "Date only no text",
          source_url: null,
          raw_date_text: null,
          start_time: "2026-03-31T16:00:00+00:00",
          review_status: null,
        },
        {
          id: "4",
          title: "Good Event",
          source_url: null,
          raw_date_text: "13 Apr 8pm",
          start_time: "2026-04-13T12:00:00.000Z",
          review_status: null,
        },
        {
          id: "5",
          title: "Auto Resolved",
          source_url: null,
          raw_date_text: "14 Apr 9pm",
          start_time: "2026-04-14T13:00:00.000Z",
          review_status: "auto_resolved",
        },
      ],
      error: null,
    });

    const report = await buildExtractionReport("esplanade", "2026-04-13T00:00:00Z");

    expect(report.total).toBe(5);
    expect(report.needs_review).toBe(1);
    expect(report.midnight_utc).toBe(2);
    // ok = good event + date-only-no-text + auto_resolved = 3
    expect(report.ok).toBe(3);
    // Only the needs_review row is listed; date-only rows are counted above.
    expect(report.failed_events.map((e) => e.id)).toEqual(["1"]);
  });

  it("calls supabase with correct query parameters", async () => {
    mockChain.gte.mockResolvedValue({ data: [], error: null });

    await buildExtractionReport("onepa", "2026-04-13T10:00:00Z");

    expect(supabase.from).toHaveBeenCalledWith("events");
    expect(mockChain.select).toHaveBeenCalledWith(
      "id, title, source_url, raw_date_text, start_time, review_status",
    );
    expect(mockChain.eq).toHaveBeenCalledWith("source", "onepa");
    expect(mockChain.gte).toHaveBeenCalledWith("updated_at", "2026-04-13T10:00:00Z");
  });
});
