import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            single: () => Promise.resolve({ data: null }),
          }),
        }),
      }),
    }),
  },
}));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));

const mockShouldGenerate = vi.fn().mockReturnValue(false);
const mockParseOccurrenceText = vi.fn().mockReturnValue(null);
const mockGenerateOccurrences = vi.fn().mockReturnValue([]);

vi.mock("../../src/lib/occurrence-classifier.js", () => ({
  shouldGenerateOccurrences: (...args: unknown[]) => mockShouldGenerate(...args),
}));
vi.mock("../../src/lib/occurrence-text-parser.js", () => ({
  parseOccurrenceText: (...args: unknown[]) => mockParseOccurrenceText(...args),
}));
vi.mock("../../src/lib/occurrence-generator.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/lib/occurrence-generator.js")>();
  return {
    ...actual,
    generateOccurrences: (...args: unknown[]) => mockGenerateOccurrences(...args),
  };
});
vi.mock("../../src/lib/categorize.js", () => ({
  categorizeEvent: vi.fn().mockReturnValue("others"),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import {
  scrapeLuma,
  buildImageUrl,
  normalizeEvent,
  filterSeriesParents,
} from "../../src/sources/luma.js";
import type { LumaEventEntry } from "../../src/sources/luma.js";
import type { EventInsert } from "@sg-today/types";

function makeEntry(overrides: Record<string, unknown> = {}): LumaEventEntry {
  const eventOverrides = (overrides.event as Record<string, unknown>) ?? {};
  const ticketOverrides = (overrides.ticket_info as Record<string, unknown>) ?? {};
  return {
    api_id: "evt-001",
    start_at: "2026-06-18T06:00:00.000Z",
    ticket_info: {
      price: null,
      is_free: true,
      max_price: null,
      is_sold_out: false,
      ...ticketOverrides,
    },
    event: {
      api_id: "evt-001",
      name: "Singapore AI Meetup",
      url: "3dialcit",
      start_at: "2026-06-18T06:00:00.000Z",
      end_at: "2026-06-18T07:00:00.000Z",
      timezone: "Asia/Singapore",
      cover_url: "https://images.lumacdn.com/uploads/33/abc.png",
      event_type: "independent",
      recurrence_id: null,
      location_type: "offline",
      geo_address_info: {
        address: "La Saigon Cafe",
        short_address: "914 E Coast Rd, Singapore",
        city: "Singapore",
        country: "Singapore",
      },
      ...eventOverrides,
    },
    ...overrides,
  } as LumaEventEntry;
}

/** Wrap a list of entries in the __NEXT_DATA__ HTML envelope luma.com serves. */
function makeListingHtml(entries: LumaEventEntry[]): string {
  const payload = {
    props: { pageProps: { initialData: { data: { events: entries } } } },
  };
  return `<html><head><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    payload,
  )}</script></head><body></body></html>`;
}

beforeEach(() => {
  mockFetch.mockReset();
  vi.mocked(upsertEvents).mockClear();
  mockShouldGenerate.mockReturnValue(false);
  mockParseOccurrenceText.mockReturnValue(null);
  mockGenerateOccurrences.mockReturnValue([]);
  vi.mocked(upsertEvents).mockResolvedValue({ created: 0, updated: 0 });
});

describe("luma normalizeEvent", () => {
  it("maps name/start/end/venue/image/source from the entry", () => {
    const ev = normalizeEvent(makeEntry());
    expect(ev.title).toBe("Singapore AI Meetup");
    expect(ev.source).toBe("luma");
    // source_id must be the stable api_id (evt-...), not the URL slug.
    expect(ev.source_id).toBe("evt-001");
    expect(ev.source_url).toBe("https://luma.com/3dialcit");
    expect(ev.image_url).toBe("https://images.lumacdn.com/uploads/33/abc.png");
    // start_at is already an absolute UTC instant — use it verbatim.
    expect(ev.start_time).toBe("2026-06-18T06:00:00.000Z");
    expect(ev.end_time).toBe("2026-06-18T07:00:00.000Z");
  });

  it("preserves the absolute UTC instant regardless of event timezone (no double conversion)", () => {
    // A foreign-tz event: start_at is still an absolute UTC instant.
    const ev = normalizeEvent(
      makeEntry({
        start_at: "2026-07-01T12:30:00.000Z",
        event: { timezone: "America/New_York", start_at: "2026-07-01T12:30:00.000Z" },
      }),
    );
    expect(ev.start_time).toBe("2026-07-01T12:30:00.000Z");
  });
});

describe("luma price + sold-out", () => {
  it("free event → is_free true, null price", () => {
    const ev = normalizeEvent(makeEntry());
    expect(ev.is_free).toBe(true);
    expect(ev.price_min).toBeNull();
  });

  it("paid event with cents → price in dollars, currency upcased", () => {
    const ev = normalizeEvent(
      makeEntry({
        ticket_info: {
          is_free: false,
          price: { cents: 3500, currency: "sgd", is_flexible: false },
        },
      }),
    );
    expect(ev.is_free).toBe(false);
    expect(ev.price_min).toBe(35);
    expect(ev.price_max).toBe(35);
    expect(ev.currency).toBe("SGD");
  });

  // P1b — Luma marks community-meetup RSVP events with `price: null, is_free: false`
  // (the approval gate is for capacity/RSVP, not payment). Every genuinely paid
  // event on luma carries a non-null `price.cents` value; conversely a null
  // `price` always means "no charge". The `require_approval` flag is orthogonal
  // to payment — it appears on both free RSVP meetups and on paid events that
  // gate ticket sale on host approval.
  // See docs/audits/event/2026-06-21-price-fix-plan.md §P1b.
  it("approval-gated free community meetup (price null, is_free false, require_approval true) → is_free true", () => {
    const ev = normalizeEvent(
      makeEntry({
        ticket_info: { is_free: false, price: null, require_approval: true },
      }),
    );
    expect(ev.is_free).toBe(true);
    expect(ev.price_min).toBeNull();
    expect(ev.price_max).toBeNull();
  });

  it("approval-not-required free meetup (price null, is_free false, require_approval false) → is_free true", () => {
    // e.g. "Codex Community Meetup Singapore" — RSVP-only, no approval, no charge.
    const ev = normalizeEvent(
      makeEntry({
        ticket_info: { is_free: false, price: null, require_approval: false },
      }),
    );
    expect(ev.is_free).toBe(true);
    expect(ev.price_min).toBeNull();
  });

  it("paid event with approval gate (price.cents > 0, is_free false, require_approval true) → is_free false, price preserved", () => {
    // e.g. "have you met? Vol. 5" — $60 ticket gated on host approval.
    const ev = normalizeEvent(
      makeEntry({
        ticket_info: {
          is_free: false,
          price: { cents: 6000, currency: "sgd", is_flexible: false },
          require_approval: true,
        },
      }),
    );
    expect(ev.is_free).toBe(false);
    expect(ev.price_min).toBe(60);
    expect(ev.price_max).toBe(60);
  });

  it("zero-cents price (price.cents=0) → is_free true (existing behaviour)", () => {
    const ev = normalizeEvent(
      makeEntry({
        ticket_info: {
          is_free: true,
          price: { cents: 0, currency: "sgd", is_flexible: false },
        },
      }),
    );
    expect(ev.is_free).toBe(true);
    expect(ev.price_min).toBe(0);
  });

  it("sold-out flag propagates", () => {
    const ev = normalizeEvent(
      makeEntry({ ticket_info: { is_free: false, is_sold_out: true, price: null } }),
    );
    expect(ev.is_sold_out).toBe(true);
  });
});

describe("luma filterSeriesParents", () => {
  it("keeps independent events", () => {
    const kept = filterSeriesParents([makeEntry()]);
    expect(kept).toHaveLength(1);
  });

  it("drops series-parent containers, keeps child events", () => {
    const parent = makeEntry({
      api_id: "evt-parent",
      event: { api_id: "evt-parent", event_type: "series", recurrence_id: null },
    });
    const child = makeEntry({
      api_id: "evt-child",
      event: { api_id: "evt-child", event_type: "independent", recurrence_id: "rec-1" },
    });
    const kept = filterSeriesParents([parent, child]);
    expect(kept.map((e) => e.api_id)).toEqual(["evt-child"]);
  });
});

describe("scrapeLuma", () => {
  it("parses __NEXT_DATA__ and digs to props.pageProps.initialData.data.events", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: () =>
        Promise.resolve(
          makeListingHtml([
            makeEntry(),
            makeEntry({ api_id: "evt-002", event: { api_id: "evt-002", name: "Second" } }),
          ]),
        ),
    });
    const res = await scrapeLuma();
    expect(res.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledOnce();
    const upserted = vi.mocked(upsertEvents).mock.calls[0][0] as EventInsert[];
    expect(upserted.every((e) => e.source === "luma")).toBe(true);
  });

  it("throws on non-200 response", async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 503, text: () => Promise.resolve("") });
    await expect(scrapeLuma()).rejects.toThrow(/503/);
  });

  it("bounds the listing fetch with an abort signal (M6: no hang stalls the fast group)", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: () => Promise.resolve(makeListingHtml([makeEntry()])),
    });
    await scrapeLuma();
    const [, init] = mockFetch.mock.calls[0];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("throws when the events node is missing (schema drift surfaces loudly)", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: () =>
        Promise.resolve(`<script id="__NEXT_DATA__" type="application/json">{"props":{}}</script>`),
    });
    await expect(scrapeLuma()).rejects.toThrow();
  });

  it("empty events array → found 0, no upsert", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: () => Promise.resolve(makeListingHtml([])),
    });
    const res = await scrapeLuma();
    expect(res.found).toBe(0);
    expect(upsertEvents).not.toHaveBeenCalled();
  });
});

describe("luma buildImageUrl", () => {
  it("returns the absolute cover_url", () => {
    expect(buildImageUrl(makeEntry())).toBe("https://images.lumacdn.com/uploads/33/abc.png");
  });
  it("returns null when cover_url missing", () => {
    expect(buildImageUrl(makeEntry({ event: { cover_url: null } }))).toBeNull();
  });
});
