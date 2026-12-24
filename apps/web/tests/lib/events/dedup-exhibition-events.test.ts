import { describe, it, expect } from "vitest";
import { dedupExhibitionEvents } from "@/lib/events/classify";
import type { Event } from "@sg-today/types";

function ev(partial: Partial<Event>): Event {
  return {
    id: "x",
    title: "Title",
    description: null,
    language: "en",
    start_time: "2026-05-01T00:00:00+08:00",
    end_time: null,
    venue_id: null,
    category: [],
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: false,
    is_sold_out: false,
    on_sale_at: null,
    is_sold_out_known: false,
    ticket_url: null,
    image_url: null,
    source: "mandai",
    source_id: "x",
    source_url: null,
    status: "active",
    created_at: "2026-05-01T00:00:00Z",
    updated_at: "2026-05-01T00:00:00Z",
    raw_date_text: null,
    raw_price_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    schedule_pattern: null,
    venue: null,
    ...partial,
  };
}

describe("dedupExhibitionEvents", () => {
  it("returns single-row events unchanged", () => {
    const events = [ev({ id: "a", title: "Capy" }), ev({ id: "b", title: "Pango" })];
    const result = dedupExhibitionEvents(events);
    expect(result).toHaveLength(2);
    expect(result.map((e) => e.id).sort()).toEqual(["a", "b"]);
  });

  it("collapses N occurrence-expanded rows of one event into a single row", () => {
    // Three expanded rows of Ranger Buddies Quest (Daily) for 5/1, 5/2, 5/3.
    // Each carries the SAME _parent_start_time / _parent_end_time.
    const expanded = [
      ev({
        id: "rbq",
        title: "Ranger Buddies Quest",
        start_time: "2026-05-01T00:00:00+08:00",
        end_time: null,
        is_recurring: true,
        _occurrence_date: "2026-05-01",
        _parent_start_time: "2026-04-30T16:00:00Z",
        _parent_end_time: null,
      }),
      ev({
        id: "rbq",
        title: "Ranger Buddies Quest",
        start_time: "2026-05-02T00:00:00+08:00",
        end_time: null,
        is_recurring: true,
        _occurrence_date: "2026-05-02",
        _parent_start_time: "2026-04-30T16:00:00Z",
        _parent_end_time: null,
      }),
      ev({
        id: "rbq",
        title: "Ranger Buddies Quest",
        start_time: "2026-05-03T00:00:00+08:00",
        end_time: null,
        is_recurring: true,
        _occurrence_date: "2026-05-03",
        _parent_start_time: "2026-04-30T16:00:00Z",
        _parent_end_time: null,
      }),
    ];
    const result = dedupExhibitionEvents(expanded);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("rbq");
    // Restored to parent's series window — null end_time → "Daily" lifecycle.
    expect(result[0].start_time).toBe("2026-04-30T16:00:00Z");
    expect(result[0].end_time).toBeNull();
  });

  it("uses parent series window for natgallery-style year-long tours", () => {
    // 4 occurrence rows in this week, parent series ends 2030-04-01.
    const week = ["2026-04-27", "2026-04-28", "2026-04-29", "2026-04-30"];
    const expanded = week.map((d) =>
      ev({
        id: "ng-tour",
        title: "Building Highlights",
        start_time: `${d}T08:00:00+08:00`,
        end_time: `${d}T09:00:00+08:00`,
        is_recurring: true,
        _occurrence_date: d,
        _parent_start_time: "2025-04-01T08:00:00+08:00",
        _parent_end_time: "2030-04-01T18:00:00+08:00",
      }),
    );
    const result = dedupExhibitionEvents(expanded);
    expect(result).toHaveLength(1);
    // Recovering parent window is what makes lifecycle pick "Daily" (>5y) instead
    // of "Last 0 days · ends Wed" computed from a within-week max occurrence.
    expect(result[0].start_time).toBe("2025-04-01T08:00:00+08:00");
    expect(result[0].end_time).toBe("2030-04-01T18:00:00+08:00");
  });

  it("preserves first-seen row's other fields (title, source_url, etc.)", () => {
    const expanded = [
      ev({
        id: "x",
        title: "Songbird Discovery Booth",
        source_url: "https://example.com/canonical",
        _occurrence_date: "2026-05-02",
        _parent_start_time: "2026-05-02T00:00:00+08:00",
        _parent_end_time: "2026-05-10T00:00:00+08:00",
      }),
      ev({
        id: "x",
        title: "Songbird Discovery Booth",
        source_url: "https://example.com/canonical",
        _occurrence_date: "2026-05-03",
        _parent_start_time: "2026-05-02T00:00:00+08:00",
        _parent_end_time: "2026-05-10T00:00:00+08:00",
      }),
    ];
    const result = dedupExhibitionEvents(expanded);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("Songbird Discovery Booth");
    expect(result[0].source_url).toBe("https://example.com/canonical");
  });

  it("falls back to the row's own start/end if _parent_* missing (defensive)", () => {
    // A non-Q2 row that happens to share an id with a Q2 row would hit this
    // path. Without _parent_* we shouldn't blow up — keep first row intact.
    const rows = [
      ev({ id: "y", start_time: "2026-05-01T00:00:00+08:00", end_time: null }),
      ev({ id: "y", start_time: "2026-05-02T00:00:00+08:00", end_time: null }),
    ];
    const result = dedupExhibitionEvents(rows);
    expect(result).toHaveLength(1);
    expect(result[0].start_time).toBe("2026-05-01T00:00:00+08:00");
  });

  it("preserves input order for first occurrence of each id", () => {
    const rows = [
      ev({ id: "a", title: "A" }),
      ev({ id: "b", title: "B" }),
      ev({ id: "a", title: "A again", _parent_start_time: "2026-05-01T00:00:00+08:00" }),
      ev({ id: "c", title: "C" }),
    ];
    const result = dedupExhibitionEvents(rows);
    expect(result.map((e) => e.id)).toEqual(["a", "b", "c"]);
  });
});
