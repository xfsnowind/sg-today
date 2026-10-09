import { describe, it, expect } from "vitest";
import {
  extractTicketBlock,
  parseTicketPrice,
} from "../../../src/lib/handlers/natgallery-ticket.js";

describe("extractTicketBlock", () => {
  it("extracts the prose after 'Ticket Information:' (strict span)", () => {
    const html = `<html><body>
      <li><i class="icon-ngs icon-ticket"></i>
      <span><b>Ticket Information:</b> $15 (per adult-child pair)<br /><i>Suitable for children aged 2-3 years old</i></span>
      </li>
    </body></html>`;
    expect(extractTicketBlock(html)).toContain("$15");
    expect(extractTicketBlock(html)).toContain("per adult-child pair");
  });

  it("returns null when no Ticket Information block is present", () => {
    const html = `<html><body><span><b>When:</b> Sat 10am</span></body></html>`;
    expect(extractTicketBlock(html)).toBeNull();
  });

  it("returns null on empty input", () => {
    expect(extractTicketBlock("")).toBeNull();
  });

  it("normalises <br> tags to ' | ' so multiple ticket lines stay separated", () => {
    const html = `<span><b>Ticket Information:</b> Adults: $15<br />Members: Free</span>`;
    const out = extractTicketBlock(html);
    expect(out).toContain("Adults: $15");
    expect(out).toContain("Members: Free");
    expect(out).toContain("|");
  });

  it("strips inline tags (e.g. <i>) and decodes &amp;", () => {
    const html = `<span><b>Ticket Information:</b> $20 <i>per pax</i> &amp; up</span>`;
    expect(extractTicketBlock(html)).toBe("$20 per pax & up");
  });

  it("handles heading + paragraph layout: <h4>Ticket Information</h4><p>$15 …</p>", () => {
    const html = `<div class="ticket"><h4>Ticket Information</h4><p>$15 per adult</p></div>`;
    const out = extractTicketBlock(html);
    expect(out).toContain("$15");
    expect(out).toContain("per adult");
  });

  it("handles heading + paragraph with intermediate wrapper", () => {
    const html = `<h3>Programme Fees</h3><div><p>S$25 per pax</p></div>`;
    const out = extractTicketBlock(html);
    expect(out).toContain("S$25");
  });

  it("handles bold inline label inside any wrapper (Admission)", () => {
    const html = `<div><strong>Admission:</strong> S$5 per adult<br></div>`;
    const out = extractTicketBlock(html);
    expect(out).toContain("S$5");
  });

  it("handles bold inline label with Workshop Fees", () => {
    const html = `<p><b>Workshop Fees:</b> $50 per session</p>`;
    const out = extractTicketBlock(html);
    expect(out).toContain("$50");
  });

  it("falls back to plain prose pattern (Ticket Information: $5 …)", () => {
    const html = `Some surrounding text. Ticket Information: $5 (per adult)\nMore text.`;
    const out = extractTicketBlock(html);
    expect(out).toContain("$5");
  });

  it("falls back to plain prose for 'Programme Fees: $20'", () => {
    const html = `Programme Fees: $20 per pax<br>Includes materials.`;
    const out = extractTicketBlock(html);
    expect(out).toContain("$20");
  });

  it("recognises Admission heading in plain prose", () => {
    const html = `Admission: S$10\nDoors open at 7pm.`;
    const out = extractTicketBlock(html);
    expect(out).toContain("S$10");
  });

  it("prefers the first strategy that yields a parseable price", () => {
    // Strict span has 'Free for members' (no $); heading+paragraph has $50
    const html = `<span><b>Ticket Information:</b> Free for members</span>
      <h4>Programme Fees</h4><p>$50 per pax</p>`;
    const out = extractTicketBlock(html);
    expect(out).toContain("$50");
  });
});

