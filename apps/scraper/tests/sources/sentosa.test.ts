/**
 * The fallback: the eventlisting API, then the events page behind it. A run takes it
 * when the sitemap gives no event page, so the sitemap answers 502 in this whole file.
 * The usual path is in `sentosa-event-pages.test.ts`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The real parseSentosaDate, HTML stripping and categorisation run. The
// database is the in-memory fake, so the stale-row sweep is read back from the
// rows it leaves; the write of the scraped rows is stood in for.
const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));

const SITEMAP_URL = "https://www.sentosa.com.sg/sitemap.xml";
const mockFetch = vi.fn();
vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
  url === SITEMAP_URL ? Promise.resolve({ ok: false, status: 502 }) : mockFetch(url, init),
);

import { upsertEvents } from "../../src/lib/store/upsert.js";
import {
  drainFetchFailures,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { scrapeSentosa } from "../../src/sources/sentosa.js";
import {
  findEventListingComponent,
  stripHtml,
  type JssComponent,
} from "../../src/lib/handlers/sentosa-listing.js";
import { renderHealthDigest } from "../lib/render-digest.js";

/** What the fallback's own requests recorded: every run here also has the sitemap's 502. */
function fallbackFailures() {
  const all = drainFetchFailures();
  expect(all.filter((f) => f.url === SITEMAP_URL)).toHaveLength(1);
  return all.filter((f) => f.url !== SITEMAP_URL);
}

/** The same without the line that a fallback run cannot tell which rows are abandoned. */
const fallbackWarnings = () => drainStructureWarnings().filter((w) => !w.skippedCheck);

function makeSentosaEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: "evt-sentosa-001",
    eventName: "Beach Festival",
    imageUrl: "https://cdn.sentosa.com/beach-fest.jpg",
    startDate: "2026-04-15T00:00:00",
    endDate: "2026-04-20T00:00:00",
    description: "<p>A fun beach festival with live music and food.</p>",
    locations: [{ name: "Siloso Beach" }],
    categories: [{ name: "Festival" }],
    detailPageUrl: "/en/things-to-do/events/beach-festival",
    ...overrides,
  };
}

function makeSentosaApiResponse(events: unknown[], resultCount?: number) {
  return {
    code: 200,
    success: true,
    data: {
      resultCount: resultCount ?? events.length,
      events,
    },
  };
}

const API_URL = "https://apim.sentosa.com.sg/event/v1/eventlisting";
// The run reads this month and the next: April and May 2026.
const NOW = "2026-04-10T04:00:00.000Z";
const CURRENT_MONTH = 4;
const NEXT_MONTH = 5;

type Answer = Record<string, unknown> | { reject: unknown };

/**
 * Answer the month API by the month in the request body (page 1 of this month
 * and of the next), and the events page the run falls back to. A request not
 * given an answer gets an empty month, or an empty page. `{ reject }` throws.
 */
