import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// observeEvent uses fetch + EVENTBRITE_API_KEY env. Mock both.
const originalFetch = globalThis.fetch;
let mockFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  process.env.EVENTBRITE_API_KEY = "test-key";
  mockFetch = vi.fn();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.EVENTBRITE_API_KEY;
  vi.clearAllMocks();
});

import { classifyPrice } from "../../src/lib/audit/price-verify.js";
import { observeEvent } from "../../src/lib/audit/price-verify-io.js";

const baseEvent = {
  id: "evt-1",
  source: "eventbrite",
  source_id: "1985696911917",
  source_url: "https://www.eventbrite.sg/e/1985696911917",
  title: "Function Room Rental",
};

function jsonResp(body: unknown) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => "application/json" },
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

describe("observeEvent, eventbrite — uses ticket_classes (fee-inclusive bug fix)", () => {
  it("returns cost-only min/max from ticket_classes[].cost.value (cents/100)", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResp({
        is_free: false,
        ticket_classes: [
          { donation: false, hidden: false, cost: { value: 50000, currency: "SGD" } },
          { donation: false, hidden: false, cost: { value: 80000, currency: "SGD" } },
          { donation: false, hidden: false, cost: { value: 120000, currency: "SGD" } },
        ],
      }),
    );

    const observed = await observeEvent(baseEvent as never);

    expect(observed).toEqual({
      priceMin: 500,
      priceMax: 1200,
      currency: "SGD",
      isFree: false,
      notes: expect.stringContaining("3 paid tier"),
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const url = String(mockFetch.mock.calls[0][0]);
    // ticket_classes is the cost-only source-of-truth; ticket_availability
    // is now ALSO requested as a fee-inclusive fallback when ticket_classes
    // is empty or absent. The priceMin/priceMax assertions above guarantee
    // cost-only still wins when both are present. P0a.
    expect(url).toContain("expand=ticket_classes");
    expect(url).toContain("ticket_availability");
  });

  it("filters out donation, hidden, and zero-cost ticket_classes", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResp({
        is_free: false,
        ticket_classes: [
          { donation: true, hidden: false, cost: { value: 0, currency: "SGD" } },
          { donation: false, hidden: true, cost: { value: 99999, currency: "SGD" } },
          { donation: false, hidden: false, cost: { value: 0, currency: "SGD" } },
          { donation: false, hidden: false, cost: { value: 2500, currency: "SGD" } },
          { donation: false, hidden: false, cost: { value: 7500, currency: "SGD" } },
        ],
      }),
    );

    const observed = await observeEvent(baseEvent as never);
    expect(observed?.priceMin).toBe(25);
    expect(observed?.priceMax).toBe(75);
    expect(observed?.isFree).toBe(false);
  });

  // The scraper stores the price that can still be paid (#865). A verifier with
  // another rule would call every such row wrong.
  it("reads the range from the tickets on sale, and from all when none is", async () => {
    const ticket = (value: number, on_sale_status: string) => ({
      cost: { value, currency: "SGD" },
      on_sale_status,
    });
    const answer = (...ticket_classes: unknown[]) => jsonResp({ is_free: false, ticket_classes });
    mockFetch
      .mockResolvedValueOnce(answer(ticket(39000, "UNAVAILABLE"), ticket(158000, "AVAILABLE")))
      .mockResolvedValueOnce(answer(ticket(89900, "SOLD_OUT"), ticket(119900, "SOLD_OUT")));

    expect(await observeEvent(baseEvent as never)).toMatchObject({
      priceMin: 1580,
      priceMax: 1580,
      notes: expect.stringContaining("1 paid tier"),
    });
    expect(await observeEvent(baseEvent as never)).toMatchObject({ priceMin: 899, priceMax: 1199 });
  });

  // #869: the site says "Free – S$19". A verifier that dropped the free ticket would call it wrong.
  it("reads a range from 0 when a free ticket is on sale beside a paid one", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResp({
        is_free: false,
        ticket_classes: [
          { category: "admission", free: true, on_sale_status: "AVAILABLE" },
          { cost: { value: 1900, currency: "SGD" }, on_sale_status: "AVAILABLE" },
        ],
      }),
    );

    const observed = await observeEvent(baseEvent as never);
    expect(observed).toMatchObject({ priceMin: 0, priceMax: 19, isFree: false });
    const row = { ...baseEvent, is_free: false, price_min: 0, price_max: 19 };
    expect(classifyPrice(row as never, observed)).toBe("MATCH");
    expect(classifyPrice({ ...row, price_min: 19 } as never, observed)).toBe("DB_WRONG");
  });

  it("returns isFree=true when API says is_free + only donation/zero-cost classes", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResp({
        is_free: true,
        ticket_classes: [{ donation: true, hidden: false, cost: { value: 0, currency: "SGD" } }],
      }),
    );

    const observed = await observeEvent(baseEvent as never);
    expect(observed?.isFree).toBe(true);
    expect(observed?.priceMin).toBe(0);
    expect(observed?.priceMax).toBe(0);
  });

  // Read as free until 2026-12-24, which called a row without a price wrong.
  // The scraper stores no price for these on purpose.
  it.each([
    ["only a hidden ticket", { donation: false, hidden: true, cost: { value: 100 } }],
    ["only a donation", { donation: true, hidden: false }],
    ["a ticket without a cost", { donation: false, hidden: false }],
  ])("sees neither a price nor a free event in %s", async (_, ticket) => {
    mockFetch.mockResolvedValueOnce(jsonResp({ is_free: false, ticket_classes: [ticket] }));

    const observed = await observeEvent(baseEvent as never);
    expect(observed).toMatchObject({ priceMin: null, priceMax: null, isFree: null });
    const row = { ...baseEvent, is_free: false, price_min: null, price_max: null };
    expect(classifyPrice(row as never, observed)).toBe("UNKNOWN");
  });

  it("falls through to HTML fallback when no API key is set", async () => {
    delete process.env.EVENTBRITE_API_KEY;

    // HTML fetch returns a JSON-LD blob with offers
    const htmlWithOffers = `<script type="application/ld+json">${JSON.stringify({
      "@type": "Event",
      offers: { "@type": "Offer", lowPrice: "100", highPrice: "200", priceCurrency: "SGD" },
    })}</script>`;
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: { get: () => "text/html" },
      text: async () => htmlWithOffers,
    } as unknown as Response);

    const observed = await observeEvent(baseEvent as never);
    // HTML fallback may produce fee-inclusive prices but at least gives a number.
    // Note in the result tags this caveat.
    expect(observed?.priceMin).toBe(100);
    expect(observed?.priceMax).toBe(200);
    expect(observed?.notes).toContain("fee-inclusive");
  });

  // P0a — prefer cost-only ticket_classes over fee-inclusive ticket_availability.
  // See docs/audits/event/2026-06-21-price-fix-plan.md P0a.
  it("prefers ticket_classes[].cost.value over ticket_availability when both present", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResp({
        is_free: false,
        ticket_classes: [
          { cost: { value: 1000, currency: "SGD" } },
          { cost: { value: 5000, currency: "SGD" } },
        ],
        // Fee-inclusive numbers EB would otherwise return — must NOT be used.
        ticket_availability: {
          minimum_ticket_price: { value: 1216, currency: "SGD" },
          maximum_ticket_price: { value: 5449, currency: "SGD" },
        },
      }),
    );

    const observed = await observeEvent(baseEvent as never);
    expect(observed?.priceMin).toBe(10);
    expect(observed?.priceMax).toBe(50);
    expect(observed?.isFree).toBe(false);
    expect(observed?.notes).toContain("ticket_classes");
  });

  it("falls back to ticket_availability (fee-inclusive) when ticket_classes is absent", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResp({
        is_free: false,
        // No ticket_classes key — fallback path.
        ticket_availability: {
          minimum_ticket_price: { value: 1216, currency: "SGD" },
          maximum_ticket_price: { value: 5449, currency: "SGD" },
        },
      }),
    );

    const observed = await observeEvent(baseEvent as never);
    expect(observed?.priceMin).toBeCloseTo(12.16, 2);
    expect(observed?.priceMax).toBeCloseTo(54.49, 2);
    expect(observed?.currency).toBe("SGD");
    expect(observed?.isFree).toBe(false);
    expect(observed?.notes).toContain("ticket_availability");
    expect(observed?.notes).toContain("fee-inclusive");
  });
});

describe("observeEvent, a page that is refused", () => {
  it("reads no price from the body of a 404", async () => {
    mockFetch.mockResolvedValue(new Response("<p>Price S$40</p>", { status: 404 }));
    const event = { ...baseEvent, source: "nlb", source_url: "https://nlb.test/gone" };
    expect(await observeEvent(event as never)).toBeNull();
    expect(mockFetch).toHaveBeenCalled();
  });
});
