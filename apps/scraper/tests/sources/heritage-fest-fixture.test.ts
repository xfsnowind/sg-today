/**
 * Heritage Fest golden-fixture tests (Improvement Roadmap I7).
 *
 * The festival page is HTML-driven (no usable JSON-LD — startDate is a
 * `0001-01-01` sentinel). Real schedule comes from the visible prose
 * `<p><strong>DD Mon • HH:MMam</strong></p>` inside each `.card-body`.
 * Two parsers carry the load:
 *
 *   - `parseFestCards` (sources/heritage.ts)   — HTML → FestCard[]
 *   - `parseHeritageFestDate` (lib/handlers/heritage-fest-date.ts)
 *                                              — prose → schedule + occurrences
 *
 * Edge cases captured:
 *   - listing-page1: multi-month comma list ("21 May, 28 May, 4, 11 Jun •
 *     10:00am") — exercises the multi-segment regex AND the cluster
 *     year-inference fix (P2a 2026-06-21 audit).
 *   - listing-page1 row 3: bare "17 May" with no time — pins the
 *     "single date, no time" branch.
 *   - listing-with-date-range: "24 Apr - 24 May • 10:00am" — must BAIL
 *     (parser returns null) so the DeepSeek backstop can run.
 */
import { describe, it, expect, vi } from "vitest";
import { loadFixture } from "../fixtures/_helpers/load.js";

// Importing heritage.ts pulls supabase + upsert transitively (festCardToEvent
// is private, only parseFestCards is exported). Mock both so we don't need
// live env vars.
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn(),
  upsertOccurrences: vi.fn(),
}));

import { parseFestCards, maxFestPage } from "../../src/sources/heritage.js";
import { parseHeritageFestDate } from "../../src/lib/handlers/heritage-fest-date.js";

// Frozen "now" so cluster year-inference is deterministic — without this,
// "9 May" parsed in June would yield 2026 today but 2027 once we're past
// May next year, making the test brittle.
const NOW_FROZEN = new Date("2026-04-15T12:00:00+08:00");

describe("heritage-fest golden fixtures", () => {
  it("parses 3 cards from listing-page1 (title, date prose, detail path)", () => {
    const html = loadFixture("heritage-fest", "listing-page1-2026-06-21.html");
    const cards = parseFestCards(html);

    expect(cards).toHaveLength(3);

    const trail = cards.find((c) => c.title.startsWith("Heritage Trail"))!;
    expect(trail.detailPath).toBe("/sgheritagefest/programmes/heritage-trail-kampong-glam");
    expect(trail.dateProse).toContain("9, 16, 23 May");
    expect(trail.dateProse).toContain("03:30pm");

    const cooking = cards.find((c) => c.title === "Peranakan Cooking Demo")!;
    expect(cooking.dateProse).toContain("21 May, 28 May, 4, 11 Jun");

    const opening = cards.find((c) => c.title === "HeritageFest Opening Ceremony")!;
    expect(opening.dateProse).toBe("17 May");
  });

  it("expands the 3-date 'May only' list to 3 occurrences at the same time", () => {
    const html = loadFixture("heritage-fest", "listing-page1-2026-06-21.html");
    const cards = parseFestCards(html);
    const trail = cards.find((c) => c.title.startsWith("Heritage Trail"))!;

    const parsed = parseHeritageFestDate(trail.dateProse, NOW_FROZEN);
    expect(parsed).not.toBeNull();
    expect(parsed!.is_recurring).toBe(true);
    expect(parsed!.occurrences).toHaveLength(3);
    const dates = parsed!.occurrences!.map((o) => o.date).sort();
    expect(dates).toEqual(["2026-05-09", "2026-05-16", "2026-05-23"]);
    // All three at 15:30 SGT (03:30pm).
    for (const occ of parsed!.occurrences!) {
      expect(occ.start_time).toBe("15:30");
    }
  });

  it("expands the multi-month list and pins all entries to one year (P2a cluster fix)", () => {
    const html = loadFixture("heritage-fest", "listing-page1-2026-06-21.html");
    const cards = parseFestCards(html);
    const cooking = cards.find((c) => c.title === "Peranakan Cooking Demo")!;

    const parsed = parseHeritageFestDate(cooking.dateProse, NOW_FROZEN);
    expect(parsed).not.toBeNull();
    expect(parsed!.is_recurring).toBe(true);
    const dates = parsed!.occurrences!.map((o) => o.date).sort();
    // 4 entries: 21 May, 28 May, 4 Jun, 11 Jun — all 2026 (no phantom 2027).
    expect(dates).toEqual(["2026-05-21", "2026-05-28", "2026-06-04", "2026-06-11"]);
  });

  it("parses a bare 'DD Mon' single date with no time as a non-recurring entry", () => {
    const parsed = parseHeritageFestDate("17 May", NOW_FROZEN);
    expect(parsed).not.toBeNull();
    expect(parsed!.is_recurring).toBeFalsy();
    // 17 May 00:00 SGT === 16 May 16:00 UTC. Assert on the UTC ISO the
    // upserter actually writes, which is the canonical representation.
    expect(parsed!.start_time).toBe("2026-05-16T16:00:00.000Z");
  });

  it("parses a 'DD Mon - DD Mon' range as a start/end pair (P4e behaviour change)", () => {
    const html = loadFixture("heritage-fest", "listing-with-date-range-2026-06-21.html");
    const cards = parseFestCards(html);
    expect(cards).toHaveLength(1);
    const longRun = cards[0];
    expect(longRun.title).toBe("Festival Long Run Exhibition");

    // Audit 2026-06-22 P4e — ranges resolve natively. Fixture prose:
    // "24 Apr - 24 May • 10:00am".
    const parsed = parseHeritageFestDate(longRun.dateProse, NOW_FROZEN);
    expect(parsed).not.toBeNull();
    expect(parsed!.is_recurring).toBe(false);
    expect(parsed!.start_time).toBe("2026-04-24T02:00:00.000Z");
    expect(parsed!.end_time).toBe("2026-05-24T15:59:00.000Z");
  });

  it("reads the pagination upper bound from listing markup", () => {
    const html = loadFixture("heritage-fest", "listing-page1-2026-06-21.html");
    expect(maxFestPage(html)).toBeGreaterThanOrEqual(2);
  });
});