function serve(current?: Answer, next?: Answer, page?: Answer) {
  mockFetch.mockImplementation(async (url: string, init?: { body?: string }) => {
    let answer: Answer | undefined;
    if (url === API_URL) {
      const { month, pageNumber } = JSON.parse(init?.body ?? "{}");
      if (pageNumber === 1)
        answer = month === CURRENT_MONTH ? current : month === NEXT_MONTH ? next : undefined;
      answer ??= { ok: true, json: () => Promise.resolve(makeSentosaApiResponse([])) };
    } else {
      answer = page ?? { ok: true, text: () => Promise.resolve("<html></html>") };
    }
    if ("reject" in answer) throw answer.reject;
    return answer;
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  db.reset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("scrapeSentosa", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("scrapes events from API for current and next month", async () => {
    const event1 = makeSentosaEvent();
    const event2 = makeSentosaEvent({
      id: "evt-sentosa-002",
      eventName: "Sand Sculpture Exhibition",
      description: "<p>Beautiful sand sculptures on display</p>",
      startDate: "2026-05-01T00:00:00",
      endDate: "2026-05-31T00:00:00",
      locations: [{ name: "Palawan Beach" }],
      detailPageUrl: "/en/things-to-do/events/sand-sculptures",
    });

    const response1 = makeSentosaApiResponse([event1]);
    const response2 = makeSentosaApiResponse([event2]);

    // scrapeSentosa calls fetchMonthEvents for current and next month (Promise.all)
    serve(
      {
        ok: true,
        json: () => Promise.resolve(response1),
      },
      {
        ok: true,
        json: () => Promise.resolve(response2),
      },
    );

    const result = await scrapeSentosa();

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(2);

    // Verify first event
    const evt1 = insertedEvents[0];
    expect(evt1.title).toBe("Beach Festival");
    expect(evt1.source).toBe("sentosa");
    expect(evt1.source_id).toBe("evt-sentosa-001");
    expect(evt1.image_url).toBe("https://cdn.sentosa.com/beach-fest.jpg");
    expect(evt1.source_url).toBe(
      "https://www.sentosa.com.sg/en/things-to-do/events/beach-festival",
    );
    expect(evt1.is_sold_out).toBe(false);
    // parseSentosaDate keeps the SGT calendar day, at midnight.
    expect(evt1.start_time).toBe("2026-04-14T16:00:00.000Z");
    expect(evt1.end_time).toBe("2026-04-19T16:00:00.000Z");
    expect(evt1.description).toBe("A fun beach festival with live music and food.");

    // Verify second event
    const evt2 = insertedEvents[1];
    expect(evt2.title).toBe("Sand Sculpture Exhibition");
    expect(evt2.source_id).toBe("evt-sentosa-002");
  });

  // #86 — upsertEvents computes the category, so venue and category have to reach it.
  it("hands the venue and category to upsert as the category hint", async () => {
    serve(
      {
        ok: true,
        json: () => Promise.resolve(makeSentosaApiResponse([makeSentosaEvent()])),
      },
      { ok: true, json: () => Promise.resolve(makeSentosaApiResponse([])) },
    );

    await scrapeSentosa();

    const [evt] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(evt._categoryHint).toBe("Siloso Beach Festival");
  });

  it("deduplicates events across months by id", async () => {
    const sameEvent = makeSentosaEvent({ id: "evt-dup" });

    const response = makeSentosaApiResponse([sameEvent]);

    // Both months return the same event
    serve(
      {
        ok: true,
        json: () => Promise.resolve(response),
      },
      {
        ok: true,
        json: () => Promise.resolve(response),
      },
    );

    const result = await scrapeSentosa();

    expect(result.found).toBe(1);
    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(1);
  });

  it("detects free events from description keywords", async () => {
    const freeEvent = makeSentosaEvent({
      id: "evt-free",
      eventName: "Free Beach Concert",
      description: "This event is free admission for all visitors.",
    });

    const response = makeSentosaApiResponse([freeEvent]);
    const emptyResponse = makeSentosaApiResponse([]);

    serve(
      {
        ok: true,
        json: () => Promise.resolve(response),
      },
      {
        ok: true,
        json: () => Promise.resolve(emptyResponse),
      },
    );

    await scrapeSentosa();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].is_free).toBe(true);
  });

  it("detects complimentary events as free", async () => {
    const compEvent = makeSentosaEvent({
      id: "evt-comp",
      eventName: "Complimentary Show",
      description: "Complimentary entry for island visitors.",
    });

    const response = makeSentosaApiResponse([compEvent]);
    const emptyResponse = makeSentosaApiResponse([]);

    serve(
      {
        ok: true,
        json: () => Promise.resolve(response),
      },
      {
        ok: true,
        json: () => Promise.resolve(emptyResponse),
      },
    );

    await scrapeSentosa();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].is_free).toBe(true);
  });

  // Audit 2026-06-21 — P2b: tighten Sentosa free-admission detection. The
  // previous `descLower.includes("free")` is too loose — it fires on
  // "free shipping", "feel free", "stress-free" etc. Three real events
  // ("Movies by the Beach", "Movies by the Beach: Family Fest", "Coastes:
  // Fun on the Beach") were under-detected because the API description
  // never repeated those exact loose tokens. Tighten to phrase regex.
  describe("free-admission detection (P2b audit 2026-06-21)", () => {
    async function runWithDescription(description: string) {
      const ev = makeSentosaEvent({ id: "evt-free-probe", description });
      serve(
        {
          ok: true,
          json: () => Promise.resolve(makeSentosaApiResponse([ev])),
        },
        {
          ok: true,
          json: () => Promise.resolve(makeSentosaApiResponse([])),
        },
      );
      await scrapeSentosa();
      const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
      return inserted[0];
    }

    it("detects 'Free entry, no pre-bookings required' (Movies by the Beach)", async () => {
      const evt = await runWithDescription(
        "<p>Free entry, no pre-bookings required. Join us at Palawan Kidz City Roof Garden.</p>",
      );
      expect(evt.is_free).toBe(true);
    });

    it("detects 'No ticket required'", async () => {
      const evt = await runWithDescription(
        "<p>Drop by anytime — no ticket required for this beachside session.</p>",
      );
      expect(evt.is_free).toBe(true);
    });

    it("detects 'Complimentary entry'", async () => {
      const evt = await runWithDescription(
        "<p>All activities are complimentary for Coastes customers.</p>",
      );
      expect(evt.is_free).toBe(true);
    });

    it("does NOT mistake 'Free shipping with $50 purchase' for a free event", async () => {
      const evt = await runWithDescription(
        "<p>Ticket: $50. Free shipping with $50 purchase on souvenir bundles.</p>",
      );
      expect(evt.is_free).toBe(false);
    });

    it("does NOT mistake 'Feel free to bring snacks' for a free event", async () => {
      const evt = await runWithDescription(
        "<p>Tickets from $25. Feel free to bring snacks and drinks for the show.</p>",
      );
      expect(evt.is_free).toBe(false);
    });

    it("preserves is_free=false when description has no free-language", async () => {
      const evt = await runWithDescription(
        "<p>Ticketed performance from $30 — book early to secure your seat.</p>",
      );
      expect(evt.is_free).toBe(false);
    });

    // Per CLAUDE.md MODIFY discipline: prior loose check matched any token
    // containing "free" (e.g. "stress-free", "carefree"). New phrase-anchored
    // regex MUST reject these — assertion is deliberate to document the
    // behaviour change for future readers.
    it("does NOT match standalone or compound 'free' tokens (deliberate tightening)", async () => {
      const evt = await runWithDescription(
        "<p>Enjoy a stress-free, carefree day at the beach. Tickets from $40.</p>",
      );
      expect(evt.is_free).toBe(false);
    });
  });

  it("falls back to JSS scraping when API returns no events", async () => {
    const emptyApiResponse = makeSentosaApiResponse([]);

    // Both month API calls return empty
    serve(
      {
        ok: true,
        json: () => Promise.resolve(emptyApiResponse),
      },
      {
        ok: true,
        json: () => Promise.resolve(emptyApiResponse),
      },
      {
        ok: true,
        text: () =>
          Promise.resolve(
            `<html><body>
              <script id="__JSS_STATE__">${JSON.stringify({
                sitecore: {
                  route: {
                    placeholders: {
                      "jss-main": [
                        {
                          componentName: "EventListing",
                          fields: {
                            eventsResults: {
                              events: [
                                {
                                  id: "jss-evt-001",
                                  fields: {
                                    eventName: { value: "JSS Beach Party" },
                                    description: { value: "<p>Party on the beach</p>" },
                                    startDate: { value: "2026-04-25T00:00:00" },
                                    endDate: { value: "2026-04-25T23:59:00" },
                                    image: { src: "/images/party.jpg" },
                                    ctaLink: { href: "/events/beach-party" },
                                  },
                                },
                              ],
                            },
                          },
                        },
                      ],
                    },
                  },
                },
              })}</script>
            </body></html>`,
          ),
      },
    );

    const result = await scrapeSentosa();

    expect(result.found).toBe(1);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].title).toBe("JSS Beach Party");
    expect(insertedEvents[0].source).toBe("sentosa");
    expect(insertedEvents[0].source_id).toBe("jss-evt-001");
  });

  it("falls back to JSS — handles flat event shape (real-world 2026 layout)", async () => {
    // The audit on 2026-04-29 found Sentosa's JSS now ships events with a
    // flattened payload (no `fields` wrapper) — `eventName`, `startDate`,
    // `imageUrl`, `detailPageUrl` etc. live directly on the item. The
    // scraper must read both shapes for backwards compat.
    const emptyApiResponse = makeSentosaApiResponse([]);
    serve(
      { ok: true, json: () => Promise.resolve(emptyApiResponse) },
      { ok: true, json: () => Promise.resolve(emptyApiResponse) },
      {
        ok: true,
        text: () =>
          Promise.resolve(
            `<html><body>
              <script id="__JSS_STATE__">${JSON.stringify({
                sitecore: {
                  route: {
                    placeholders: {
                      "jss-main": [
                        {
                          componentName: "EventListing",
                          fields: {
                            eventsResults: {
                              events: [
                                {
                                  id: "flat-evt-001",
                                  eventName: "Flat Beach Party",
                                  description: "<p>Party on the beach</p>",
                                  startDate: "2026-04-25T00:00:00",
                                  endDate: "2026-04-25T23:59:00",
                                  imageUrl: "/images/flat-party.jpg",
                                  detailPageUrl: "/events/flat-beach-party",
                                  locations: [{ name: "Palawan Beach" }],
                                  categories: [{ name: "Music" }],
                                },
                              ],
                            },
                          },
                        },
                      ],
                    },
                  },
                },
              })}</script>
            </body></html>`,
          ),
      },
    );

    const result = await scrapeSentosa();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].title).toBe("Flat Beach Party");
    expect(inserted[0].source_id).toBe("flat-evt-001");
    expect(inserted[0].source_url).toContain("/events/flat-beach-party");
    // #86 — the JSS path hands upsert the same hint as the API path.
    expect(inserted[0]._categoryHint).toBe("Palawan Beach Music");
  });

  it("falls back to JSS — handles real-2026-05 payload where detail/locations/categories ship as string arrays", async () => {
    // Live JSS payload on 2026-05-20 ships `detailPageUrl`, `locations`,
    // `categories` as `string[]` rather than `string` / `{ name: string }[]`.
    // The previous parser called `detailPath.startsWith(...)` on an array and
    // crashed the whole fallback. Regression for that exact failure mode.
    const emptyApiResponse = makeSentosaApiResponse([]);
    serve(
      { ok: true, json: () => Promise.resolve(emptyApiResponse) },
      { ok: true, json: () => Promise.resolve(emptyApiResponse) },
      {
        ok: true,
        text: () =>
          Promise.resolve(
            `<html><body>
              <script type="application/json" id="__JSS_STATE__">${JSON.stringify({
                sitecore: {
                  route: {
                    placeholders: {
                      "jss-main": [
                        {
                          componentName: "EventListing",
                          fields: {
                            eventsResults: {
                              events: [
                                {
                                  id: "real-2026-arr-001",
                                  eventName: "Car Meet at Sentosa Cove",
                                  description: "Around 50 cars will be coming.",
                                  startDate: "2026-05-22T07:00:00Z",
                                  endDate: "2026-05-22T12:00:00Z",
                                  imageUrl: "/-/media/sentosa/hero-asset/car-meet-cove.jpg",
                                  detailPageUrl: [
                                    "https://www.sentosa.com.sg/en/things-to-do/events/car-meet-cove/",
                                  ],
                                  locations: ["Sentosa Cove"],
                                  categories: ["LIFESTYLE"],
                                },
                              ],
                            },
                          },
                        },
                      ],
                    },
                  },
                },
              })}</script>
            </body></html>`,
          ),
      },
    );

    const result = await scrapeSentosa();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].title).toBe("Car Meet at Sentosa Cove");
    expect(inserted[0].source_id).toBe("real-2026-arr-001");
    expect(inserted[0].source_url).toBe(
      "https://www.sentosa.com.sg/en/things-to-do/events/car-meet-cove/",
    );
  });

  it("returns zeros when JSS __JSS_STATE__ contains invalid JSON", async () => {
    const emptyApiResponse = makeSentosaApiResponse([]);

    serve(
      {
        ok: true,
        json: () => Promise.resolve(emptyApiResponse),
      },
      {
        ok: true,
        json: () => Promise.resolve(emptyApiResponse),
      },
      {
        ok: true,
        text: () =>
          Promise.resolve(
            `<html><body><script id="__JSS_STATE__">NOT VALID JSON AT ALL</script></body></html>`,
          ),
      },
    );

    const result = await scrapeSentosa();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("returns zeros when JSS has __JSS_STATE__ but no EventListing component", async () => {
    const emptyApiResponse = makeSentosaApiResponse([]);

    serve(
      {
        ok: true,
        json: () => Promise.resolve(emptyApiResponse),
      },
      {
        ok: true,
        json: () => Promise.resolve(emptyApiResponse),
      },
      {
        ok: true,
        text: () =>
          Promise.resolve(
            `<html><body><script id="__JSS_STATE__">${JSON.stringify({
              sitecore: {
                route: {
                  placeholders: {
                    "jss-main": [{ componentName: "Header" }, { componentName: "Footer" }],
                  },
                },
              },
            })}</script></body></html>`,
          ),
      },
    );

    const result = await scrapeSentosa();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("returns zeros when JSS fallback page returns HTTP error", async () => {
    const emptyApiResponse = makeSentosaApiResponse([]);

    serve(
      {
        ok: true,
        json: () => Promise.resolve(emptyApiResponse),
      },
      {
        ok: true,
        json: () => Promise.resolve(emptyApiResponse),
      },
      {
        ok: false,
        status: 503,
      },
    );

    resetFetchFailures();
    const result = await scrapeSentosa();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
    // The rejected fallback page reaches the digest.
    const [f, ...rest] = fallbackFailures();
    expect(rest).toEqual([]);
    expect(f).toMatchObject({
      source: "sentosa",
      status: 503,
      url: "https://www.sentosa.com.sg/en/things-to-do/events/",
    });
  });

  it("returns zeros when both API and JSS fallback return nothing", async () => {
    const emptyApiResponse = makeSentosaApiResponse([]);

    serve(
      {
        ok: true,
        json: () => Promise.resolve(emptyApiResponse),
      },
      {
        ok: true,
        json: () => Promise.resolve(emptyApiResponse),
      },
      {
        ok: true,
        text: () => Promise.resolve("<html><body>No events</body></html>"),
      },
    );

    const result = await scrapeSentosa();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("POSTs to the correct API URL with subscription key", async () => {
    const emptyApiResponse = makeSentosaApiResponse([]);

    serve(
      {
        ok: true,
        json: () => Promise.resolve(emptyApiResponse),
      },
      {
        ok: true,
        json: () => Promise.resolve(emptyApiResponse),
      },
      {
        ok: true,
        text: () => Promise.resolve("<html></html>"),
      },
    );

    await scrapeSentosa();

    // One POST per month, page 1 each, with the subscription key.
    const posts = mockFetch.mock.calls.filter(([url]) => url === API_URL);
    expect(posts).toHaveLength(2);
    for (const [, opts] of posts) {
      expect(opts.method).toBe("POST");
      expect(opts.headers["Content-Type"]).toBe("application/json");
      expect(opts.headers["Ocp-Apim-Subscription-Key"]).toBe("26789059376f45f887c4ecea04fab146");
    }
    const bodies = posts.map(([, opts]) => JSON.parse(opts.body));
    const body = (month: number) => ({
      pageNumber: 1,
      pageSize: 9,
      language: "en",
      month,
      featuredEventID: "",
    });
    expect(bodies).toEqual(expect.arrayContaining([body(CURRENT_MONTH), body(NEXT_MONTH)]));
  });

  it("resolves relative detailPageUrl to full URL", async () => {
    const event = makeSentosaEvent({
      detailPageUrl: "/en/things-to-do/events/test-event",
    });
    const response = makeSentosaApiResponse([event]);
    const emptyResponse = makeSentosaApiResponse([]);

    serve(
      {
        ok: true,
        json: () => Promise.resolve(response),
      },
      {
        ok: true,
        json: () => Promise.resolve(emptyResponse),
      },
    );

    await scrapeSentosa();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].source_url).toBe(
      "https://www.sentosa.com.sg/en/things-to-do/events/test-event",
    );
  });

  it("handles API event without detailPageUrl — sets source_url to null", async () => {
    const event = makeSentosaEvent({
      detailPageUrl: "",
    });
    const response = makeSentosaApiResponse([event]);
    const emptyResponse = makeSentosaApiResponse([]);

    serve(
      {
        ok: true,
        json: () => Promise.resolve(response),
      },
      {
        ok: true,
        json: () => Promise.resolve(emptyResponse),
      },
    );

    await scrapeSentosa();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].source_url).toBeNull();
    expect(insertedEvents[0].ticket_url).toBeNull();
  });

  it("handles JSS event with minimal fields (no description, endDate, or detailPath)", async () => {
    const emptyApiResponse = makeSentosaApiResponse([]);

    serve(
      {
        ok: true,
        json: () => Promise.resolve(emptyApiResponse),
      },
      {
        ok: true,
        json: () => Promise.resolve(emptyApiResponse),
      },
      {
        ok: true,
        text: () =>
          Promise.resolve(
            `<html><body>
              <script id="__JSS_STATE__">${JSON.stringify({
                sitecore: {
                  route: {
                    placeholders: {
                      "jss-main": [
                        {
                          componentName: "EventListing",
                          fields: {
                            eventsResults: {
                              events: [
                                {
                                  id: "jss-minimal-001",
                                  fields: {
                                    eventName: { value: "Minimal JSS Event" },
                                    startDate: { value: "2026-04-25T00:00:00" },
                                    // No description
                                    // No endDate
                                    // No image
                                    // No ctaLink or detailPageUrl
                                  },
                                },
                              ],
                            },
                          },
                        },
                      ],
                    },
                  },
                },
              })}</script>
            </body></html>`,
          ),
      },
    );

    const result = await scrapeSentosa();

    expect(result.found).toBe(1);
    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const evt = insertedEvents[0];
    expect(evt.title).toBe("Minimal JSS Event");
    expect(evt.description).toBeNull();
    expect(evt.start_time).toBe("2026-04-24T16:00:00.000Z");
    expect(evt.end_time).toBeNull();
    expect(evt.image_url).toBeNull();
    expect(evt.source_url).toBeNull();
    expect(evt.source_id).toBe("jss-minimal-001");
  });

  it("handles API response with success=false", async () => {
    const badResponse = { code: 400, success: false, data: null };
    const emptyApiResponse = makeSentosaApiResponse([]);

    serve(
      {
        ok: true,
        json: () => Promise.resolve(badResponse),
      },
      {
        ok: true,
        json: () => Promise.resolve(emptyApiResponse),
      },
      {
        ok: true,
        text: () => Promise.resolve("<html></html>"),
      },
    );

    const result = await scrapeSentosa();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
  });

  // Audit 2026-06-21 — P2b: sentosa stale-row sweep. The API only returns
  // current + next month, so rows whose run ended before the queried window
  // never reappear. Without a cleanup pass, expired rows stay `active`
  // forever (e.g. "Movies by the Beach" 2025-11-01..2025-11-30 still flagged
  // active in DB on 2026-06-21). The sweep deactivates rows whose
  // source_id was NOT in the current scrape AND whose end_time is past.
  // Sweep fixtures: what the events table holds before the run.
  const PAST = "2026-03-01T00:00:00.000Z";
  const FUTURE = "2026-06-01T00:00:00.000Z";
  const stored = (id: string, source_id: string, end_time: string, extra = {}) => ({
    id,
    source: "sentosa",
    source_id,
    status: "active",
    end_time,
    ...extra,
  });
  const statuses = () => Object.fromEntries(db.rows("events").map((r) => [r.id, r.status]));

  it("sweeps stale rows after a healthy API scrape (P2b audit)", async () => {
    // 3+ events returned → healthy-floor guard passes → sweep runs.
    db.reset({
      events: [
        stored("ended-unlisted", "sentosa-old", PAST),
        stored("ended-listed", "sentosa-fresh-1", PAST),
        stored("running-unlisted", "sentosa-running", FUTURE),
        stored("other-source", "sentosa-old", PAST, { source: "luma" }),
        stored("ended-cancelled", "sentosa-gone", PAST, { status: "cancelled" }),
      ],
    });
    const evt1 = makeSentosaEvent({ id: "sentosa-fresh-1" });
    const evt2 = makeSentosaEvent({ id: "sentosa-fresh-2" });
    const evt3 = makeSentosaEvent({ id: "sentosa-fresh-3" });
    serve({
      ok: true,
      json: () => Promise.resolve(makeSentosaApiResponse([evt1, evt2, evt3])),
    });

    await scrapeSentosa();

    // Only an active sentosa row that this listing no longer names AND whose
    // run ended before now is retired.
    expect(statuses()).toEqual({
      "ended-unlisted": "inactive",
      "ended-listed": "active",
      "running-unlisted": "active",
      "other-source": "active",
      "ended-cancelled": "cancelled",
    });
  });

  // #182: an end is stored as midnight of the last day, and the event is on that day.
  // The first month of the listing can fail while the next one has enough events.
  it("keeps a row that the listing does not name through its last day", async () => {
    vi.setSystemTime(new Date("2026-04-30T03:00:00+08:00"));
    db.reset({
      events: [
        stored("last-day-today", "sentosa-a", "2026-04-29T16:00:00+00:00"),
        stored("last-day-yesterday", "sentosa-b", "2026-04-28T16:00:00+00:00"),
      ],
    });
    const listed = ["1", "2", "3"].map((n) => makeSentosaEvent({ id: `sentosa-fresh-${n}` }));
    serve({ ok: true, json: () => Promise.resolve(makeSentosaApiResponse(listed)) });

    await scrapeSentosa();

    expect(statuses()).toEqual({ "last-day-today": "active", "last-day-yesterday": "inactive" });
  });

  it("skips sweep when API returns fewer rows than the healthy-floor", async () => {
    // 2 events < MIN_HEALTHY (3) — sweep MUST NOT fire so an API outage
    // can't accidentally deactivate the whole source.
    db.reset({ events: [stored("ended-unlisted", "sentosa-old", PAST)] });
    const evt1 = makeSentosaEvent({ id: "sentosa-low-1" });
    const evt2 = makeSentosaEvent({ id: "sentosa-low-2" });
    serve({
      ok: true,
      json: () => Promise.resolve(makeSentosaApiResponse([evt1, evt2])),
    });

    await scrapeSentosa();

    expect(statuses()).toEqual({ "ended-unlisted": "active" });
  });

  it("does not sweep when API returns 0 events (JSS fallback path)", async () => {
    // API returns 0 → JSS fallback path. No sweep — even if JSS recovers
    // some rows, the API outage means the seen-set is unreliable.
    db.reset({ events: [stored("ended-unlisted", "sentosa-old", PAST)] });
    serve();

    await scrapeSentosa();

    expect(statuses()).toEqual({ "ended-unlisted": "active" });
  });
});

