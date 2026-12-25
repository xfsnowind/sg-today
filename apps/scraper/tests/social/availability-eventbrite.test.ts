import { describe, it, expect } from "vitest";
import { readAvailability, dropUnavailable } from "../../src/social/availability.js";
import { sgtMidnightMs } from "../../src/lib/dates/sgt-time.js";
import { fixture, page } from "./_availability-page.js";

describe("readAvailability — Eventbrite", () => {
  // Eventbrite pages carry "Sold out" in template strings on every event, so
  // only the structured salesStatus counts.
  it("Eventbrite: reads the structured salesStatus, not template text", () => {
    const sold = '"salesStatus":{"salesStatus":"sold_out"}';
    const ended = '"salesStatus":{"salesStatus":"sales_ended"}';
    const onSale = 'Sold out Sales ended "salesStatus":{"salesStatus":"on_sale"}';
    expect(readAvailability("eventbrite", page("https://www.eventbrite.sg/e/1", sold)).state).toBe(
      "full",
    );
    expect(readAvailability("eventbrite", page("https://www.eventbrite.sg/e/1", ended)).state).toBe(
      "full",
    );
    expect(
      readAvailability("eventbrite", page("https://www.eventbrite.sg/e/1", onSale)).state,
    ).toBe("open");
    expect(
      readAvailability("eventbrite", page("https://www.eventbrite.sg/e/1", "no json")).state,
    ).toBe("unknown");
  });

  // 2026-10-09 batch: "Managing in the Age of AI: NUS MSc in EDTM" and three
  // Simpliaxis SAFe certifications reached the tech pool with no venue and a
  // one-line description. The ONLY online signal is the page's structured
  // attendance mode, so it is read here, where the page is already fetched.
  it("Eventbrite: a structured online attendance mode is online, offline is not", () => {
    const status = '"salesStatus":{"salesStatus":"on_sale"}';
    const online = `${status} "eventAttendanceMode":"https://schema.org/OnlineEventAttendanceMode" "isOnline":true`;
    const offline = `${status} "eventAttendanceMode":"https://schema.org/OfflineEventAttendanceMode" "isOnline":false`;
    expect(
      readAvailability("eventbrite", page("https://www.eventbrite.sg/e/1", online)).state,
    ).toBe("online");
    expect(
      readAvailability("eventbrite", page("https://www.eventbrite.sg/e/1", offline)).state,
    ).toBe("open");
    // Sold out still wins: the event is unreachable either way.
    const soldOnline = '"salesStatus":{"salesStatus":"sold_out"} "isOnline":true';
    expect(
      readAvailability("eventbrite", page("https://www.eventbrite.sg/e/1", soldOnline)).state,
    ).toBe("full");
  });
});

// 2026-12-06..12 batch: the family post carried "Pokemon Trivia Night" (a Keong Saik bar,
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

// 2026-12-06..12 batch: friday-night (Fri 11 Dec) carried "From Sicily to Spice: Tasca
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
    const after = await dropUnavailable(ev, async () => wine(), {
      postAt: sgtMidnightMs("2026-12-11"),
    });
    expect(after.dropped.map((d) => d.state)).toEqual(["full"]);
    const before = await dropUnavailable(ev, async () => wine(), {
      postAt: sgtMidnightMs("2026-12-08"),
    });
    expect(before.kept).toHaveLength(1);
  });
});

// 2026-12-13..19 batch: "Bridges to Flourishing (Youth)" (Brahm Centre, paid) reached the
// family post — "This course is suitable for youths aged 15 to 19 years old."
// A teen course parents do not attend; the family min-age rule never saw an
// age band phrased as "suitable for … aged N to M". Fetched 2026-12-12.
describe("Eventbrite — 'suitable for youths aged N to M'", () => {
  it("reads the lower bound of the band as the youngest age admitted", () => {
    const v = readAvailability(
      "eventbrite",
      page(
        "https://www.eventbrite.sg/e/2004699430963",
        fixture("eventbrite-bridges-youth-15-19-2026-12-12.html"),
      ),
    );
    expect(v.minAge).toBe(15);
  });

  it("'suitable for children aged 4 to 8' reads 4", () => {
    const v = readAvailability(
      "eventbrite",
      page(
        "https://www.eventbrite.sg/e/1",
        '"salesStatus":{"salesStatus":"on_sale"} <p>Suitable for children aged 4 to 8.</p>',
      ),
    );
    expect(v.minAge).toBe(4);
  });
});
