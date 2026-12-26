/**
 * #289: eventbrite's detail requests (image, ticket-class price, description)
 * answered a refusal or an outage with null and recorded nothing, so a 429 read
 * as "no image / no price / no description" and the digest never heard of it.
 * A failed price request also wrote null over the stored price.
 *
 * Every Eventbrite request carries the API key as `?token=`, and a recorded
 * failure reaches the digest email and `scrape_health_snapshots`, so every case
 * checks that nothing recorded carries the key.
 *
 * Offline: fetch is stubbed, and the key is a fake set for this file.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const db = await vi.hoisted(async () => {
  // eventbrite reads its key at import.
  vi.stubEnv("EVENTBRITE_API_KEY", "fake-key-289");
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));
// The real parser, with a way to make one call throw.
const parseRecurringSchedule = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/dates/schedule-parser.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/lib/dates/schedule-parser.js")>();
  parseRecurringSchedule.mockImplementation(actual.parseRecurringSchedule);
  return { ...actual, parseRecurringSchedule };
});

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import {
  drainFetchFailures,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { scrapeEventbrite } from "../../src/sources/eventbrite.js";
import { takeUpserted } from "../helpers/upsert-capture.js";
import { renderHealthDigest } from "../lib/render-digest.js";

const KEY = "fake-key-289";
const API = "https://www.eventbriteapi.com/v3";

/** A paid Singapore event as the search returns it. */
function searchResult(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: `Workshop ${id}`,
    summary: "A paid workshop",
    start_date: "2027-01-15",
    start_time: "19:00",
    end_date: "2027-01-15",
    end_time: "21:00",
    timezone: "Asia/Singapore",
    is_free: false,
    image: { url: `https://img.evbuc.com/${id}.jpg` },
    locations: [{ type: "country", name: "Singapore" }],
    ...extra,
  };
}

/**
 * Answer both searches with `results`, and every GET with `detail`. The searches
 * are POSTs, so a failure recorded here came from a detail request.
 */
function serve(results: unknown[], detail: (url: string) => Promise<unknown>) {
  mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      return {
        ok: true,
        status: 200,
        json: async () => ({ events: { results, pagination: { continuation: null } } }),
      };
    }
    return detail(url);
  });
}

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const refused = async () => ({ ok: false, status: 429, json: async () => ({}) });

function eventbriteFailures() {
  const all = drainFetchFailures();
  expect(JSON.stringify(all), "a recorded failure carries the API key").not.toContain(KEY);
  return all.filter((f) => f.source === "eventbrite");
}

beforeEach(() => {
  mockFetch.mockReset();
  resetFetchFailures();
  resetStructureWarnings();
  takeUpserted();
});