/** #598: `Date` reads "2027-02-30" as 2 March, and the event was written on it. */
describe("scrapeSentosa, an event on a day that is not on the calendar", () => {
  const badStart = { startDate: "2027-02-30T00:00:00", endDate: "2027-03-05T00:00:00" };
  const badEnd = { startDate: "2027-04-01T00:00:00", endDate: "2027-04-31T00:00:00" };
  const events = [
    makeSentosaEvent({ id: "bad-start", eventName: "Beach Festival", ...badStart }),
    makeSentosaEvent({ id: "bad-end", eventName: "Night Run", ...badEnd }),
    makeSentosaEvent({ id: "good", eventName: "Kite Day" }),
  ];
  const expected = {
    rows: [
      ["Night Run", "2027-03-31T16:00:00.000Z", "2027-04-29T16:00:00.000Z"],
      ["Kite Day", "2026-04-14T16:00:00.000Z", "2026-04-19T16:00:00.000Z"],
    ],
    named: [
      '"30 Feb 2027" is not on the calendar, so "Beach Festival" was not written',
      '"31 Apr 2027" is not on the calendar, so the event ends on 2027-04-30',
    ],
  };
  const outcome = () => {
    const [rows] = vi.mocked(upsertEvents).mock.calls[0];
    const named = fallbackWarnings().filter((w) => w.selector === "a day on the calendar");
    expect(named.every((w) => w.source === "sentosa" && w.kind === "unwritten")).toBe(true);
    return {
      rows: rows.map((r) => [r.title, r.start_time, r.end_time]),
      named: named.map((w) => w.detail),
    };
  };
  beforeEach(() => {
    vi.clearAllMocks();
    resetStructureWarnings();
  });

  it("is left out and named, and its stored row stays", async () => {
    db.reset({
      events: [
        {
          id: "stored",
          source: "sentosa",
          source_id: "bad-start",
          status: "active",
          end_time: "2026-04-01T00:00:00Z",
        },
      ],
    });
    serve({ ok: true, json: () => Promise.resolve(makeSentosaApiResponse(events)) });

    await scrapeSentosa();

    expect(outcome()).toEqual(expected);
    expect(db.rows("events")[0].status).toBe("active");
  });

  it("is left out and named when the fallback page lists it", async () => {
    const listing = {
      componentName: "EventListing",
      fields: { eventsResults: { events, resultCount: events.length } },
    };
    const state = { sitecore: { route: { placeholders: { "jss-main": [listing] } } } };
    const page = `<script type="application/json" id="__JSS_STATE__">${JSON.stringify(state)}</script>`;
    serve(undefined, undefined, { ok: true, text: () => Promise.resolve(page) });

    await scrapeSentosa();

    expect(outcome()).toEqual(expected);
  });
});

