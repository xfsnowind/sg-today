/**
 * The digest's "ticket releases in the next 7 days" section (#61 Task 7).
 *
 * 🚨 THIS IS THE PAYOFF OF THE WHOLE ISSUE, and it is the one part that only
 * became possible now. #60 could not have it: SISTIC lists an event only AFTER
 * its sale opens, so 0 of 108 measured rows carried a future release time and
 * the section would have been permanently empty. thekallang publishes ladders
 * BEFORE tickets open — Bruno Mars' presale is a live example — so there is
 * finally something to report.
 *
 * A 7-DAY WINDOW, not "all future releases". The digest is a daily operational
 * email, and its job here is "act this week". Releases sit a median 80 days
 * out, so an unbounded list would be dominated by things nobody can act on,
 * and the few that matter would be buried — the same dilution
 * `expectedEmptySources` exists to prevent elsewhere.
 *
 * EMPTY IS SILENT. Most days nothing releases within a week (2 of 34 live
 * pages have a future release at all), so a section that always rendered would
 * read as background noise within days and stop being read — exactly the
 * "day 1 and day 60 look identical" failure CLAUDE.md rule 3 describes.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: { from: (...args: unknown[]) => mockFrom(...args) },
}));

import {
  UPCOMING_RELEASE_DAYS,
  renderUpcomingReleases,
  renderUpcomingReleasesText,
} from "../../src/lib/digest/upcoming-releases.js";
// Separate module because the digest imports the renderer, and `supabase.ts`
// throws at import time without service-role env vars.
import { fetchUpcomingReleases } from "../../src/lib/digest/upcoming-releases-query.js";

const NOW = new Date("2026-09-06T12:00:00Z");

/** Mock the query chain `.select().not().gt().lte().order()`. */
function mockRows(rows: Record<string, unknown>[] | null, error?: { message: string }) {
  const answer = { data: rows, error: error ?? null, status: error ? 400 : 200 };
  const order = vi.fn().mockResolvedValue(answer);
  const lte = vi.fn().mockReturnValue({ order });
  const gt = vi.fn().mockReturnValue({ lte });
  const not = vi.fn().mockReturnValue({ gt });
  const select = vi.fn().mockReturnValue({ not });
  mockFrom.mockReturnValue({ select });
  return { select, not, gt, lte, order };
}

// `mockReset` alone leaves a `mockImplementation` in place, so the throwing
// stub below leaks into later tests. Reset the implementation explicitly.
beforeEach(() => {
  mockFrom.mockReset();
  mockFrom.mockImplementation(() => {
    throw new Error("mockFrom not configured for this test");
  });
});

describe("UPCOMING_RELEASE_DAYS", () => {
  it("is 7, matching the daily digest's action horizon", () => {
    expect(UPCOMING_RELEASE_DAYS).toBe(7);
  });
});

describe("fetchUpcomingReleases", () => {
  it("asks only for releases inside the window", async () => {
    const { gt, lte } = mockRows([]);
    await fetchUpcomingReleases(NOW);

    // Lower bound is NOW — a release that already happened is not upcoming.
    expect(gt.mock.calls[0][1]).toBe(NOW.toISOString());
    // Upper bound is NOW + 7 days.
    const expected = new Date(NOW.getTime() + 7 * 86_400_000).toISOString();
    expect(lte.mock.calls[0][1]).toBe(expected);
  });

  it("returns the rows ordered soonest-first", async () => {
    const soon = new Date(NOW.getTime() + 2 * 86_400_000).toISOString();
    const { order } = mockRows([
      { title: "Bruno Mars", source: "sportshub", on_sale_at: soon, on_sale_tiers: null },
    ]);

    expect(await fetchUpcomingReleases(NOW)).toMatchObject([{ title: "Bruno Mars" }]);
    // Soonest first: the operator reads the top of the list and acts.
    expect(order.mock.calls[0][0]).toBe("on_sale_at");
    expect(order.mock.calls[0][1]).toEqual({ ascending: true });
  });

  // A digest is a report ABOUT failures: it must not fail to send because one of
  // its sections could not be read, and it must say so (#825).
  it("answers with the error, and does not throw, when the query fails", async () => {
    mockRows(null, { message: "column missing" });
    expect(await fetchUpcomingReleases(NOW)).toEqual({ readError: "column missing" });
  });

  it("takes an answer without a body for a failed read", async () => {
    mockRows(null);
    expect(await fetchUpcomingReleases(NOW)).toEqual({ readError: "HTTP 200 without rows" });
  });

  it("survives a query that throws", async () => {
    mockFrom.mockImplementation(() => {
      throw new Error("fetch failed");
    });
    expect(await fetchUpcomingReleases(NOW)).toEqual({ readError: "fetch failed" });
  });
});

