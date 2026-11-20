import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readAvailability } from "../availability.js";

// The 2026-11-22..28 batch: the rednote/tech designer found "Hands-on with
// Foundry Agents and Foundry IQ" (Global AI Philippines) held at Microsoft
// Philippines, Makati. The row carries no venue, so phase-a's isNonSingapore
// (venue-only) could not see it; the page's JSON-LD Place names the country.
// Both pages fetched on 2026-11-20.
const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): string =>
  readFileSync(join(HERE, "fixtures", "availability", name), "utf8");
const page = (url: string, html: string, status = 200) => ({ url, status, html });

describe("readAvailability — 2026-11-22 batch", () => {
  it("Meetup: a Place outside Singapore means gone (overseas venue)", () => {
    const v = readAvailability(
      "meetup",
      page(
        "https://www.meetup.com/globalaiphilippines/events/317284119/?utm_source=sgtoday",
        fixture("meetup-overseas-317284119-2026-11-20.html"),
      ),
    );
    expect(v.state).toBe("gone");
    expect(v.reason).toBe("overseas venue: Microsoft Philippines (ph)");
  });

  it("Meetup: a Place in Singapore stays open", () => {
    const v = readAvailability(
      "meetup",
      page(
        "https://www.meetup.com/clickhouse-singapore-meetup-group/events/317203956/",
        fixture("meetup-sg-317203956-2026-11-20.html"),
      ),
    );
    expect(v.state).toBe("open");
  });

  it("Meetup: no Place on the page is not read as overseas", () => {
    const v = readAvailability(
      "meetup",
      page("https://www.meetup.com/x/events/1/", "<html></html>"),
    );
    expect(v.state).not.toBe("gone");
  });
});

// "Storytime at Punggol Library" (Fri 27 Nov) shipped to the rednote/family
// auditor although libcal had said "[Updated on 20 October 2026: Programme has
// been cancelled]" for a month — the rule only knew "This programme has been
// cancelled". Fetched 2026-11-20.
describe("NLB — an [Updated on …] cancellation note", () => {
  it("reads 'Programme has been cancelled' as gone", () => {
    const v = readAvailability(
      "nlb",
      page(
        "https://nlb.libcal.com/event/5973472",
        fixture("nlb-cancelled-updated-5973472-2026-11-20.html"),
      ),
    );
    expect(v.state).toBe("gone");
    expect(v.reason).toBe("programme cancelled");
  });

  it("the standing 'In the event that this programme is cancelled' line is not a cancellation", () => {
    const v = readAvailability(
      "nlb",
      page(
        "https://nlb.libcal.com/event/1",
        "<p>In the event that this programme is cancelled, you will be notified.</p>",
      ),
    );
    expect(v.state).not.toBe("gone");
  });
});

// "Chinese Garden Guided Tour (Session 2)", Sat 28 Nov 08:30: "Registration will
// close 3 days before the tour, or when registration is full." — the relative
// deadline rule only matched "before the event", so the Friday weekend post
// shipped a tour whose registration had shut on Wednesday. Fetched 2026-11-20.
describe("NParks — 'N days before the tour'", () => {
  it("reads the relative deadline when the copy says 'the tour'", () => {
    const v = readAvailability(
      "nparks",
      page(
        "https://www.nparks.gov.sg/visit/events/event-detail/JLG_128/4201_Chinese-Garden-Guided-Tour-Session-2",
        fixture("nparks-chinese-garden-JLG128-2026-11-20.html"),
      ),
    );
    expect(v.closesDaysBefore).toBe(3);
  });

  for (const noun of ["walk", "programme", "session", "workshop"]) {
    it(`reads 'before the ${noun}'`, () => {
      const v = readAvailability(
        "nparks",
        page(
          "https://www.nparks.gov.sg/visit/events/event-detail/X/1_x",
          `<p>Registration will close 2 days before the ${noun}.</p>`,
        ),
      );
      expect(v.closesDaysBefore).toBe(2);
    });
  }
});
