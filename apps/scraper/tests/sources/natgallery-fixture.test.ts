/**
 * National Gallery golden-fixture tests (Improvement Roadmap I7).
 *
 * NatGallery's `scrapeNatGallery` runs sitemap → per-URL detail fetch →
 * JSON-LD lift. The fragile path is the **detail-page parse**, not the
 * sitemap walk; so this test exercises the pure extractors directly:
 *
 *   - `extractEventJsonLd` (lib/jsonld/jsonld-extractor.ts)   — Event JSON-LD lift
 *   - `extractTicketBlock` + `parseTicketPrice`        — visible-prose price
 *   - `computeIsFree`                                  — free-flag decision
 *   - `looksLikePlaceholderEnd` + `looksLikePlaceholderStart`
 *                                                      — year-3000 / SGT-8am
 *                                                        placeholder detection
 *
 * Edge cases captured:
 *   - detail-exhibition: standard exhibition with ticket prose ($20 standard,
 *     "Free admission" for citizens). Pins the typical $20 + is_free=false case.
 *   - detail-talk-free: talk with bare "Free admission. Registration required."
 *   - detail-placeholder-enddate: year-3000 sentinel in endDate (the
 *     long-running-exhibition pattern). Pins the placeholder detector.
 */
import { describe, it, expect, vi } from "vitest";
import { loadFixture } from "../fixtures/_helpers/load.js";

// Mock supabase + upsert side-effect modules so importing
// `national-gallery.ts` (which pulls them in for the runner-level
// `scrapeNatGallery` symbol) does not require live env vars.
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn(),
  upsertOccurrences: vi.fn(),
}));

import { extractEventJsonLd } from "../../src/lib/jsonld/jsonld-extractor.js";
import { extractTicketBlock, parseTicketPrice } from "../../src/lib/handlers/natgallery-ticket.js";
import {
  computeIsFree,
  looksLikePlaceholderEnd,
  looksLikePlaceholderStart,
} from "../../src/sources/national-gallery.js";

describe("natgallery golden fixtures", () => {
  it("lifts a standard exhibition with $20 ticket prose", () => {
    const html = loadFixture("natgallery", "detail-exhibition-2026-06-21.html");

    const ev = extractEventJsonLd(html);
    expect(ev).not.toBeNull();
    expect(ev!.name).toBe("Tropical: Stories from Southeast Asia & Latin America");
    expect(ev!.startDate).toBe("2026-11-18T10:00:00+08:00");
    expect(ev!.endDate).toBe("2027-03-22T19:00:00+08:00");

    // Real dates — not a placeholder
    expect(looksLikePlaceholderStart(ev!.startDate!, ev!.endDate)).toBe(false);
    expect(looksLikePlaceholderEnd(ev!.startDate!, ev!.endDate)).toBe(false);

    const ticketProse = extractTicketBlock(html);
    expect(ticketProse).toBeTruthy();
    const price = parseTicketPrice(ticketProse!);
    expect(price).not.toBeNull();
    expect(price!.min).toBe(15);
    expect(price!.max).toBe(20);
    expect(price!.currency).toBe("SGD");

    // Has a non-zero ticket price → not free overall.
    expect(computeIsFree(ev!.name!, ev!.description ?? null, price!.min, ticketProse)).toBe(false);
  });

  it("flags a free talk via 'Free admission' prose (no numeric tier)", () => {
    const html = loadFixture("natgallery", "detail-talk-free-2026-06-21.html");

    const ev = extractEventJsonLd(html);
    expect(ev).not.toBeNull();
    expect(ev!.name).toBe("Curator's Talk: Tropical");
    expect(ev!.startDate).toBe("2026-12-06T15:00:00+08:00");

    const ticketProse = extractTicketBlock(html);
    expect(ticketProse).toBeTruthy();
    // No numeric price → parseTicketPrice returns null (correct; "Free" is not $).
    expect(parseTicketPrice(ticketProse!)).toBeNull();
    // computeIsFree picks the "Free admission" marker out of the prose.
    expect(computeIsFree(ev!.name!, ev!.description ?? null, null, ticketProse)).toBe(true);
  });

  it("detects the year-3000 endDate placeholder so the UI can null it out", () => {
    const html = loadFixture("natgallery", "detail-placeholder-enddate-2026-06-21.html");

    const ev = extractEventJsonLd(html);
    expect(ev).not.toBeNull();
    expect(ev!.name).toBe("Tchang Ju Chi: A Different Sun");
    expect(ev!.startDate).toBe("2025-03-02T00:00:00+08:00");
    expect(ev!.endDate).toBe("3000-05-26T00:00:00+08:00");

    // The whole point of the placeholder detector — year ≥ 2099 should fire.
    expect(looksLikePlaceholderEnd(ev!.startDate!, ev!.endDate)).toBe(true);
  });
});