/** An instant as the database gives it: `+00:00`. The tiers are JSON of ours, with `.000Z` (#846). */
const asRead = (at: Date) => at.toISOString().replace(".000Z", "+00:00");

describe("renderUpcomingReleases", () => {
  const row = (over: Record<string, unknown> = {}) => ({
    title: "Bruno Mars - The Romantic Tour",
    source: "sportshub",
    on_sale_at: asRead(new Date(NOW.getTime() + 5 * 86_400_000)),
    on_sale_tiers: null,
    ...over,
  });

  it("renders nothing at all when no release is upcoming", () => {
    // 🚨 The anti-noise rule. Most days this is the case, and a section that
    // always rendered would be ignored within a week.
    expect(renderUpcomingReleases([], NOW)).toBeNull();
  });

  it("names the event, its source and the release time in SGT", () => {
    const html = renderUpcomingReleases([row()], NOW);
    expect(html).toContain("Bruno Mars");
    expect(html).toContain("sportshub");
    // SGT, because the operator and the audience are both in Singapore, and
    // a UTC instant would be read as local and be 8 hours wrong.
    expect(html).toMatch(/SGT/);
  });

  it("says how many days away, so urgency is readable without arithmetic", () => {
    const html = renderUpcomingReleases([row()], NOW);
    expect(html).toMatch(/5 days|in 5/);
  });

  it("marks a release happening today distinctly from one in a week", () => {
    const today = renderUpcomingReleases(
      [row({ on_sale_at: new Date(NOW.getTime() + 3 * 3_600_000).toISOString() })],
      NOW,
    );
    expect(today).toMatch(/today/i);
  });

  it("names the tier when the ladder says which one opens", () => {
    // With several tiers, "which sale opens" is the actionable detail — a
    // members-only presale is not the same event as a general sale.
    const html = renderUpcomingReleases(
      [
        row({
          on_sale_tiers: [
            {
              label: "Artist Presale",
              startsAt: new Date(NOW.getTime() + 5 * 86_400_000).toISOString(),
            },
            {
              label: "General Sale",
              startsAt: new Date(NOW.getTime() + 8 * 86_400_000).toISOString(),
            },
          ],
        }),
      ],
      NOW,
    );
    expect(html).toContain("Artist Presale");
  });

  it("escapes event titles, which are untrusted upstream text", () => {
    const html = renderUpcomingReleases([row({ title: "Show <script>alert(1)</script>" })], NOW);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("renderUpcomingReleasesText", () => {
  const row = (over: Record<string, unknown> = {}) => ({
    title: "Bruno Mars - The Romantic Tour",
    source: "sportshub",
    on_sale_at: asRead(new Date(NOW.getTime() + 5 * 86_400_000)),
    on_sale_tiers: null,
    ...over,
  });

  it("renders nothing when no release is upcoming", () => {
    expect(renderUpcomingReleasesText([], NOW)).toBeNull();
  });

  // The text part of the digest is plain text: a ruled heading like every other
  // section, then one bullet per release — no markup (2026-11-14 digest).
  it("is a ruled plain-text section with one bullet per release", () => {
    const text = renderUpcomingReleasesText([row()], NOW)!;
    const lines = text.split("\n");
    expect(lines[0]).toBe(`──── 🎟 Ticket releases in the next ${UPCOMING_RELEASE_DAYS} days ────`);
    expect(lines[1]).toBe("• Bruno Mars - The Romantic Tour (sportshub)");
    expect(lines[2]).toMatch(/^ {2}.*SGT · in 5 days$/);
    expect(text).not.toMatch(/<[a-z]/i);
  });

  it("keeps the tier label in front of the time", () => {
    const text = renderUpcomingReleasesText(
      [
        row({
          on_sale_tiers: [
            {
              label: "Artist Presale",
              startsAt: new Date(NOW.getTime() + 5 * 86_400_000).toISOString(),
            },
            {
              label: "General Sale",
              startsAt: new Date(NOW.getTime() + 8 * 86_400_000).toISOString(),
            },
          ],
        }),
      ],
      NOW,
    )!;
    expect(text).toMatch(/\n {2}Artist Presale — /);
  });

  it("leaves titles unescaped: it is not HTML", () => {
    expect(renderUpcomingReleasesText([row({ title: "Tom & Jerry" })], NOW)).toContain(
      "Tom & Jerry",
    );
  });
});
