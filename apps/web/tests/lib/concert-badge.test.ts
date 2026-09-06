/**
 * The single badge a concert card carries (#60).
 *
 * Two rules drive every case below and both are deliberate:
 *
 * 1. **Imminence outranks novelty.** A show three days out is actionable now
 *    (resale, swaps, last-minute plans) while a fresh release three months out
 *    can wait, so "this week" wins over "just on sale".
 * 2. **Sold-out is claimed only when OBSERVED.** `is_sold_out` is hardcoded
 *    `false` by 13 scrapers without ever checking, so the column alone means
 *    "nobody looked". `is_sold_out_known` is what makes the claim honest — see
 *    the migration in #60.
 */
import { describe, it, expect } from "vitest";
import type { Event } from "@sg-today/types";
import { concertBadge, THIS_WEEK_DAYS, JUST_ON_SALE_DAYS } from "@/lib/concert-badge";

const NOW = new Date("2026-09-03T12:00:00Z");

const base = {
  id: "c1",
  title: "Concert",
  description: null,
  language: "en",
  start_time: "2026-12-01T12:00:00Z",
  end_time: null,
  venue_id: null,
  category: ["music"],
  price_min: null,
  price_max: null,
  currency: "SGD",
  is_free: false,
  is_sold_out: false,
  on_sale_at: null,
  is_sold_out_known: false,
  ticket_url: null,
  image_url: null,
  source: "sistic",
  source_id: "s1",
  source_url: null,
  status: "active",
  created_at: "2026-09-01T00:00:00Z",
  updated_at: "2026-09-01T00:00:00Z",
  raw_date_text: null,
  raw_price_text: null,
  review_status: null,
  deepseek_response: null,
  reviewed_at: null,
  is_recurring: false,
  recurrence_pattern: null,
  schedule_pattern: null,
} satisfies Event;

describe("concertBadge", () => {
  it("flags an observed sold-out show", () => {
    expect(concertBadge({ ...base, is_sold_out: true, is_sold_out_known: true }, NOW)).toBe(
      "sold-out",
    );
  });

  it("flags a show inside the next week", () => {
    expect(concertBadge({ ...base, start_time: "2026-09-06T12:00:00Z" }, NOW)).toBe("this-week");
  });

  // Imminence outranks novelty — a show this week is actionable now.
  it("prefers this-week over just-on-sale", () => {
    expect(
      concertBadge(
        { ...base, start_time: "2026-09-06T12:00:00Z", on_sale_at: "2026-09-02T00:00:00Z" },
        NOW,
      ),
    ).toBe("this-week");
  });

  // Sold-out outranks everything, including an imminent show: a ticket you
  // cannot buy is the more useful fact.
  it("prefers an observed sold-out over this-week", () => {
    expect(
      concertBadge(
        {
          ...base,
          start_time: "2026-09-06T12:00:00Z",
          is_sold_out: true,
          is_sold_out_known: true,
        },
        NOW,
      ),
    ).toBe("sold-out");
  });

  it("flags a recent release as just-on-sale", () => {
    expect(concertBadge({ ...base, on_sale_at: "2026-08-25T00:00:00Z" }, NOW)).toBe("just-on-sale");
  });

  it("falls back to on-sale for an older release", () => {
    expect(concertBadge({ ...base, on_sale_at: "2026-01-15T00:00:00Z" }, NOW)).toBe("on-sale");
  });

  it("shows nothing when there is no release time and the show is far off", () => {
    expect(concertBadge(base, NOW)).toBeNull();
  });

  // Without this guard daysToShow goes negative, falls through to the
  // on_sale_at branch, and an in-progress concert renders "just on sale".
  it("returns null for a show already under way", () => {
    expect(
      concertBadge(
        { ...base, start_time: "2026-09-02T10:00:00Z", on_sale_at: "2026-08-25T00:00:00Z" },
        NOW,
      ),
    ).toBeNull();
  });

  // 🚨 The guard that makes the whole is_sold_out_known column worth having.
  // Needs a FAR start date: a nearer one matches "this-week" first and would
  // mask what this test isolates.
  it("ignores sold-out when it was never actually checked", () => {
    expect(
      concertBadge(
        {
          ...base,
          start_time: "2026-12-01T12:00:00Z",
          on_sale_at: "2026-08-25T00:00:00Z",
          is_sold_out: true,
          is_sold_out_known: false,
        },
        NOW,
      ),
    ).toBe("just-on-sale");
  });

  // The window was set to 30 days after measuring the real data: 14 days
  // covered only 6% of upcoming SISTIC music events (5 of 90) and the badge
  // would have been empty on many days — the "permanently empty feature"
  // failure mode. 30 days covers 16%; 60 would reach 38%, close enough to
  // "everything is on sale" to stop meaning anything.
  it("uses a 30-day just-on-sale window", () => {
    expect(JUST_ON_SALE_DAYS).toBe(30);
    expect(THIS_WEEK_DAYS).toBe(7);
  });

  it("treats the window edges as inclusive", () => {
    const dayMs = 86_400_000;
    const atEdge = new Date(NOW.getTime() - JUST_ON_SALE_DAYS * dayMs).toISOString();
    expect(concertBadge({ ...base, on_sale_at: atEdge }, NOW)).toBe("just-on-sale");

    const pastEdge = new Date(NOW.getTime() - (JUST_ON_SALE_DAYS + 1) * dayMs).toISOString();
    expect(concertBadge({ ...base, on_sale_at: pastEdge }, NOW)).toBe("on-sale");
  });
});

