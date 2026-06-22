import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  extractNparksCostPrice,
  extractNparksDetailPrice,
} from "../../../src/lib/handlers/nparks-price.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(__dirname, "../../fixtures/nparks");
const readFixture = (name: string): string => readFileSync(join(FIXTURES, name), "utf8");

describe("extractNparksCostPrice", () => {
  it("returns null on empty input", () => {
    expect(extractNparksCostPrice("")).toBeNull();
  });

  it("returns null when only Free is present (no $)", () => {
    expect(extractNparksCostPrice("EXHIBITIONS | LIMITED PERIOD Free")).toBeNull();
  });

  it("extracts a single dollar amount from cost pill (audit sample: Nature Keeper)", () => {
    expect(extractNparksCostPrice("WORKSHOP | ONE-OFF $55.05")).toEqual({
      min: 55.05,
      max: 55.05,
      currency: "SGD",
    });
  });

  it("extracts a whole-number price", () => {
    expect(extractNparksCostPrice("GUIDED TOURS | RECURRING $10")).toEqual({
      min: 10,
      max: 10,
      currency: "SGD",
    });
  });

  it("extracts a price range '$10 - $20'", () => {
    expect(extractNparksCostPrice("WORKSHOP | RECURRING $10 - $20")).toEqual({
      min: 10,
      max: 20,
      currency: "SGD",
    });
  });

  it("returns null when text has no $ amount at all", () => {
    expect(extractNparksCostPrice("EXHIBITIONS | LIMITED PERIOD")).toBeNull();
  });

  it("ignores 'Paid' label without a numeric amount", () => {
    expect(extractNparksCostPrice("WORKSHOP | RECURRING Paid")).toBeNull();
  });
});

/**
 * I6 — detail-page price enrichment.
 *
 * NParks event-detail pages render a structured "ticket" panel:
 *   <img src=".../ticket.png" alt="ticket"/>
 *   <div><strong>$45.87 per Adult</strong></div>
 *
 * The `<strong>` text is the canonical price slot — every detail page has
 * exactly one. We anchor on it instead of scanning body prose so the
 * Stadium-style "non-refundable booking fee of S$10" trap (sportshub
 * audit 2026-04-29) doesn't bite. Free events render `<strong>Free</strong>`.
 */
describe("extractNparksDetailPrice (detail-page enricher, audit 2026-06-21 I6)", () => {
  it("returns null on empty input", () => {
    expect(extractNparksDetailPrice("")).toBeNull();
  });

  it("returns null when no ticket panel is present", () => {
    expect(
      extractNparksDetailPrice("<html><body><p>No ticket panel here.</p></body></html>"),
    ).toBeNull();
  });

  it("detects an explicit Free ticket panel (audit fixture: Scent Spices Festival)", () => {
    const html = readFixture("detail-free-2026-06-21.html");
    expect(extractNparksDetailPrice(html)).toEqual({
      min: 0,
      max: 0,
      currency: "SGD",
      is_free: true,
    });
  });

  it("extracts a single dollar amount with 'per Adult' suffix (Orchid workshop $45.87)", () => {
    const html = readFixture("detail-paid-single-2026-06-21.html");
    expect(extractNparksDetailPrice(html)).toEqual({
      min: 45.87,
      max: 45.87,
      currency: "SGD",
      is_free: false,
    });
  });

  it("extracts a $300 donation (Plant-A-Tree, 'per Number of Tree(s)')", () => {
    const html = readFixture("detail-donation-2026-06-21.html");
    expect(extractNparksDetailPrice(html)).toEqual({
      min: 300,
      max: 300,
      currency: "SGD",
      is_free: false,
    });
  });

  it("extracts a price range '$60.00 - $72.00' (June School Holiday Programmes pattern)", () => {
    const html = readFixture("detail-paid-range-2026-06-21.html");
    expect(extractNparksDetailPrice(html)).toEqual({
      min: 60,
      max: 72,
      currency: "SGD",
      is_free: false,
    });
  });

  it("extracts an inline single price like '$300 for the workshop'", () => {
    const html = `
      <div class="events-header-parts">
        <img src="/images/_system/icons/ticket.png" alt="ticket" />
        <div><strong>$300 for the workshop</strong></div>
      </div>
    `;
    expect(extractNparksDetailPrice(html)).toEqual({
      min: 300,
      max: 300,
      currency: "SGD",
      is_free: false,
    });
  });

  it("skips a non-refundable booking-fee context (FEE_CONTEXT_RE via _price-base.ts)", () => {
    // The structured panel says Free, but a stray "non-refundable fee of S$10"
    // appears in body prose. We anchor on the ticket panel only — the body
    // amount is ignored entirely, so the result still reflects Free.
    const html = `
      <div class="events-header-parts">
        <img src="/images/_system/icons/ticket.png" alt="ticket" />
        <div><strong>Free</strong></div>
      </div>
      <p>Note: there is a non-refundable booking fee of $10 if you cancel.</p>
    `;
    expect(extractNparksDetailPrice(html)).toEqual({
      min: 0,
      max: 0,
      currency: "SGD",
      is_free: true,
    });
  });

  it("returns null when the ticket panel has no recognisable value", () => {
    // Defensive — if the panel exists but the <strong> is empty or non-numeric/non-free.
    const html = `
      <div class="events-header-parts">
        <img src="/images/_system/icons/ticket.png" alt="ticket" />
        <div><strong>TBD</strong></div>
      </div>
    `;
    expect(extractNparksDetailPrice(html)).toBeNull();
  });
});