describe("parseTicketPrice", () => {
  it("parses a single dollar amount: '$15 (per adult-child pair)'", () => {
    expect(parseTicketPrice("$15 (per adult-child pair)")).toEqual({
      min: 15,
      max: 15,
      currency: "SGD",
    });
  });

  it("parses an inline dash range: '$15-25'", () => {
    expect(parseTicketPrice("$15-25")).toEqual({ min: 15, max: 25, currency: "SGD" });
  });

  it("parses a spaced dash range with second '$': '$15 - $25'", () => {
    expect(parseTicketPrice("$15 - $25")).toEqual({ min: 15, max: 25, currency: "SGD" });
  });

  it("parses an en-dash range: '$15 – $25'", () => {
    expect(parseTicketPrice("$15 – $25")).toEqual({ min: 15, max: 25, currency: "SGD" });
  });

  it("picks min and max across multiple disjoint amounts: 'Adults: $20, Members: $10'", () => {
    expect(parseTicketPrice("Adults: $20, Members: $10")).toEqual({
      min: 10,
      max: 20,
      currency: "SGD",
    });
  });

  it("supports decimal amounts: '$12.50'", () => {
    expect(parseTicketPrice("$12.50")).toEqual({ min: 12.5, max: 12.5, currency: "SGD" });
  });

  it("returns null when the prose contains no dollar amount (e.g. 'Free')", () => {
    expect(parseTicketPrice("Free")).toBeNull();
  });

  it("returns null on empty string", () => {
    expect(parseTicketPrice("")).toBeNull();
  });

  it("parses S$-prefixed amounts: 'S$5'", () => {
    expect(parseTicketPrice("S$5")).toEqual({ min: 5, max: 5, currency: "SGD" });
  });

  it("parses S$-prefixed range: 'S$7 - S$10'", () => {
    expect(parseTicketPrice("S$7 - S$10")).toEqual({ min: 7, max: 10, currency: "SGD" });
  });

  it("parses SGD-prefixed amounts: 'SGD 5'", () => {
    expect(parseTicketPrice("SGD 5")).toEqual({ min: 5, max: 5, currency: "SGD" });
  });

  it("parses SGD-prefixed range: 'SGD 5 - 15'", () => {
    expect(parseTicketPrice("SGD 5 - 15")).toEqual({ min: 5, max: 15, currency: "SGD" });
  });

  it("parses SGD-suffixed amounts: '5 SGD'", () => {
    expect(parseTicketPrice("5 SGD")).toEqual({ min: 5, max: 5, currency: "SGD" });
  });

  it("parses S$-prefixed range without second prefix: 'S$15-25'", () => {
    expect(parseTicketPrice("S$15-25")).toEqual({ min: 15, max: 25, currency: "SGD" });
  });
});

describe("extractTicketBlock — tier-anchored fallback", () => {
  // Regression for the 88 NatGallery `permanently_unverifiable` price events
  // in the 2026-05-03 audit. Real-world example: Scarce City exhibition page
  // renders prices as "$28 Group Discount", "$30 Concession", "$35 Standard"
  // without any "Ticket Information:" / "Admission:" label. The label-based
  // strategies all return null for these. The tier-anchored fallback finds
  // them by scanning the body for `$N <tier-keyword>` patterns.
  it("extracts a tier-table when no labelled block matched", () => {
    const html = `<html><body>
      <p>Some intro paragraph.</p>
      <ul>
        <li>$35 Standard</li>
        <li>$30 Concession</li>
        <li>$28 Group Discount</li>
      </ul>
      <p>Buy your ticket online.</p>
    </body></html>`;
    const block = extractTicketBlock(html);
    expect(block).not.toBeNull();
    const price = parseTicketPrice(block!);
    expect(price).toEqual({ min: 28, max: 35, currency: "SGD" });
  });

  it("extracts $X per-participant workshop fee", () => {
    const html = `<html><body>
      <h2>Art for Young Explorers</h2>
      <p>Fees: $100 per participant (Drop-off programme).</p>
    </body></html>`;
    const block = extractTicketBlock(html);
    expect(block).not.toBeNull();
    const price = parseTicketPrice(block!);
    expect(price).toEqual({ min: 100, max: 100, currency: "SGD" });
  });

  it("returns null when no tier keyword anchors any $ amount", () => {
    const html = `<html><body>
      <p>Get a $5 gift card with your purchase.</p>
      <p>$50 minimum spend applies at the museum cafe.</p>
    </body></html>`;
    expect(extractTicketBlock(html)).toBeNull();
  });

  // 2026-10-09 batch: two free Fan Chang Tien programmes reached slides as
  // "$436". Every NatGallery page embeds a booking-widget config in a
  // <script> ("We charge $436 per group of 8 people" — the photography
  // package), and the fallback scanned it as if it were visible prose,
  // overriding the page's own "Ticket information: Free, registration required".
  it("ignores tier-anchored amounts inside <script>, which are never visible", () => {
    const html = `<html><body>
      <span class="icon-ngs icon-ticket"></span> Ticket information: Free, registration required
      <script>window.cfg = { selectionFamilyDescription: ' Please include the photography crew in the total number of people. We charge $436 per group of 8 people (including GST). ' };</script>
    </body></html>`;
    const block = extractTicketBlock(html);
    expect(block).toContain("Free, registration required");
    expect(parseTicketPrice(block ?? "")).toBeNull();
  });

  it("still reads a visible tier table on a page that also carries the widget script", () => {
    const html = `<html><body>
      <ul><li>$35 Standard</li><li>$30 Concession</li></ul>
      <script>var t = 'We charge $436 per group of 8 people';</script>
    </body></html>`;
    expect(parseTicketPrice(extractTicketBlock(html)!)).toEqual({
      min: 30,
      max: 35,
      currency: "SGD",
    });
  });

  it("falls through to firstNonEmpty when no number matches", () => {
    const html = `<html><body>
      <span><b>Admission:</b> Free for Singapore citizens</span>
    </body></html>`;
    expect(extractTicketBlock(html)).toContain("Free for Singapore citizens");
  });
});
