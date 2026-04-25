import { describe, it, expect, vi, beforeEach } from "vitest";
import type { EventInsert } from "@sg-today/types";

const mockUpsert = vi.fn();
const mockIn = vi.fn();
const mockEq = vi.fn();
const mockSelect = vi.fn();

vi.mock("../../src/lib/supabase.js", () => ({
  supabase: {
    from: vi.fn().mockImplementation(() => ({
      select: mockSelect.mockReturnValue({
        eq: mockEq.mockReturnValue({
          in: mockIn,
        }),
      }),
      upsert: mockUpsert,
    })),
  },
}));

import { upsertEvents } from "../../src/lib/upsert.js";

function makeEvent(overrides: Partial<EventInsert> = {}): EventInsert {
  return {
    title: "Test Event",
    start_time: "2026-04-13T12:00:00.000Z",
    category: ["arts"],
    is_free: false,
    source: "sistic",
    source_id: "ev-001",
    image_url: null,
    ...overrides,
  };
}

describe("upsertEvents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: no existing events, upsert succeeds
    mockIn.mockResolvedValue({ data: [], error: null });
    mockUpsert.mockResolvedValue({ error: null });
  });

  it("returns zeros for empty array", async () => {
    const result = await upsertEvents([]);

    expect(result).toEqual({ created: 0, updated: 0 });
    // Should not call supabase at all
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("deduplicates events by source_id", async () => {
    const events = [
      makeEvent({ source_id: "ev-001", title: "First" }),
      makeEvent({ source_id: "ev-001", title: "Duplicate" }),
      makeEvent({ source_id: "ev-002", title: "Second" }),
    ];

    mockIn.mockResolvedValue({ data: [], error: null });
    mockUpsert.mockResolvedValue({ error: null });

    const result = await upsertEvents(events);

    // Should only upsert 2 unique events
    const upsertedData = mockUpsert.mock.calls[0][0] as EventInsert[];
    expect(upsertedData).toHaveLength(2);
    expect(upsertedData[0].title).toBe("First");
    expect(upsertedData[1].title).toBe("Second");

    // Both are new
    expect(result).toEqual({ created: 2, updated: 0 });
  });

  it("preserves image_url from existing DB record when incoming is null", async () => {
    const events = [makeEvent({ source_id: "ev-001", image_url: null })];

    mockIn.mockResolvedValue({
      data: [{ id: "db-1", source_id: "ev-001", image_url: "https://cdn.example.com/image.jpg" }],
      error: null,
    });
    mockUpsert.mockResolvedValue({ error: null });

    await upsertEvents(events);

    const upsertedData = mockUpsert.mock.calls[0][0] as EventInsert[];
    expect(upsertedData[0].image_url).toBe("https://cdn.example.com/image.jpg");
  });

  it("uses incoming image_url when provided even if DB has one", async () => {
    const events = [
      makeEvent({ source_id: "ev-001", image_url: "https://new.example.com/pic.jpg" }),
    ];

    mockIn.mockResolvedValue({
      data: [{ id: "db-1", source_id: "ev-001", image_url: "https://old.example.com/pic.jpg" }],
      error: null,
    });
    mockUpsert.mockResolvedValue({ error: null });

    await upsertEvents(events);

    const upsertedData = mockUpsert.mock.calls[0][0] as EventInsert[];
    expect(upsertedData[0].image_url).toBe("https://new.example.com/pic.jpg");
  });

  it("counts created and updated correctly", async () => {
    const events = [
      makeEvent({ source_id: "ev-001" }),
      makeEvent({ source_id: "ev-002" }),
      makeEvent({ source_id: "ev-003" }),
    ];

    // ev-001 exists in DB, ev-002 and ev-003 are new
    mockIn.mockResolvedValue({
      data: [{ id: "db-1", source_id: "ev-001", image_url: null }],
      error: null,
    });
    mockUpsert.mockResolvedValue({ error: null });

    const result = await upsertEvents(events);

    expect(result).toEqual({ created: 2, updated: 1 });
  });

  it("throws on supabase upsert error", async () => {
    const events = [makeEvent()];

    mockIn.mockResolvedValue({ data: [], error: null });
    mockUpsert.mockResolvedValue({ error: { message: "unique constraint violated" } });

    await expect(upsertEvents(events)).rejects.toThrow(
      "upsertEvents failed: unique constraint violated",
    );
  });

  it("calls upsert with onConflict source,source_id", async () => {
    const events = [makeEvent()];

    mockIn.mockResolvedValue({ data: [], error: null });
    mockUpsert.mockResolvedValue({ error: null });

    await upsertEvents(events);

    expect(mockUpsert).toHaveBeenCalledWith(expect.any(Array), { onConflict: "source,source_id" });
  });

  it("queries existing events with correct source and source_ids", async () => {
    const events = [
      makeEvent({ source: "eventbrite", source_id: "eb-1" }),
      makeEvent({ source: "eventbrite", source_id: "eb-2" }),
    ];

    mockIn.mockResolvedValue({ data: [], error: null });
    mockUpsert.mockResolvedValue({ error: null });

    await upsertEvents(events);

    expect(mockSelect).toHaveBeenCalledWith("id, source_id, image_url");
    expect(mockEq).toHaveBeenCalledWith("source", "eventbrite");
    expect(mockIn).toHaveBeenCalledWith("source_id", ["eb-1", "eb-2"]);
  });

  it("handles null data from existing events query gracefully", async () => {
    const events = [makeEvent({ source_id: "ev-001" })];

    mockIn.mockResolvedValue({ data: null, error: null });
    mockUpsert.mockResolvedValue({ error: null });

    const result = await upsertEvents(events);

    // With null existing data, all events are treated as new
    expect(result).toEqual({ created: 1, updated: 0 });
  });

  // ---- Category recalculation ----
  it("recalculates category using latest categorizeEvent logic on upsert", async () => {
    // Event has stale category ["others", "free"] but title clearly says "Jazz Concert"
    const events = [
      makeEvent({
        source_id: "ev-stale",
        title: "Jazz Concert at Esplanade",
        category: ["others", "free"],
        is_free: true,
      }),
    ];

    mockIn.mockResolvedValue({ data: [], error: null });
    mockUpsert.mockResolvedValue({ error: null });

    await upsertEvents(events);

    const upsertedData = mockUpsert.mock.calls[0][0] as EventInsert[];
    expect(upsertedData[0].category).toContain("music");
    expect(upsertedData[0].category).toContain("free");
  });

  it("recalculates is_free=false for paid events that were wrongly marked free", async () => {
    const events = [
      makeEvent({
        source_id: "ev-paid",
        title: "Some Concert",
        is_free: true,
        price_min: 50,
        price_max: 100,
        category: ["music", "free"],
      }),
    ];

    mockIn.mockResolvedValue({ data: [], error: null });
    mockUpsert.mockResolvedValue({ error: null });

    await upsertEvents(events);

    const upsertedData = mockUpsert.mock.calls[0][0] as EventInsert[];
    expect(upsertedData[0].is_free).toBe(false);
    expect(upsertedData[0].category).not.toContain("free");
  });

  // ---- Affiliate URL tagging ----
  describe("affiliate URL tagging", () => {
    it("tags source_url with UTM params before upsert", async () => {
      const events = [
        makeEvent({
          source: "eventbrite",
          source_id: "eb-1",
          source_url: "https://www.eventbrite.sg/e/12345",
        }),
      ];

      mockIn.mockResolvedValue({ data: [], error: null });
      mockUpsert.mockResolvedValue({ error: null });

      await upsertEvents(events);

      const upsertedData = mockUpsert.mock.calls[0][0] as EventInsert[];
      const url = new URL(upsertedData[0].source_url!);
      expect(url.searchParams.get("aff")).toBe("sgtoday");
      expect(url.searchParams.get("utm_source")).toBe("sgtoday");
      expect(url.searchParams.get("utm_campaign")).toBe("eventbrite");
    });

    it("tags ticket_url with UTM params before upsert", async () => {
      const events = [
        makeEvent({
          source: "sistic",
          source_id: "ss-1",
          ticket_url: "https://www.sistic.com.sg/event/abc",
        }),
      ];

      mockIn.mockResolvedValue({ data: [], error: null });
      mockUpsert.mockResolvedValue({ error: null });

      await upsertEvents(events);

      const upsertedData = mockUpsert.mock.calls[0][0] as EventInsert[];
      const url = new URL(upsertedData[0].ticket_url!);
      expect(url.searchParams.get("utm_source")).toBe("sgtoday");
      expect(url.searchParams.get("utm_medium")).toBe("event_card");
    });

    it("preserves null source_url and ticket_url", async () => {
      const events = [
        makeEvent({ source_id: "ev-null", source_url: undefined, ticket_url: undefined }),
      ];

      mockIn.mockResolvedValue({ data: [], error: null });
      mockUpsert.mockResolvedValue({ error: null });

      await upsertEvents(events);

      const upsertedData = mockUpsert.mock.calls[0][0] as EventInsert[];
      expect(upsertedData[0].source_url).toBeNull();
      expect(upsertedData[0].ticket_url).toBeNull();
    });
  });
});