/**
 * `opening-soon` — tickets not yet purchasable (#61).
 *
 * 🚨 THIS IS THE BADGE THE WHOLE ISSUE EXISTS FOR. #60 could not have it:
 * SISTIC lists an event only AFTER its sale opens, so 0% of 108 measured rows
 * carried a future release time. thekallang does publish ladders before
 * tickets open — Bruno Mars' artist presale is a live example — so the shape
 * now exists in the data.
 *
 * It OUTRANKS `this-week`, which reverses that rule for this one case. The
 * reasoning: "starts in 3 days" is information, but "you cannot buy a ticket
 * until Thursday noon" is an ACTION with a deadline. A user who misses the
 * release cannot attend at all, whereas a user who knows a show is imminent
 * has already lost nothing. Nothing else in the badge set is a deadline.
 */
describe("concertBadge — opening-soon", () => {
  const inDays = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();

  it("flags a concert whose tickets have not opened yet", () => {
    expect(concertBadge({ ...base, on_sale_at: inDays(5) }, NOW)).toBe("opening-soon");
  });

  it("outranks this-week, because a release is a deadline and a date is not", () => {
    // Show in 3 days AND tickets open in 1 day: the actionable fact is the
    // release, since missing it means not attending at all.
    expect(concertBadge({ ...base, start_time: inDays(3), on_sale_at: inDays(1) }, NOW)).toBe(
      "opening-soon",
    );
  });

  it("still yields to an observed sold-out", () => {
    // Contradictory upstream data (not yet on sale, but reported sold out).
    // "You cannot buy this" is the more useful fact either way.
    expect(
      concertBadge(
        { ...base, on_sale_at: inDays(5), is_sold_out: true, is_sold_out_known: true },
        NOW,
      ),
    ).toBe("sold-out");
  });

  it("does not apply once the release time has passed", () => {
    expect(concertBadge({ ...base, on_sale_at: inDays(-1) }, NOW)).not.toBe("opening-soon");
  });

  it("applies however far out the release is", () => {
    // No upper bound on purpose. A release 6 months away is still the only
    // actionable fact about that concert — there is nothing else to say yet,
    // and no window can be justified from data we do not have.
    expect(concertBadge({ ...base, on_sale_at: inDays(180) }, NOW)).toBe("opening-soon");
  });

  it("does not fire for a show already under way", () => {
    // A concert in progress with a future release time is contradictory data;
    // the in-progress guard wins so the card says nothing rather than
    // something wrong.
    expect(
      concertBadge({ ...base, start_time: inDays(-0.5), on_sale_at: inDays(5) }, NOW),
    ).toBeNull();
  });
});

/**
 * A PASSED release still badges (#61 follow-up).
 *
 * 🚨 THE CASE THAT WAS SILENTLY DROPPED. Tickets normally stay on sale after
 * the release date, so "opened 5 Jun" is real information — and the scraper
 * used to null `on_sale_at` whenever every tier was already past, which made
 * those rows indistinguishable from "no release time was ever read" and left
 * them with NO badge at all.
 *
 * Measured on the 5 captured thekallang pages that carry a ladder: 4 of them
 * (BTS, The Weeknd, BIGBANG, Jay Chou) have every tier in the past. So this
 * was 80% of the pages the feature exists to read, showing nothing.
 *
 * `releaseInstant` now keeps the latest past tier, and this asserts the badge
 * turns that into the signal a user can act on.
 */
describe("concertBadge — a release that has already opened", () => {
  const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

  it("says on-sale for a long-opened release, not nothing", () => {
    // BTS' shape: opened months ago, show still far out, tickets still sold.
    expect(concertBadge({ ...base, on_sale_at: daysAgo(90) }, NOW)).toBe("on-sale");
  });

  it("says just-on-sale for a recent one", () => {
    expect(concertBadge({ ...base, on_sale_at: daysAgo(5) }, NOW)).toBe("just-on-sale");
  });

  it("distinguishes a passed release from one never captured", () => {
    // The distinction the null-collision destroyed.
    expect(concertBadge({ ...base, on_sale_at: daysAgo(90) }, NOW)).toBe("on-sale");
    expect(concertBadge({ ...base, on_sale_at: null }, NOW)).toBeNull();
  });
});

describe("concertBadge — a release time in the FUTURE", () => {
  // SISTIC lists an event only after its sale starts, so this is 0% today
  // (measured over 108 upcoming events). #61 changes that: thekallang
  // publishes release ladders BEFORE tickets open, so this shape is arriving.
  //
  // `sinceRelease` goes negative, which is `<= JUST_ON_SALE_DAYS` and renders
  // "just on sale" for tickets that are NOT yet purchasable — the worst kind of
  // wrong, because the user clicks through to a page that cannot sell them
  // anything. Guarded now rather than left for #61 to trip over.
  it("does not claim a not-yet-open sale is on sale", () => {
    const future = new Date(NOW.getTime() + 5 * 86_400_000).toISOString();
    expect(concertBadge({ ...base, on_sale_at: future }, NOW)).not.toBe("just-on-sale");
    expect(concertBadge({ ...base, on_sale_at: future }, NOW)).not.toBe("on-sale");
  });
});
