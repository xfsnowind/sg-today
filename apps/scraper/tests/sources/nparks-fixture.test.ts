/**
 * NParks golden-fixture tests (Improvement Roadmap I7).
 *
 * `parseEventCards` (sources/nparks.ts) is the pure listing-page parser:
 *   HTML → EventInsert[]. It anchors on `event-card-title`, walks back into
 *   a ~1200-char context window for image / cost-pill / date particulars,
 *   and surfaces price + free-flag from the `event-card-type-cost` pill.
 *
 * Edge cases captured (one fixture per card; padding holds the cards
 * outside each other's context window so the parser can isolate them):
 *   - listing-card-free: plain "Free" pill → is_free=true, no price.
 *   - listing-card-donation: "$300.00" pill but title carries
 *     "Donation of $300 per tree" — the audit-2026-06-21 P2a Pattern A
 *     short-circuit forces is_free=true while preserving the price
 *     fields so the UI can render "Donate $300".
 *   - listing-card-paid: regular paid workshop with "$55.05" pill →
 *     is_free=false, price_min=price_max=55.05.
 */
import { describe, it, expect, vi } from "vitest";
import { loadFixture } from "../fixtures/_helpers/load.js";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn(),
}));
vi.mock("../../src/lib/autofix/inline-autofix.js", () => ({
  applyDateAutoFix: vi.fn(),
}));

import { parseEventCards } from "../../src/sources/nparks.js";

describe("nparks golden fixtures", () => {
  it("parses a 'Free' guided walk: title + 09:00 start + is_free=true", () => {
    const html = loadFixture("nparks", "listing-card-free-2026-06-21.html");
    const cards = parseEventCards(html);

    expect(cards).toHaveLength(1);
    const walk = cards[0];
    expect(walk.title).toBe("Free Guided Walk at Bukit Timah");
    expect(walk.source).toBe("nparks");
    expect(walk.source_id).toBe("free-guided-walk");
    expect(walk.is_free).toBe(true);
    // No $ in the pill → price fields left unset (not zero).
    expect(walk.price_min ?? null).toBeNull();
    expect(walk.price_max ?? null).toBeNull();
    // SGT 09:00 on 04 Jul 2026. The card-level parser anchors off the
    // opening-time text inside event-card-particular. The closing time
    // (10:00AM) lifts into the daily-hours branch — end_time is only
    // populated for date ranges, not single-day events.
    expect(walk.start_time).toBe("2026-07-04T09:00:00+08:00");
    expect(walk.raw_date_text).toContain("04 Jul 2026");
  });

  it("forces is_free=true on a 'Donation of $300 per tree' title while preserving price_min", () => {
    const html = loadFixture("nparks", "listing-card-donation-2026-06-21.html");
    const cards = parseEventCards(html);

    expect(cards).toHaveLength(1);
    const tree = cards[0];
    expect(tree.title).toContain("Donation of $300");
    // Audit 2026-06-21 P2a Pattern A — donation idiom short-circuit.
    expect(tree.is_free).toBe(true);
    // Price still captured from the $300 pill (UI can render "Donate $300").
    expect(tree.price_min).toBe(300);
    expect(tree.price_max).toBe(300);
    expect(tree.currency).toBe("SGD");
  });

  it("captures a regular paid workshop with $55.05 → is_free=false", () => {
    const html = loadFixture("nparks", "listing-card-paid-2026-06-21.html");
    const cards = parseEventCards(html);

    expect(cards).toHaveLength(1);
    const ws = cards[0];
    expect(ws.title).toBe("Cyanotype Printing Workshop");
    expect(ws.is_free).toBe(false);
    expect(ws.price_min).toBe(55.05);
    expect(ws.price_max).toBe(55.05);
    expect(ws.currency).toBe("SGD");
    // 14:00 SGT on 12 Jul 2026 (single-day event → end_time stays null).
    expect(ws.start_time).toBe("2026-07-12T14:00:00+08:00");
  });
});
