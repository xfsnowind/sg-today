import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// audit-prices.ts indirectly imports supabase (via lib/audit-db etc); mock
// the supabase module to bypass the env-var requirement at import time.
vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));

// audit-prices.ts uses fetch + EVENTBRITE_API_KEY env. Mock both.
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

import { extractEventbrite } from "../../scripts/audit-prices.js";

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

describe("audit-prices extractEventbrite — uses ticket_classes (fee-inclusive bug fix)", () => {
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

    const observed = await extractEventbrite(baseEvent as never);

    expect(observed).toEqual({
      priceMin: 500,
      priceMax: 1200,
      currency: "SGD",
      isFree: false,
      notes: expect.stringContaining("3 paid tier"),
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const url = String(mockFetch.mock.calls[0][0]);
    expect(url).toContain("expand=ticket_classes");
    expect(url).not.toContain("ticket_availability");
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

    const observed = await extractEventbrite(baseEvent as never);
    expect(observed?.priceMin).toBe(25);
    expect(observed?.priceMax).toBe(75);
    expect(observed?.isFree).toBe(false);
  });

  it("returns isFree=true when API says is_free + only donation/zero-cost classes", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResp({
        is_free: true,
        ticket_classes: [{ donation: true, hidden: false, cost: { value: 0, currency: "SGD" } }],
      }),
    );

    const observed = await extractEventbrite(baseEvent as never);
    expect(observed?.isFree).toBe(true);
    expect(observed?.priceMin).toBe(0);
    expect(observed?.priceMax).toBe(0);
  });

  it("returns isFree=true when ticket_classes empty but classes array present (no paid tiers)", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResp({
        is_free: false,
        ticket_classes: [{ donation: false, hidden: true, cost: { value: 100, currency: "SGD" } }],
      }),
    );

    const observed = await extractEventbrite(baseEvent as never);
    expect(observed?.isFree).toBe(true);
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

    const observed = await extractEventbrite(baseEvent as never);
    // HTML fallback may produce fee-inclusive prices but at least gives a number.
    // Note in the result tags this caveat.
    expect(observed?.priceMin).toBe(100);
    expect(observed?.priceMax).toBe(200);
    expect(observed?.notes).toContain("fee-inclusive");
  });
});
