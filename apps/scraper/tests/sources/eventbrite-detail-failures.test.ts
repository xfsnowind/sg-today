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
vi.mock("../../src/lib/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/upsert.js", () => import("../helpers/upsert-capture.js"));
// The real parser, with a way to make one call throw.
const parseRecurringSchedule = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/schedule-parser.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/lib/schedule-parser.js")>();
  parseRecurringSchedule.mockImplementation(actual.parseRecurringSchedule);
  return { ...actual, parseRecurringSchedule };
});

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { drainFetchFailures, resetFetchFailures } from "../../src/lib/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/structure-warnings.js";
import { scrapeEventbrite } from "../../src/sources/eventbrite.js";
import { takeUpserted } from "../helpers/upsert-capture.js";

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

  it("files a few failures among many requests as scattered", async () => {
    // 12 events, each asking for an image and a price: 24 requests. Two price
    // requests are refused, under a tenth of the 24.
    const results = Array.from({ length: 12 }, (_, i) =>
      searchResult(`ev-${i}`, { image: null, image_id: `img-${i}` }),
    );
    serve(results, async (url) => {
      if (url.includes("/media/"))
        return ok({ image_sizes: { large: "https://img.evbuc.com/l.jpg" } });
      if (url.includes("/events/ev-3/") || url.includes("/events/ev-7/")) return refused();
      return ok({ is_free: false, ticket_classes: [{ cost: { value: 2500, currency: "SGD" } }] });
    });

    await scrapeEventbrite();

    const failures = eventbriteFailures();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ status: 429, count: 2, scattered: { checked: 24 } });
  });

  it("leaves the price off a row whose price request failed, so the stored price stays", async () => {
    // upsertEvents writes only the columns a row carries (#186): a row without
    // the price keys keeps the stored price, one with `price_min: null` clears it.
    serve([searchResult("failed"), searchResult("no-tickets")], async (url) =>
      url.includes("/events/failed/") ? refused() : ok({ is_free: false, ticket_classes: [] }),
    );

    await scrapeEventbrite();

    const rows = new Map(takeUpserted().map((r) => [r.source_id, r]));
    expect(rows.get("failed")).not.toHaveProperty("price_min");
    expect(rows.get("failed")).not.toHaveProperty("price_max");
    // Eventbrite answered and listed no paid ticket: that is an observation.
    expect(rows.get("no-tickets")).toMatchObject({ price_min: null, price_max: null });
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
