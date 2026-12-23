import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readAvailability, dropUnavailable } from "../availability.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): string =>
  readFileSync(join(HERE, "fixtures", "availability", name), "utf8");
const page = (url: string, html: string, status = 200) => ({ url, status, html });

// 2026-12-06..12 batch: "Gardens-A-Glow 2026: Evolution Garden Tour" (Sessions
// 1 and 2, Wed 9 Dec) reached next-week and week-preview with "Limited slots
// left" on the page while "the closing date for registration is 10 calendar
// days before the programme begins" had shut it on 29 Nov. The relative
// deadline rule only read "Registration will close N days before the …".
// Fetched 2026-12-05.
describe("NParks — 'the closing date for registration is N calendar days before'", () => {
  it("reads the relative deadline from the Botanic Gardens wording", () => {
    const v = readAvailability(
      "nparks",
      page(
        "https://www.nparks.gov.sg/visit/events/event-detail/GAG9122/4255_Gardens-A-Glow-2026-From-Prehistoric-to-Present-Evolution-Garden-Tour-Session-2",
        fixture("nparks-gardens-a-glow-GAG9122-2026-12-05.html"),
      ),
    );
    expect(v.closesDaysBefore).toBe(10);
  });

  it("reads it without 'calendar' too", () => {
    const v = readAvailability(
      "nparks",
      page(
        "https://www.nparks.gov.sg/visit/events/event-detail/X/1_x",
        "<p>The closing date for registration is 5 days before the event.</p>",
      ),
    );
    expect(v.closesDaysBefore).toBe(5);
  });
});

// Same batch: the family post carried "Pokemon Trivia Night" (a Keong Saik bar,
// Eventbrite's structured `"ageRestriction":"18+"`) and "NTU Alumni Club White
// Christmas 2026" (structured "all_ages", but the copy says "Individuals below
// the age of 16 are not permitted within the premises"). The Eventbrite reader
// returned no minAge, so the family min-age rule never saw either. Fetched
// 2026-12-05.
describe("Eventbrite — youngest age admitted", () => {
  it("reads the structured ageRestriction", () => {
    const v = readAvailability(
      "eventbrite",
      page(
        "https://www.eventbrite.com/e/pokemon-trivia-night-tickets-2004958499845",
        fixture("eventbrite-pokemon-trivia-18plus-2026-12-05.html"),
      ),
    );
    expect(v.state).toBe("open");
    expect(v.minAge).toBe(18);
  });

  it("reads 'below the age of N are not permitted' from the copy", () => {
    const v = readAvailability(
      "eventbrite",
      page(
        "https://www.eventbrite.com/e/ntu-alumni-club-white-christmas-2026-tickets-2004879626934",
        fixture("eventbrite-ntu-white-christmas-below16-2026-12-05.html"),
      ),
    );
    expect(v.state).toBe("open");
    expect(v.minAge).toBe(16);
  });

  it("all_ages with no admission line leaves minAge unset", () => {
    const v = readAvailability(
      "eventbrite",
      page(
        "https://www.eventbrite.sg/e/1",
        '"salesStatus":{"salesStatus":"on_sale"},"goodToKnow":{"highlights":{"ageRestriction":"all_ages"}}',
      ),
    );
    expect(v.minAge).toBeUndefined();
  });

  it("the family theme drops both", async () => {
    const pages = {
      a: fixture("eventbrite-pokemon-trivia-18plus-2026-12-05.html"),
      b: fixture("eventbrite-ntu-white-christmas-below16-2026-12-05.html"),
    } as Record<string, string>;
    const events = [
      { title: "Pokemon Trivia Night", source: "eventbrite", source_url: "a" },
      { title: "NTU Alumni Club White Christmas 2026", source: "eventbrite", source_url: "b" },
    ];
    const v = await dropUnavailable(
      events,
      async (e) => readAvailability("eventbrite", page(e.source_url, pages[e.source_url])),
      { readers: "families" },
    );
    expect(v.kept).toEqual([]);
    expect(v.dropped.map((d) => d.state)).toEqual(["adult", "adult"]);
  });
});

// Same batch: friday-night (Fri 11 Dec) carried "From Sicily to Spice: Tasca
// d'Almerita Wine Dinner" — "Ticket is only available for purchase online via
// Eventbrite", and its JSON-LD offer has "availabilityEnds":"2026-12-08T16:00:00Z"
// (9 Dec 00:00 SGT). salesStatus was still "on_sale" at selection time, so
// only the stated end of sales shows the post would arrive after it.
describe("Eventbrite — ticket sales that end before the post", () => {
  const wine = () =>
    readAvailability(
      "eventbrite",
      page(
        "https://www.eventbrite.sg/e/from-sicily-to-spice-tasca-dalmerita-wine-dinner-tickets-2005244044918",
        fixture("eventbrite-tasca-wine-dinner-sales-end-2026-12-05.html"),
      ),
    );

  it("reads the offer's availabilityEnds as closesAt", () => {
    expect(wine().closesAt).toBe("2026-12-08T16:00:00Z");
  });

  it("takes the LATEST end across ticket offers", () => {
    const v = readAvailability(
      "eventbrite",
      page(
        "https://www.eventbrite.sg/e/1",
        '"salesStatus":{"salesStatus":"on_sale"} {"availabilityEnds":"2026-12-01T16:00:00Z"} {"availabilityEnds":"2026-12-20T16:00:00Z"}',
      ),
    );
    expect(v.closesAt).toBe("2026-12-20T16:00:00Z");
  });

  it("drops it from a post published after sales end, keeps it for one before", async () => {
    const ev = [
      {
        title: "From Sicily to Spice: Tasca d'Almerita Wine Dinner",
        source: "eventbrite",
        source_url: "x",
        start_time: "2026-12-11T11:00:00+00:00",
      },
    ];
    const after = await dropUnavailable(ev, async () => wine(), { publishDate: "2026-12-11" });
    expect(after.dropped.map((d) => d.state)).toEqual(["full"]);
    const before = await dropUnavailable(ev, async () => wine(), { publishDate: "2026-12-08" });
    expect(before.kept).toHaveLength(1);
  });
});