describe("stripHtml", () => {
  it("removes HTML tags", () => {
    expect(stripHtml("<p>Hello <b>World</b></p>")).toBe("Hello World");
  });

  it("decodes &amp; entity", () => {
    expect(stripHtml("Arts &amp; Culture")).toBe("Arts & Culture");
  });

  it("decodes &lt; and &gt; entities", () => {
    expect(stripHtml("1 &lt; 2 &gt; 0")).toBe("1 < 2 > 0");
  });

  it("decodes &nbsp; entity", () => {
    expect(stripHtml("Hello&nbsp;World")).toBe("Hello World");
  });

  it("decodes &quot; entity", () => {
    expect(stripHtml("&quot;quoted&quot;")).toBe('"quoted"');
  });

  it("decodes &#39; entity", () => {
    expect(stripHtml("it&#39;s")).toBe("it's");
  });

  it("collapses multiple whitespace into single space", () => {
    expect(stripHtml("<p>Hello</p>   <p>World</p>")).toBe("Hello World");
  });

  it("trims leading and trailing whitespace", () => {
    expect(stripHtml("  <p>Hello</p>  ")).toBe("Hello");
  });

  it("returns empty string for empty input", () => {
    expect(stripHtml("")).toBe("");
  });

  it("handles plain text without HTML", () => {
    expect(stripHtml("No tags here")).toBe("No tags here");
  });

  it("handles complex nested HTML", () => {
    expect(
      stripHtml(
        "<div><p>A <strong>fun</strong> beach <em>festival</em> with <a href='#'>live music</a></p></div>",
      ),
    ).toBe("A fun beach festival with live music");
  });
});

