import { describe, it, expect } from "vitest";
import { readAvailability } from "../../src/social/availability.js";
import { fixture, page } from "./_availability-page.js";

describe("readAvailability — Meetup", () => {
  // 2026-10-09 batch: a ManageEngine Malaysia "Live Webinar" and an Indian AWS user
  // group reached slides. Meetup pages carry the structured attendance mode.
  it("Meetup: a structured online attendance mode is online, physical is open", () => {
    const online =
      '"eventType":"ONLINE" "eventAttendanceMode":"https://schema.org/OnlineEventAttendanceMode"';
    const physical =
      '"eventType":"PHYSICAL" "eventAttendanceMode":"https://schema.org/OfflineEventAttendanceMode"';
    expect(
      readAvailability("meetup", page("https://www.meetup.com/x/events/1/", online)).state,
    ).toBe("online");
    expect(
      readAvailability("meetup", page("https://www.meetup.com/x/events/2/", physical)).state,
    ).toBe("open");
  });

  // 2026-10-23 batch: a biweekly "Friday Dinner & Drinks | Expats Social"
  // was kept as "unreadable" in four posts; the event id 404s with Meetup's
  // own not-found route ("page":"/404") while the group's next sessions have
  // new ids — a deleted occurrence, not a transient error.
  it("Meetup: a 404 rendered by its /404 route is gone; a bare 404 stays unknown", () => {
    expect(
      readAvailability(
        "meetup",
        page(
          "https://www.meetup.com/x/events/316674380/",
          '<title>Bending Spoons</title><script>{"page":"/404","query":{}}</script>',
          404,
        ),
      ).state,
    ).toBe("gone");
    expect(
      readAvailability("meetup", page("https://www.meetup.com/x/events/1/", "", 404)).state,
    ).toBe("unknown");
  });

  // 2026-11-06 batch: alpine-trekkers-sg's "Looking for a travel Companion?
  // Post it here!" is a comment board whose date is rolled forward "to keep
  // the event alive" — not an event, and it reached friday-night.
  it("Meetup: a listing kept alive by rolling its date forward is gone", () => {
    const html =
      "However, since the Meetup site requires a date and time. We constantly have to update the date and time to keep the event alive.";
    const v = readAvailability("meetup", page("https://www.meetup.com/x/events/308540190/", html));
    expect(v).toEqual({ state: "gone", reason: "placeholder listing" });
  });

  // 2026-11-06 friday-night: project-100's "Men Don't Get It! - Ladies'
  // Night!" closed RSVPs on 11-04 16:00, two days before the post went out.
  it("Meetup: reads the structured RSVP close time", () => {
    const html =
      '"rsvpSettings":{"__typename":"RsvpOpenSettings","rsvpCloseTime":"2026-11-04T16:00:00+08:00"}';
    const v = readAvailability("meetup", page("https://www.meetup.com/x/events/316893954/", html));
    expect(v.state).toBe("open");
    expect(v.closesAt).toBe("2026-11-04T16:00:00+08:00");
  });

  // 2026-10-09 audit: a beach volleyball session (8 going, 4 waiting) led a reel.
  // People on the waitlist means the RSVP limit is reached.
  it("Meetup: a non-empty waitlist is full, an empty one is open", () => {
    const at = (n: number) =>
      `"eventType":"PHYSICAL" "waitingCount":{"__typename":"RsvpConnection","totalCount":${n}}`;
    expect(
      readAvailability("meetup", page("https://www.meetup.com/x/events/1/", at(4))).state,
    ).toBe("full");
    expect(
      readAvailability("meetup", page("https://www.meetup.com/x/events/2/", at(0))).state,
    ).toBe("open");
  });
});

// The 2026-11-15..21 batch: the instagram/tech designer found "Staying
// Relevant in the Age of AI" cancelled on Meetup after Phase A had kept it —
// Meetup still serves the cancelled event with HTTP 200, so neither the /404
// rule nor any seat rule saw it. Both pages fetched on 2026-11-13.
describe("readAvailability — Meetup, 2026-11-15 batch", () => {
  it("Meetup: the event's own structured CANCELLED status means gone", () => {
    const v = readAvailability(
      "meetup",
      page(
        "https://www.meetup.com/singapore-career-referral-network-by-upnexis/events/317175171/?utm_source=sgtoday",
        fixture("meetup-cancelled-317175171-2026-11-13.html"),
      ),
    );
    expect(v.state).toBe("gone");
    expect(v.reason).toBe("event cancelled");
  });

  it("Meetup: an ACTIVE event stays open", () => {
    const v = readAvailability(
      "meetup",
      page(
        "https://www.meetup.com/aws-sg/events/316829731/",
        fixture("meetup-active-316829731-2026-11-13.html"),
      ),
    );
    expect(v.state).toBe("open");
  });

  // The rule reads the status keyed to THIS page's event id: a cancelled
  // related or past event embedded in the page state must not drop it.
  it("Meetup: another event's CANCELLED status on the page does not count", () => {
    const html =
      '"eventUrl":"https://www.meetup.com/x/events/999/","status":"CANCELLED",' +
      '"eventUrl":"https://www.meetup.com/x/events/316829731/","status":"ACTIVE"';
    const v = readAvailability("meetup", page("https://www.meetup.com/x/events/316829731/", html));
    expect(v.state).not.toBe("gone");
  });
});

// The 2026-11-22..28 batch: the rednote/tech designer found "Hands-on with
// Foundry Agents and Foundry IQ" (Global AI Philippines) held at Microsoft
// Philippines, Makati. The row carries no venue, so phase-a's isNonSingapore
// (venue-only) could not see it; the page's JSON-LD Place names the country.
// Both pages fetched on 2026-11-20.
describe("readAvailability — Meetup, 2026-11-22 batch", () => {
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
