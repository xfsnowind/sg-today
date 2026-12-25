import { describe, it, expect } from "vitest";
import { readAvailability, dropUnavailable } from "../../src/social/availability.js";
import { sgtMidnightMs } from "../../src/lib/dates/sgt-time.js";
import { fixture, page } from "./_availability-page.js";

const NPARKS = "https://www.nparks.gov.sg/visit/events/event-detail/";

describe("readAvailability — NParks", () => {
  // Every NParks page ships `alert("Event has been cancelled.")` in its JS, and
  // Welcome Waders says one of its sub-sessions is "Fully subscribed" while the
  // event itself is open — neither is the event's status.
  it("NParks: 'This event is full' is full; the cancel alert and a full sub-session are not", () => {
    const js = 'if (data.IsCancelled) { alert("Event has been cancelled."); return; }';
    expect(
      readAvailability("nparks", page("https://www.nparks.gov.sg/x", `${js} This event is full`))
        .state,
    ).toBe("full");
    expect(
      readAvailability(
        "nparks",
        page("https://www.nparks.gov.sg/x", `${js} Wader Watch: Fully subscribed`),
      ).state,
    ).toBe("open");
  });

  it("NParks: a redirect to page-not-found means the event is gone", () => {
    expect(
      readAvailability("nparks", page("https://www.nparks.gov.sg/page-not-found", "Not found"))
        .state,
    ).toBe("gone");
  });
});

// Pages fetched on 2026-11-06, the day Phase A ran for the 2026-11-08..14 batch.
describe("readAvailability — NParks, 2026-11-08 batch", () => {
  // Mushroom Spotting Walks and the Edible Garden Tour: the registration
  // button reads "Registration has closed". Not the JS alert "Event
  // registration has been closed." — that is on every NParks page, open ones
  // included (the Biodiversity Walk below).
  it("NParks: the closed registration button means full", () => {
    for (const name of [
      "nparks-registration-closed-mushroom-2026-11-06.html",
      "nparks-registration-closed-edible-2026-11-06.html",
    ]) {
      const v = readAvailability("nparks", page(`${NPARKS}x`, fixture(name)));
      expect(v.state, name).toBe("full");
      expect(v.reason).toBe("registration has closed");
    }
  });

  it("NParks: an open page carrying the template alerts stays open", () => {
    const html = fixture("nparks-open-biodiversity-walk-2026-11-06.html");
    expect(html).toContain("Event registration has been closed");
    const v = readAvailability("nparks", page(`${NPARKS}x`, html));
    expect(v.state).toBe("open");
    expect(v.closesAt).toBeUndefined();
  });

  // Festive Tree Decoration: "please complete this registration form by
  // 8 November 2026" — open on the page, closed for a post on the 13th.
  it("NParks: a registration-form deadline in the copy becomes closesAt", () => {
    const v = readAvailability(
      "nparks",
      page(`${NPARKS}x`, fixture("nparks-form-deadline-festive-tree-2026-11-06.html")),
    );
    expect(v.state).toBe("open");
    expect(v.closesAt).toBe("2026-11-08T23:59:59+08:00");
  });
});

// Heritage Guided Walk at Rail Corridor (Central), Sat 21 Nov 09:30: "Registration
// will close 3 days before the event or when registration is full." — a
// deadline relative to the event, so it closed Wed 18 Nov, before both the
// Instagram (Fri 20) and RedNote (Sat 21) weekend posts. No closed button or
// dated deadline is on the page, so nothing saw it. Fetched 2026-11-13.
describe("NParks — registration that closes N days before the event", () => {
  const RAIL =
    "https://www.nparks.gov.sg/visit/events/event-detail/RC1121/4266_Heritage-Guided-Walk-at-Rail-Corridor-Central";

  it("reads the relative deadline off the page", () => {
    const v = readAvailability(
      "nparks",
      page(RAIL, fixture("nparks-closes-3-days-before-rail-corridor-2026-11-13.html")),
    );
    expect(v.state).toBe("open");
    expect(v.closesDaysBefore).toBe(3);
  });

  it("drops the event when start minus N days is before the publish date", async () => {
    const walk = {
      title: "Heritage Guided Walk at Rail Corridor (Central)",
      source: "nparks",
      source_url: RAIL,
      start_time: "2026-11-21T01:30:00+00:00",
    };
    const probe = async () => ({ state: "open" as const, reason: "", closesDaysBefore: 3 });
    for (const publishDate of ["2026-11-20", "2026-11-21"]) {
      const v = await dropUnavailable([walk], probe, { postAt: sgtMidnightMs(publishDate) });
      expect(v.kept, publishDate).toHaveLength(0);
      expect(v.dropped[0]?.state).toBe("full");
      expect(v.dropped[0]?.reason).toMatch(/registration closes 3 days before the event/);
    }
    // Published on the 17th, the walk is still open to sign-ups.
    expect(
      (await dropUnavailable([walk], probe, { postAt: sgtMidnightMs("2026-11-17") })).kept,
    ).toHaveLength(1);
  });

  it("an event with no start time keeps the relative deadline unread", async () => {
    const probe = async () => ({ state: "open" as const, reason: "", closesDaysBefore: 3 });
    const v = await dropUnavailable([{ title: "x", source: "nparks", source_url: RAIL }], probe, {
      postAt: sgtMidnightMs("2026-11-21"),
    });
    expect(v.kept).toHaveLength(1);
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