describe("findEventListingComponent", () => {
  it("finds EventListing at top level", () => {
    const components: JssComponent[] = [
      { componentName: "Header" },
      { componentName: "EventListing", fields: { eventsResults: { events: [] } } },
      { componentName: "Footer" },
    ];
    const result = findEventListingComponent(components);
    expect(result).not.toBeNull();
    expect(result!.componentName).toBe("EventListing");
  });

  it("finds EventListing nested in placeholders", () => {
    const components: JssComponent[] = [
      {
        componentName: "Layout",
        placeholders: {
          main: [
            {
              componentName: "Container",
              placeholders: {
                content: [
                  { componentName: "EventListing", fields: { eventsResults: { events: [] } } },
                ],
              },
            },
          ],
        },
      },
    ];
    const result = findEventListingComponent(components);
    expect(result).not.toBeNull();
    expect(result!.componentName).toBe("EventListing");
  });

  it("returns null when EventListing is not present", () => {
    const components: JssComponent[] = [{ componentName: "Header" }, { componentName: "Footer" }];
    expect(findEventListingComponent(components)).toBeNull();
  });

  it("returns null for empty components array", () => {
    expect(findEventListingComponent([])).toBeNull();
  });

  it("returns first EventListing when multiple exist", () => {
    const components: JssComponent[] = [
      { componentName: "EventListing", fields: { eventsResults: { events: [] } } },
      {
        componentName: "EventListing",
        fields: { eventsResults: { events: [{ id: "second" }] as any } },
      },
    ];
    const result = findEventListingComponent(components);
    expect(result).not.toBeNull();
    // It should be the first one (empty events)
    expect(result!.fields!.eventsResults!.events).toHaveLength(0);
  });

  it("handles components without placeholders property", () => {
    const components: JssComponent[] = [{ componentName: "Simple" }];
    expect(findEventListingComponent(components)).toBeNull();
  });

  it("continues past placeholder block when nested search finds nothing", () => {
    const components: JssComponent[] = [
      {
        componentName: "Wrapper",
        placeholders: {
          main: [{ componentName: "NotEventListing" }],
        },
      },
      { componentName: "EventListing", fields: { eventsResults: { events: [] } } },
    ];
    const result = findEventListingComponent(components);
    expect(result).not.toBeNull();
    expect(result!.componentName).toBe("EventListing");
  });
});

