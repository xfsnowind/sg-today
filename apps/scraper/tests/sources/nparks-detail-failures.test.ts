/**
 * nparks reads each "Free" or unpriced event's detail page, because the card's
 * "Free" is sometimes wrong and the page's ticket panel names the fee. A page
 * that answered non-2xx or did not answer was skipped without a trace (#346):
 * a run with every page refused read like a run where no page had a fee, and
 * the card's "Free" was written over a fee an earlier run had read.
 *
 * The real `upsertEvents` runs against an in-memory PostgREST, so a case can
 * scrape twice and look at the row left behind.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({ schema: { events: { unique: [["source", "source_id"]] } } });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/autofix/date-backstop.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/occurrences/occurrence-backstop.js", () => ({
  applyOccurrenceAutoFix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/category/category-fix-buffer.js", () => ({ enqueueSuspicious: vi.fn() }));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import {
  drainFetchFailures,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { scrapeNParks } from "../../src/sources/nparks.js";
import { renderHealthDigest } from "../lib/render-digest.js";

const TIMEOUT = "The operation was aborted due to timeout";

/** A listing card: `cost` is its pill's text, "Free" or an amount. */
function card(slug: string, cost = "Free", title = `Guided Walk ${slug}`): string {
  return `
    <div class="card-wrapper event-card">
      <div class="event-card-type-cost"><p>GUIDED TOURS | ONE-OFF <span>${cost}</span></p></div>
      <a class="event-card-title" href="/visit/events/event-detail/${slug}" title="${title}">${title}</a>
      <div class="event-card-particular">Sat, 20 Jun 2026 09:00AM - 11:00AM</div>
    </div><!-- ${"x".repeat(1500)} -->`;
}

/** A detail page whose ticket panel reads `cost`. */
const detail = (cost: string) =>
  new Response(`<img src="/icons/ticket.png" alt="ticket"/><div><strong>${cost}</strong></div>`);

/** Answer page 1 of the listing with `cards`, and every detail page by its slug. */
function serve(cards: string[], page: (slug: string) => Response | Promise<Response>) {
  mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const first = String(init.body).includes("currentPage=1");
      return new Response(first ? cards.join("") : "<div>empty</div>");
    }
    return page(url.split("/").at(-1)!);
  });
}

