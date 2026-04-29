import { describe, it, expect } from "vitest";
import {
  extractTicketBlock,
  parseTicketPrice,
} from "../../../src/lib/handlers/natgallery-ticket.js";

describe("extractTicketBlock", () => {
  it("extracts the prose after 'Ticket Information:'", () => {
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
});