/**
 * #71: a rejected month request or JSS fallback page returned `[]` after only
 * a console line, so the digest's "Fetch failures" block stayed empty and an
 * outage read like a quiet day — the `catch { return null }` shape CLAUDE.md
 * rule 2 forbids. One failed month beside a good one was invisible entirely.
 */
describe("scrapeSentosa — listing fetch failures must reach the digest", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    vi.mocked(upsertEvents).mockClear();
    resetFetchFailures();
  });

  it("records non-OK responses from both months and the JSS fallback page", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500 });

    const result = await scrapeSentosa();
    expect(result.found).toBe(0);

    const [f, ...rest] = fallbackFailures();
    expect(rest).toHaveLength(0);
    expect(f).toMatchObject({ source: "sentosa", status: 500, count: 3 });
    expect(f.urls).toEqual([
      "https://apim.sentosa.com.sg/event/v1/eventlisting",
      "https://www.sentosa.com.sg/en/things-to-do/events/",
    ]);
  });

  it("records thrown errors (timeout / DNS) from the months and the JSS fallback page", async () => {
    mockFetch.mockRejectedValue(new Error("socket hang up"));

    const result = await scrapeSentosa();
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();

    const [f, ...rest] = fallbackFailures();
    expect(rest).toHaveLength(0);
    expect(f).toMatchObject({
      source: "sentosa",
      error: expect.stringContaining("socket hang up"),
    });
    expect(f.status).toBeUndefined();
    expect(f.count).toBe(3);
  });

  it("records one month's failure even though the other month succeeded", async () => {
    serve(
      { ok: false, status: 503 },
      {
        ok: true,
        json: () => Promise.resolve(makeSentosaApiResponse([makeSentosaEvent()])),
      },
    );

    const result = await scrapeSentosa();
    expect(result.found).toBe(1);

    const [f, ...rest] = fallbackFailures();
    expect(rest).toHaveLength(0);
    expect(f).toMatchObject({ source: "sentosa", status: 503, count: 1 });
  });
});

/**
 * #71 review: the month API answering 200 with a body that is not JSON (a WAF or
 * challenge page, a maintenance page, a moved endpoint) is a parse break, not
 * an access failure. Filing it under "Fetch failures" told the operator the
 * site refused us, and the two need opposite fixes (CLAUDE.md rule 2).
 */
describe("scrapeSentosa — a 200 with a non-JSON body is a structure break, not a fetch failure", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    resetFetchFailures();
    resetStructureWarnings();
  });

  it("records a structure warning and no fetch failure", async () => {
    // A real Response, so the SyntaxError comes from the platform's Body.json().
    mockFetch.mockImplementation(
      async () =>
        new Response("<!DOCTYPE html><html><body>Access Denied - Request blocked</body></html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        }),
    );

    const result = await scrapeSentosa();
    expect(result.found).toBe(0);

    expect(fallbackFailures()).toEqual([]);
    const warnings = fallbackWarnings().filter((w) => w.source === "sentosa");
    expect(warnings.map((w) => w.detail)).toEqual([
      "month API answered 200 with a body that is not JSON",
      "the fallback page answered 200 without its __JSS_STATE__ script",
    ]);
    expect(warnings[0].sample).toContain("<!DOCTYPE");
  });
});

/**
 * #97: a listing longer than its first page. The month API answers 9 events a
 * page plus `resultCount`, the number it holds; the site's own "Load more"
 * asks for pageNumber 2, 3, and so on. The JSS fallback page embeds only that
 * first page and the same count. On 2026-12-20 the live page listed 53 events
 * and the run read 9, with no line in the digest.
 */