const refused = () => new Response("Forbidden", { status: 403 });
const slugs = (n: number) => Array.from({ length: n }, (_, i) => `walk-${i}`);
const urlOf = (slug: string) => `https://www.nparks.gov.sg/visit/events/event-detail/${slug}`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-04-01T04:00:00Z") });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  db.reset();
  clearRuleCache();
  resetFetchFailures();
  resetStructureWarnings();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("nparks detail pages that fail to load reach the digest (#346)", () => {
  // A refusal ends the reading, so only the five pages open at the time are asked for.
  it.each<[string, () => Response, object, number]>([
    ["a 403", refused, { status: 403 }, 5],
    ["a 503", () => new Response("", { status: 503 }), { status: 503 }, 12],
    [
      "a timeout",
      () => {
        throw new Error(TIMEOUT);
      },
      { error: TIMEOUT },
      12,
    ],
  ])("reports %s on every page as a block", async (_what, answer, cause, asked) => {
    serve(
      slugs(12).map((s) => card(s)),
      answer,
    );

    expect((await scrapeNParks()).found).toBe(12);

    const failures = drainFetchFailures();
    expect(failures).toEqual([
      expect.objectContaining({ source: "nparks", ...cause, count: asked, urlCount: asked }),
    ]);
    const { subject, text } = await renderHealthDigest({ fetchFailures: failures });
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain(urlOf("walk-0"));
  });

  it("reports one failed page among 12 under Watch, not as a block", async () => {
    serve(
      slugs(12).map((s) => card(s)),
      (slug) => (slug === "walk-7" ? new Response("", { status: 503 }) : detail("Free")),
    );

    await scrapeNParks();

    const failures = drainFetchFailures();
    expect(failures).toEqual([
      expect.objectContaining({
        source: "nparks",
        status: 503,
        count: 1,
        urls: [urlOf("walk-7")],
        scattered: { checked: 12 },
      }),
    ]);
    const { subject, text } = await renderHealthDigest({ fetchFailures: failures });
    expect(subject).not.toContain("ACTION REQUIRED");
    expect(text).toContain("on 1 of 12 pages checked, too few to be a block");
  });

  // #442: the listing still names every page, so the way we build or follow
  // their addresses no longer fits the site.
  it("escalates when most pages answer 404, and says to check their address", async () => {
    serve(
      slugs(12).map((s) => card(s)),
      (slug) => (slug === "walk-7" ? detail("Free") : new Response("", { status: 404 })),
    );

    await scrapeNParks();

    const { subject, text } = await renderHealthDigest({ fetchFailures: drainFetchFailures() });
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain("pages moved: nparks");
    expect(text).toMatch(/nparks: 11 of 12 pages checked answered 404/);
    expect(text).toContain(urlOf("walk-0"));
    expect(text).not.toContain("no action needed");
    expect(text).not.toMatch(/refused|blocked/);
  });

  it("leaves a few deleted pages in the no-action part", async () => {
    serve(
      slugs(12).map((s) => card(s)),
      (slug) => (slug === "walk-7" ? new Response("", { status: 404 }) : detail("Free")),
    );

    await scrapeNParks();

    const { subject, text } = await renderHealthDigest({ fetchFailures: drainFetchFailures() });
    expect(subject).not.toContain("ACTION REQUIRED");
    expect(text).toContain("nparks: the listing names 1 page that is not live");
  });

  it("reports a page whose body stops downloading as a failed fetch", async () => {
    serve([card("walk")], () => {
      const res = detail("$60.00 per Child");
      vi.spyOn(res, "text").mockRejectedValue(new Error(TIMEOUT));
      return res;
    });

    await scrapeNParks();

    expect(drainFetchFailures()).toEqual([
      expect.objectContaining({ source: "nparks", url: urlOf("walk"), error: TIMEOUT }),
    ]);
  });

  it("reports nothing when every page names a fee or Free", async () => {
    serve([card("free"), card("paid"), card("bare", "")], (slug) =>
      detail(slug === "paid" ? "$5" : "Free"),
    );

    await scrapeNParks();

    expect(drainFetchFailures()).toEqual([]);
    const { text } = await renderHealthDigest({ structureWarnings: drainStructureWarnings() });
    expect(text).not.toContain("detail pages named no fee");
  });
});

// A 200 "Page not found" or maintenance page has no ticket panel. It was taken
// for a page that names no fee, so nothing was reported and the card's "Free"
// cleared a stored fee (#441).
describe("nparks detail pages that answer without a ticket panel (#441)", () => {
  const notFound = () => new Response("<html><title>Page not found</title></html>");

  async function digest() {
    const structureWarnings = drainStructureWarnings();
    return renderHealthDigest({ fetchFailures: drainFetchFailures(), structureWarnings });
  }

  it("names one such page among 12 under Watch", async () => {
    serve(
      slugs(12).map((s) => card(s)),
      (slug) => (slug === "walk-7" ? notFound() : detail("Free")),
    );

    await scrapeNParks();

    const { subject, text } = await digest();
    expect(subject).not.toContain("ACTION REQUIRED");
    expect(text).toContain("nparks: 1 of 12 detail pages named no fee");
    expect(text).toContain("walk-7");
  });

  it("escalates when more than half of the pages that answered are such pages", async () => {
    serve(
      slugs(12).map((s) => card(s)),
      (slug) => {
        const n = Number(slug.split("-")[1]);
        // One refused page alone stays under Watch.
        if (n < 1) return new Response("", { status: 503 });
        return n < 7 ? notFound() : detail("Free");
      },
    );

    await scrapeNParks();

    const { subject, text } = await digest();
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain("nparks: 6 of 11 detail pages named no fee");
  });
});