describe("eventbrite detail requests that fail reach the digest (#289)", () => {
  // One event that makes all three requests: no image url but an image id, paid,
  // and a 08:00 SGT start, which is midnight UTC and asks for the description.
  const allThree = searchResult("ev-1", {
    image: null,
    image_id: "img-1",
    start_time: "08:00",
    end_time: "10:00",
  });
  const urls = [
    `${API}/media/img-1/`,
    `${API}/events/ev-1/?expand=ticket_classes`,
    `${API}/events/ev-1/`,
  ];

  it.each<[string, (url: string) => Promise<unknown>, Record<string, unknown>]>([
    ["an HTTP 429", refused, { status: 429 }],
    [
      "a network error",
      async () => {
        throw new TypeError("fetch failed");
      },
      { error: "fetch failed" },
    ],
  ])("records %s on all three, without the token", async (_what, answer, outcome) => {
    serve([allThree], answer);

    const result = await scrapeEventbrite();

    expect(result.found).toBe(1);
    const failures = eventbriteFailures();
    expect(failures, "recorded eventbrite fetch failures").toHaveLength(1);
    // Three of three refused: a block, so the row escalates (no `scattered`).
    expect(failures[0]).toMatchObject({ ...outcome, count: 3, urlCount: 3 });
    expect(failures[0].scattered).toBeUndefined();
    expect([...(failures[0].urls ?? [])].sort()).toEqual([...urls].sort());
  });

  it("records an error that quotes the requested url, without the token", async () => {
    // undici's message for a url it cannot parse quotes the url, token included.
    // Each request's message differs, so each is its own row.
    serve([allThree], async (url) => {
      throw new TypeError(`Failed to parse URL from ${url}`);
    });

    await scrapeEventbrite();

    const failures = eventbriteFailures();
    expect(failures, "recorded eventbrite fetch failures").toHaveLength(3);
    for (const f of failures) expect(f.error).toContain(`Failed to parse URL from ${API}/`);
  });

  // A timeout or a dropped connection while the body downloads is the same
  // network failure as one before the headers: the request did not get through,
  // so it is a fetch failure judged by the sweep, not a structure warning.
  // Measured with undici (#364 review): a 200 that stalls mid-body rejects
  // `json()` with a TimeoutError, a dropped one with `TypeError: terminated`.
  it.each<[string, () => Error]>([
    [
      "a timeout",
      () => new DOMException("The operation was aborted due to timeout", "TimeoutError"),
    ],
    ["a dropped connection", () => new TypeError("terminated")],
  ])("records %s while reading a 200's body as a fetch failure", async (_what, error) => {
    serve([allThree], async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw error();
      },
    }));

    await scrapeEventbrite();

    expect(drainStructureWarnings().filter((w) => w.source === "eventbrite")).toEqual([]);
    const failures = eventbriteFailures();
    expect(failures, "recorded eventbrite fetch failures").toHaveLength(1);
    expect(failures[0]).toMatchObject({ error: error().message, count: 3, urlCount: 3 });
    expect(failures[0].status).toBeUndefined();
  });

  it("files a few failures among many requests of one kind as scattered", async () => {
    // 30 events, each asking for an image and a price. Two of the 30 price
    // requests fail, under a tenth of them.
    const results = Array.from({ length: 30 }, (_, i) =>
      searchResult(`ev-${i}`, { image: null, image_id: `img-${i}` }),
    );
    serve(results, async (url) => {
      if (url.includes("/media/"))
        return ok({ image_sizes: { large: "https://img.evbuc.com/l.jpg" } });
      if (url.includes("/events/ev-3/") || url.includes("/events/ev-7/")) {
        return { ok: false, status: 500 };
      }
      return ok({ is_free: false, ticket_classes: [{ cost: { value: 2500, currency: "SGD" } }] });
    });

    await scrapeEventbrite();

    const failures = eventbriteFailures();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ status: 500, count: 2, scattered: { checked: 30 } });
  });

  // The API has an hourly limit, and a run can ask it for 500 prices.
  it.each([429, 403])("asks for no more prices after an HTTP %d", async (status) => {
    let asked = 0;
    serve(
      Array.from({ length: 100 }, (_, i) => searchResult(`ev-${i}`)),
      async () =>
        ++asked > 60
          ? { ok: false, status }
          : ok({
              is_free: false,
              ticket_classes: [
                { cost: { value: 2500, currency: "SGD" }, on_sale_status: "AVAILABLE" },
              ],
            }),
    );

    await scrapeEventbrite();

    // Five at a time, so up to four more are on their way when the refusal comes.
    expect(asked).toBeGreaterThan(60);
    expect(asked).toBeLessThanOrEqual(65);
    const rows = takeUpserted();
    expect(rows).toHaveLength(100);
    expect(rows.filter((r) => r.price_min === 25)).toHaveLength(60);
    // The others carry no price, so the stored one stays.
    expect(rows.filter((r) => !("price_min" in r) && !("price_max" in r))).toHaveLength(40);

    const [failure] = eventbriteFailures();
    expect(failure).toMatchObject({ status });
    expect(failure.scattered, "a refusal is a block, however late it comes").toBeUndefined();
    const [warning] = drainStructureWarnings().filter((w) => w.source === "eventbrite");
    expect(warning).toMatchObject({
      kind: "unwritten",
      detail:
        "read the prices of 60 of 100 events before the API refused one, so the others keep the " +
        "price that is stored",
    });
  });

  it.each([429, 403])("asks for no more descriptions after an HTTP %d", async (status) => {
    // Free, so the description is all that a run asks for. At 08:00 SGT each needs its own.
    const event = (day: number) =>
      searchResult(`ev-${day}`, {
        is_free: true,
        start_date: `2027-01-${day}`,
        start_time: "08:00",
        end_date: `2027-01-${day}`,
      });
    const asked: string[] = [];
    serve([event(14), event(13), event(12), event(11)], async (url) => {
      asked.push(url.split("?")[0]);
      return asked.length > 2 ? { ok: false, status } : ok({ description: { text: "" } });
    });

    await scrapeEventbrite();

    expect(asked).toEqual([11, 12, 13].map((day) => `${API}/events/ev-${day}/`));
    expect(takeUpserted()).toHaveLength(4);
    const [failure] = eventbriteFailures();
    expect(failure).toMatchObject({ status, count: 1 });
    expect(failure.scattered, "a refusal is a block, however late it comes").toBeUndefined();
    expect(drainStructureWarnings().filter((w) => w.source === "eventbrite")).toMatchObject([
      {
        kind: "unwritten",
        detail:
          "read 2 of 4 event descriptions before the API refused one, so the others keep the " +
          "times that are stored, and a new event has those of the listing",
      },
    ]);
  });

  // Each kind is its own sweep (#364 review): one endpoint refused on every
  // request has stopped, however many requests the other two answered.
  it("escalates a kind refused on every request even when it is a small share of the run", async () => {
    // 15 paid events: 15 price requests, all answered. One starts 08:00 SGT
    // (midnight UTC), so it also asks for its description, refused: 1 of 16.
    const results = Array.from({ length: 15 }, (_, i) =>
      searchResult(`ev-${i}`, i === 0 ? { start_time: "08:00", end_time: "10:00" } : {}),
    );
    serve(results, async (url) =>
      url.includes("expand=ticket_classes")
        ? ok({ is_free: false, ticket_classes: [{ cost: { value: 2500, currency: "SGD" } }] })
        : refused(),
    );

    await scrapeEventbrite();

    const failures = eventbriteFailures();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ status: 429, count: 1, urls: [`${API}/events/ev-0/`] });
    expect(failures[0].scattered, "a fully refused kind is a block").toBeUndefined();
  });

  // PR #470 review: events can share an image, and each one requests it. Counted
  // as 12 pages requested, 6 gone is not most of them, though every request failed.
  it("escalates image addresses that all answer 404, counting a shared image once", async () => {
    serve(
      Array.from({ length: 12 }, (_, i) =>
        searchResult(`ev-${i}`, { image: null, image_id: `img-${i % 6}`, is_free: true }),
      ),
      async () => ({ ok: false, status: 404, json: async () => ({}) }),
    );

    await scrapeEventbrite();

    const { subject, text } = await renderHealthDigest({ fetchFailures: eventbriteFailures() });
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain("eventbrite: 6 of 6 pages checked answered 404");
  });

  it("leaves the price off a row whose price request failed, so the stored price stays", async () => {
    // upsertEvents writes only the columns a row carries (#186): a row without
    // the price keys keeps the stored price, one with `price_min: null` clears it.
    serve([searchResult("failed"), searchResult("no-paid")], async (url) =>
      url.includes("/events/failed/")
        ? refused()
        : ok({ is_free: false, ticket_classes: [{ donation: true }] }),
    );

    await scrapeEventbrite();

    const rows = new Map(takeUpserted().map((r) => [r.source_id, r]));
    expect(rows.get("failed")).not.toHaveProperty("price_min");
    expect(rows.get("failed")).not.toHaveProperty("price_max");
    // Eventbrite answered and listed no paid ticket: that is an observation.
    expect(rows.get("no-paid")).toMatchObject({ price_min: null, price_max: null });
  });

  // Until #865 such an answer cleared the stored price.
  it.each([
    ["an empty list of tickets", { is_free: false, ticket_classes: [] }],
    ["no list of tickets", { is_free: false }],
  ])("leaves the stored price alone after an answer with %s", async (_what, answer) => {
    serve([searchResult("ev-1")], async () => ok(answer));

    await scrapeEventbrite();

    const [row] = takeUpserted();
    expect(row).not.toHaveProperty("price_min");
    expect(row).not.toHaveProperty("price_max");
    expect(row).toMatchObject({ is_sold_out: false, is_sold_out_known: false });
  });

  // Without the status nobody can tell which ticket is gone (#865), and the price
  // would be that of an early bird again.
  it.each([
    ["renamed the sale status", { is_free: false, ticket_classes: [{ cost: { value: 2500 } }] }],
    ["has other words for it", { is_free: false, ticket_classes: [{ on_sale_status: "ON_SALE" }] }],
    ["sends no tickets any more", { is_free: false }],
  ])("reports that the API %s", async (_what, changed) => {
    const sold = { is_free: false, ticket_classes: [{ on_sale_status: "SOLD_OUT" }] };
    const warnings = () =>
      drainStructureWarnings().filter((w) => w.selector === "ticket_classes on_sale_status");
    const events = [searchResult("ev-1"), searchResult("ev-2"), searchResult("ev-3")];

    // One event without tickets is that event's, not the API's.
    serve(events, async (url) => ok(url.includes("/ev-1/") ? changed : sold));
    await scrapeEventbrite();
    expect(warnings()).toEqual([]);

    serve(events, async (url) => ok(url.includes("/ev-1/") ? sold : changed));
    await scrapeEventbrite();
    expect(warnings()).toEqual([
      expect.objectContaining({
        source: "eventbrite",
        detail: expect.stringContaining("2 of 3 events have no ticket that says"),
      }),
    ]);
  });

  // A 200 we cannot read is a parse break: the request got through, so it is
  // filed under structure warnings, not as an access failure. The two need
  // opposite fixes (new parsing vs a new egress or key).
  it("files a 200 it cannot read as a structure warning, not a fetch failure", async () => {
    serve([allThree], async (url) => {
      if (url.includes("/media/")) {
        return {
          ok: true,
          status: 200,
          json: async () => {
            throw new SyntaxError(`Unexpected token '<', "<!DOCTYPE "... is not valid JSON`);
          },
        };
      }
      // ticket_classes in another shape: `.filter` on it throws.
      if (url.includes("expand=ticket_classes")) return ok({ is_free: false, ticket_classes: {} });
      return ok(null);
    });

    await scrapeEventbrite();

    expect(eventbriteFailures(), "recorded eventbrite fetch failures").toEqual([]);
    const warnings = drainStructureWarnings().filter((w) => w.source === "eventbrite");
    expect(JSON.stringify(warnings), "a structure warning carries the API key").not.toContain(KEY);
    expect(warnings.map((w) => w.url).sort()).toEqual([...urls].sort());
    // Nothing was read, so the stored price stays, as on a failed request.
    expect(takeUpserted()[0]).not.toHaveProperty("price_min");
  });

  // Code outside the DeepSeek try in the description loop can throw (a parsed
  // time `new Date(...).toISOString()` rejects, #285). The run fails, and the
  // image and price failures it collected before that still reach the digest.
  it("records the failures already collected when the description loop throws", async () => {
    serve([allThree], async (url) =>
      url.startsWith(`${API}/events/ev-1/?token=`)
        ? ok({ description: { text: "Every Tuesday at 7pm." } })
        : refused(),
    );
    parseRecurringSchedule.mockImplementationOnce(() => {
      throw new RangeError("Invalid time value");
    });

    await expect(scrapeEventbrite()).rejects.toThrow("Invalid time value");

    const failures = eventbriteFailures();
    expect(failures, "recorded eventbrite fetch failures").toHaveLength(1);
    expect(failures[0]).toMatchObject({ status: 429, count: 2 });
  });
});

describe("eventbrite detail request headers", () => {
  it("asks the image endpoint for any type and the event endpoint for JSON, as before #289", async () => {
    serve([searchResult("ev-1", { image: null, image_id: "img-1" })], async (url) =>
      ok(url.includes("/media/") ? { url: "https://img.evbuc.com/x.jpg" } : { is_free: true }),
    );

    await scrapeEventbrite();

    const accept = (path: string) => {
      const call = mockFetch.mock.calls.find(([url]) => String(url).includes(path));
      return (call?.[1] as RequestInit | undefined)?.headers as Record<string, string>;
    };
    expect(accept("/media/img-1/").Accept).toBe("*/*");
    expect(accept("expand=ticket_classes").Accept).toBe("application/json");
  });
});