describe("scrapeSentosa — a listing longer than its first page (#97)", () => {
  const API_URL = "https://apim.sentosa.com.sg/event/v1/eventlisting";
  const EVENTS_PAGE = "https://www.sentosa.com.sg/en/things-to-do/events/";
  type ListingBody = { month: number; pageNumber: number; pageSize: number };

  const listingBodies = (): ListingBody[] =>
    mockFetch.mock.calls
      .filter(([url]) => url === API_URL)
      .map(([, init]) => JSON.parse((init as { body: string }).body) as ListingBody);

  const eventsNamed = (prefix: string, n: number) =>
    Array.from({ length: n }, (_, i) =>
      makeSentosaEvent({ id: `${prefix}-${i}`, eventName: `Event ${prefix}-${i}` }),
    );

  /** Serves each month's pages by pageNumber; a month not named lists nothing. */
  function serveMonths(months: Record<number, { resultCount: number; pages: unknown[][] }>) {
    mockFetch.mockImplementation(async (url: string, init?: { body?: string }) => {
      if (url !== API_URL) return { ok: true, status: 200, text: async () => "<html></html>" };
      const { month, pageNumber } = JSON.parse(init?.body ?? "{}") as ListingBody;
      const listing = months[month] ?? { resultCount: 0, pages: [] };
      return {
        ok: true,
        status: 200,
        json: async () =>
          makeSentosaApiResponse(listing.pages[pageNumber - 1] ?? [], listing.resultCount),
      };
    });
  }

  /** The API refuses (as it has live since 2026-09) and the page embeds `events`. */
  function serveJssPage(events: unknown[], resultCount: number) {
    mockFetch.mockImplementation(async (url: string) => {
      if (url === API_URL) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ code: 500, success: false, data: null }),
        };
      }
      const jss = {
        sitecore: {
          route: {
            placeholders: {
              "jss-main": [
                {
                  componentName: "EventListing",
                  fields: { eventsResults: { events, resultCount } },
                },
              ],
            },
          },
        },
      };
      return {
        ok: true,
        status: 200,
        text: async () =>
          `<html><body><script id="__JSS_STATE__">${JSON.stringify(jss)}</script></body></html>`,
      };
    });
  }

  beforeEach(() => {
    mockFetch.mockReset();
    resetFetchFailures();
    resetStructureWarnings();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T02:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("reads the next pages of a month until it holds resultCount events", async () => {
    serveMonths({
      12: { resultCount: 14, pages: [eventsNamed("dec", 9), eventsNamed("dec2", 5)] },
    });

    const result = await scrapeSentosa();

    expect(result.found).toBe(14);
    const december = listingBodies().filter((b) => b.month === 12);
    expect(december.map((b) => b.pageNumber)).toEqual([1, 2]);
    expect(fallbackWarnings()).toEqual([]);
  });

  it("asks once per month when the first page holds the whole month", async () => {
    serveMonths({
      12: { resultCount: 9, pages: [eventsNamed("dec", 9)] },
      1: { resultCount: 3, pages: [eventsNamed("jan", 3)] },
    });

    const result = await scrapeSentosa();

    expect(result.found).toBe(12);
    const asked = listingBodies().map((b) => `${b.month}:${b.pageNumber}:${b.pageSize}`);
    expect(asked.sort()).toEqual(["12:1:9", "1:1:9"]);
    expect(fallbackWarnings()).toEqual([]);
  });

  it("reports a budget truncation when a month holds more pages than the run reads", async () => {
    const pages = Array.from({ length: 200 }, (_, p) => eventsNamed(`dec-p${p}`, 9));
    serveMonths({ 12: { resultCount: 1800, pages } });

    const result = await scrapeSentosa();

    const read = listingBodies().filter((b) => b.month === 12).length;
    expect(read).toBeLessThan(200);
    expect(result.found).toBe(read * 9);
    const [warning, ...rest] = fallbackWarnings();
    expect(rest).toEqual([]);
    expect(warning).toMatchObject({ source: "sentosa", truncation: "budget", url: API_URL });
    expect(warning.detail).toContain("1800");
  });

  it("reports a budget truncation when the fallback page embeds fewer events than it lists", async () => {
    serveJssPage(eventsNamed("jss", 9), 53);

    const result = await scrapeSentosa();

    expect(result.found).toBe(9);
    const [warning, ...rest] = fallbackWarnings();
    expect(rest).toEqual([]);
    expect(warning).toMatchObject({ source: "sentosa", truncation: "budget", url: EVENTS_PAGE });
    expect(warning.detail).toContain("9 of 53");
  });

  it("reports nothing when the fallback page embeds every event it lists", async () => {
    serveJssPage(eventsNamed("jss", 2), 2);

    const result = await scrapeSentosa();

    expect(result.found).toBe(2);
    expect(fallbackWarnings()).toEqual([]);
  });

  it("names the API refusal, not a fetch cap, as the fallback gap's cause", async () => {
    serveJssPage(eventsNamed("jss", 9), 53);

    await scrapeSentosa();

    const [warning] = fallbackWarnings();
    expect(warning.detail).toMatch(/not a fetch cap/);
    expect(warning.detail).toMatch(/refuses requests without the site's request signature/);
  });

  it("reads a resultCount the fallback page ships as a numeric string", async () => {
    serveJssPage(eventsNamed("jss", 9), "53" as unknown as number);

    await scrapeSentosa();

    const [warning, ...rest] = fallbackWarnings();
    expect(rest).toEqual([]);
    expect(warning).toMatchObject({ truncation: "budget" });
    expect(warning.detail).toContain("9 of 53");
  });

  it("reports a fallback page whose resultCount is missing instead of assuming it is whole", async () => {
    serveJssPage(eventsNamed("jss", 9), undefined as unknown as number);

    const result = await scrapeSentosa();

    expect(result.found).toBe(9);
    const [warning, ...rest] = fallbackWarnings();
    expect(rest).toEqual([]);
    expect(warning).toMatchObject({ source: "sentosa", url: EVENTS_PAGE });
    expect(warning.truncation).toBeUndefined();
    expect(warning.detail).toMatch(/resultCount/);
  });
});

/**
 * #188 review: every way the month API can stop a month short must reach the
 * digest. The API answers HTTP 200 with `{code: 500, success: false}` to every
 * unsigned request (live since 2026-09); that answer only reached a console
 * line, so an 84-day outage read as a healthy 9-event fallback. A later page
 * that refuses, breaks shape or comes back short dropped the rest of the
 * month without a word, and a missing `resultCount` made the month look whole.
 */
describe("scrapeSentosa — a month the API stops short (#188 review)", () => {
  const API_URL = "https://apim.sentosa.com.sg/event/v1/eventlisting";
  type ListingBody = { month: number; pageNumber: number };
  const REFUSED = { code: 500, success: false, data: null };

  const eventsNamed = (prefix: string, n: number) =>
    Array.from({ length: n }, (_, i) =>
      makeSentosaEvent({ id: `${prefix}-${i}`, eventName: `Event ${prefix}-${i}` }),
    );
  const page = (events: unknown[], resultCount: unknown) => ({
    code: 200,
    success: true,
    data: { resultCount, events },
  });

  /** Answers the month API with `answer(month, pageNumber)`; the JSS page is empty. */
  function serveApi(answer: (month: number, pageNumber: number) => unknown) {
    mockFetch.mockImplementation(async (url: string, init?: { body?: string }) => {
      if (url !== API_URL) return { ok: true, status: 200, text: async () => "<html></html>" };
      const { month, pageNumber } = JSON.parse(init?.body ?? "{}") as ListingBody;
      return { ok: true, status: 200, json: async () => answer(month, pageNumber) };
    });
  }

  const listingPages = (month: number) =>
    mockFetch.mock.calls
      .filter(([url]) => url === API_URL)
      .map(([, init]) => JSON.parse((init as { body: string }).body) as ListingBody)
      .filter((b) => b.month === month)
      .map((b) => b.pageNumber);

  beforeEach(() => {
    mockFetch.mockReset();
    resetFetchFailures();
    resetStructureWarnings();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T02:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("records a first page answering success:false as a fetch failure", async () => {
    serveApi(() => REFUSED);

    await scrapeSentosa();

    const [f, ...rest] = fallbackFailures();
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ source: "sentosa", url: API_URL, count: 2 });
    expect(f.status).toBeUndefined();
    expect(f.error).toMatch(/success:false/);
    expect(f.error).toContain("code 500");
  });

  it("records a later page answering success:false and the events it left unread", async () => {
    serveApi((month, n) => {
      if (month !== 12) return page([], 0);
      return n === 1 ? page(eventsNamed("dec", 9), 20) : REFUSED;
    });

    const result = await scrapeSentosa();

    expect(result.found).toBe(9);
    expect(listingPages(12)).toEqual([1, 2]);
    const [f, ...rest] = fallbackFailures();
    expect(rest).toEqual([]);
    expect(f.error).toMatch(/success:false/);
    const [warning, ...more] = fallbackWarnings();
    expect(more).toEqual([]);
    expect(warning).toMatchObject({ source: "sentosa", url: API_URL });
    expect(warning.truncation).toBeUndefined();
    expect(warning.detail).toContain("20");
    expect(warning.detail).toContain("11 not read");
  });

  it("reports a later page with no events list as a broken shape", async () => {
    serveApi((month, n) => {
      if (month !== 12) return page([], 0);
      return n === 1 ? page(eventsNamed("dec", 9), 14) : { code: 200, success: true, data: {} };
    });

    const result = await scrapeSentosa();

    expect(result.found).toBe(9);
    expect(fallbackFailures()).toEqual([]);
    const details = fallbackWarnings().map((w) => w.detail);
    expect(details).toHaveLength(2);
    expect(details.some((d) => /no events list/.test(d))).toBe(true);
    expect(details.some((d) => d.includes("5 not read"))).toBe(true);
  });

  it("reports a month whose pages hold fewer events than resultCount", async () => {
    serveApi((month, n) => {
      if (month !== 12) return page([], 0);
      return n === 1 ? page(eventsNamed("dec", 9), 14) : page(eventsNamed("dec2", 3), 14);
    });

    const result = await scrapeSentosa();

    expect(result.found).toBe(12);
    expect(fallbackFailures()).toEqual([]);
    const [warning, ...rest] = fallbackWarnings();
    expect(rest).toEqual([]);
    expect(warning.truncation).toBeUndefined();
    expect(warning.detail).toContain("14");
    expect(warning.detail).toContain("2 not read");
  });

  it("reads a resultCount shipped as a numeric string", async () => {
    serveApi((month, n) => {
      if (month !== 12) return page([], 0);
      return n === 1 ? page(eventsNamed("dec", 9), "14") : page(eventsNamed("dec2", 5), "14");
    });

    const result = await scrapeSentosa();

    expect(result.found).toBe(14);
    expect(listingPages(12)).toEqual([1, 2]);
    expect(fallbackWarnings()).toEqual([]);
  });

  it("reports a missing resultCount instead of treating page 1 as the whole month", async () => {
    serveApi((month) => (month === 12 ? page(eventsNamed("dec", 9), undefined) : page([], 0)));

    const result = await scrapeSentosa();

    expect(result.found).toBe(9);
    expect(listingPages(12)).toEqual([1]);
    const [warning, ...rest] = fallbackWarnings();
    expect(rest).toEqual([]);
    expect(warning).toMatchObject({ source: "sentosa", url: API_URL });
    expect(warning.truncation).toBeUndefined();
    expect(warning.detail).toMatch(/resultCount/);
  });
});

/**
 * #237: the stale-row sweep is a database write. supabase-js reports a failed
 * UPDATE in its returned `error` and never throws, and the sweep used to only
 * `console.warn` it, so the rows stayed active with no line in the digest.
 */
describe("scrapeSentosa — a failed stale-row sweep reaches the digest (#237)", () => {
  const TIMEOUT = "canceling statement due to statement timeout";

  function serveHealthyListing() {
    db.reset({
      events: [
        {
          id: "ended-unlisted",
          source: "sentosa",
          source_id: "sweep-old",
          status: "active",
          end_time: "2026-03-01T00:00:00.000Z",
        },
      ],
    });
    mockFetch.mockReset();
    serve(
      {
        ok: true,
        json: () =>
          Promise.resolve(
            makeSentosaApiResponse([
              makeSentosaEvent({ id: "sweep-a" }),
              makeSentosaEvent({ id: "sweep-b" }),
              makeSentosaEvent({ id: "sweep-c" }),
            ]),
          ),
      },
      { ok: true, json: () => Promise.resolve(makeSentosaApiResponse([])) },
    );
  }

  /** Fail the sweep's UPDATE the way PostgREST reports a statement timeout. */
  const failTheSweep = () => {
    db.fault = (req) =>
      req.table === "events" && req.op === "update"
        ? { error: { message: TIMEOUT, code: "57014" } }
        : undefined;
  };

  beforeEach(() => {
    resetFetchFailures();
    resetStructureWarnings();
    vi.mocked(upsertEvents).mockResolvedValue({ created: 1, updated: 2 });
  });

  afterEach(() => {
    vi.mocked(upsertEvents).mockResolvedValue({ created: 0, updated: 0 });
  });

  it("records a structure warning naming the sweep and keeps the run's counts", async () => {
    serveHealthyListing();
    failTheSweep();

    const result = await scrapeSentosa();

    // The events were written before the sweep: the run still succeeds.
    expect(result).toEqual({ found: 3, created: 1, updated: 2 });
    expect(db.rows("events").map((r) => r.status)).toEqual(["active"]);
    expect(fallbackFailures()).toEqual([]);
    const warnings = fallbackWarnings().filter((w) => w.source === "sentosa");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ source: "sentosa", selector: "stale-row sweep" });
    expect(warnings[0].detail).toMatch(/sweep/);
    expect(warnings[0].sample).toBe(TIMEOUT);
    // Not a truncation or a skipped check: it escalates the subject.
    expect(warnings[0].truncation).toBeUndefined();
    expect(warnings[0].skippedCheck).toBeUndefined();
  });

  // #248 review: filed as a parser break, the digest told the operator to
  // re-read the page and update the selectors for a Supabase timeout.
  it("renders in the digest as a database failure that points at Supabase, not the parser", async () => {
    serveHealthyListing();
    failTheSweep();
    await scrapeSentosa();

    const { text } = await renderHealthDigest({
      structureWarnings: fallbackWarnings(),
    });

    expect(text).toContain("Health:   ⛔ database step failed: sentosa");
    expect(text).toContain(
      "  - sentosa: a database step failed (stale-row sweep UPDATE failed — ended rows this " +
        `listing no longer names stay active). Saw "${TIMEOUT}".`,
    );
    expect(text).toContain("Check Supabase");
    expect(text).toContain("Database step failed");
    expect(text).not.toContain("Parser structure changed");
    expect(text).not.toContain("parser could not read it");
    expect(text).not.toMatch(/selector/i);
  });

  it("records nothing when the sweep UPDATE succeeds", async () => {
    serveHealthyListing();

    const result = await scrapeSentosa();

    expect(result).toEqual({ found: 3, created: 1, updated: 2 });
    // The sweep ran: the ended row the listing no longer names is retired.
    expect(db.rows("events").map((r) => r.status)).toEqual(["inactive"]);
    expect(fallbackWarnings()).toEqual([]);
    expect(fallbackFailures()).toEqual([]);
  });
});