describe("nparks: a price whose detail page was not read (#346, #441)", () => {
  const stored = () => db.rows("events")[0];
  const PAID = { is_free: false, price_min: 60, price_max: 72, currency: "SGD" };

  /** Run 1: the card says Free and the detail page names a $60-$72 fee. */
  async function storeFee() {
    serve([card("camp")], () => detail("$60.00 - $72.00 per Child"));
    await scrapeNParks();
    expect(stored()).toMatchObject(PAID);
  }

  it.each<[string, () => Response]>([
    ["is refused", refused],
    [
      "times out",
      () => {
        throw new Error(TIMEOUT);
      },
    ],
    ["has no ticket panel", () => new Response("<html><h1>Under maintenance</h1></html>")],
    ["has a ticket panel that names no price", () => detail("Please call us")],
  ])("keeps the stored fee when the page %s", async (_what, answer) => {
    await storeFee();

    serve([card("camp")], answer);
    await scrapeNParks();

    expect(stored()).toMatchObject(PAID);
    expect(stored().category).not.toContain("free");
  });

  it.each<[string, number, () => Response]>([
    ["the site refused an earlier one", 5, refused],
    ["the cap on event pages comes first", 300, () => detail("Free")],
  ])("keeps the stored fee when the page is not asked for: %s", async (_why, before, answer) => {
    await storeFee();

    serve(
      [...slugs(before), "camp"].map((s) => card(s)),
      answer,
    );
    await scrapeNParks();

    expect(mockFetch).not.toHaveBeenLastCalledWith(urlOf("camp"), expect.anything());
    expect(db.rows("events")).toHaveLength(before + 1);
    expect(stored()).toMatchObject({ source_id: "camp", ...PAID });
  });

  it("keeps the stored fee when the site refused a page of the listing", async () => {
    await storeFee();

    const pager = `<li class="page-item next-last " data-pagerindex="2"></li>`;
    mockFetch.mockReset();
    mockFetch
      .mockResolvedValueOnce(new Response(card("camp") + pager))
      .mockResolvedValue(refused());
    await scrapeNParks();

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(stored()).toMatchObject({ source_id: "camp", ...PAID });
  });

  it("keeps a stored fee that has only an upper bound", async () => {
    await storeFee();
    Object.assign(stored(), { price_min: null, price_max: 25 });

    serve([card("camp")], refused);
    await scrapeNParks();

    expect(stored()).toMatchObject({ is_free: false, price_min: null, price_max: 25 });
  });

  it("clears the stored fee once the page is read and says Free", async () => {
    await storeFee();

    serve([card("camp")], () => detail("Free"));
    await scrapeNParks();

    expect(stored()).toMatchObject({ is_free: true, price_min: null, price_max: null });
    expect(stored().category).toContain("free");
  });

  it("takes the amount the card itself shows over the stored one", async () => {
    const donation = (amount: number) =>
      card("tree", `$${amount}.00`, `Donation of $${amount} per tree`);
    serve([donation(300)], () => detail("$300.00 per Number of Tree(s)"));
    await scrapeNParks();
    expect(stored()).toMatchObject({ price_min: 300 });

    serve([donation(350)], refused);
    await scrapeNParks();

    expect(stored()).toMatchObject({ is_free: false, price_min: 350, price_max: 350 });
  });

  it("asks the donation in the title, though the card and the page say Free (#511)", async () => {
    serve([card("tree", "Free", "Donation of $300 per tree")], () => detail("Free"));
    await scrapeNParks();

    expect(stored()).toMatchObject({ is_free: false, price_min: 300, price_max: 300 });
    expect(stored().category).not.toContain("free");
  });

  it("keeps a stored Free for a card that says nothing about the price", async () => {
    serve([card("bare", "")], () => detail("Free"));
    await scrapeNParks();
    expect(stored()).toMatchObject({ is_free: true });

    serve([card("bare", "")], refused);
    await scrapeNParks();

    expect(stored()).toMatchObject({ is_free: true, price_min: null });
    expect(stored().category).toContain("free");
  });

  // No fee is known for it, and the card's Free is right far more often than
  // not (8 of 8 in the 2026-12-22 recording). The digest names the page.
  it("writes the card's Free for an event no run has read a fee for", async () => {
    serve([card("new")], refused);
    await scrapeNParks();

    expect(stored()).toMatchObject({ is_free: true, price_min: null });
  });
});
