import { describe, it, expect } from "vitest";
import { readAvailability } from "../../src/social/availability.js";
import { fixture, page } from "./_availability-page.js";

describe("readAvailability — NLB", () => {
  it("NLB: no seats left is full, a seat count is open", () => {
    expect(
      readAvailability(
        "nlb",
        page(
          "https://nlb.libcal.com/event/5973823",
          "Registration is required. There are no seats available but a waiting list is available.",
        ),
      ).state,
    ).toBe("full");
    expect(
      readAvailability(
        "nlb",
        page(
          "https://nlb.libcal.com/event/5975202",
          "Registration is required. There are 10 seats available.",
        ),
      ).state,
    ).toBe("open");
  });

  // 2026-10-09 batch: "Silver Explorer Project" was cancelled on 25 Sep, but
  // only on the libcal page — the listing API row (and so the DB description
  // `isCancelled` reads) never changed. Checked on 3 open pages: absent.
  it("NLB: the page's own cancellation notice means the event is gone", () => {
    const html =
      '<meta name="description" content="[Updated on 25 September 2026: This programme has been cancelled]. NOTE: You only need to register ONCE">';
    expect(readAvailability("nlb", page("https://nlb.libcal.com/event/5972263", html)).state).toBe(
      "gone",
    );
  });

  // 2026-10-17 batch: three Tamil Storytelling / MOLLY sessions carried
  // "Please note that this programme is cancelled." at the top of the page.
  // 5910401 (open) carries the standing disclaimer "In the event that this
  // programme is cancelled due to unforeseen circumstances" — not a notice.
  it("NLB: 'Please note that this programme is cancelled' is gone, the disclaimer is not", () => {
    expect(
      readAvailability(
        "nlb",
        page(
          "https://nlb.libcal.com/event/5867931",
          '"description":"Please note that this programme is cancelled.\\n\\nTamil Storytelling"',
        ),
      ).state,
    ).toBe("gone");
    expect(
      readAvailability(
        "nlb",
        page(
          "https://nlb.libcal.com/event/5972193",
          '"description":"[Please note that this programme is cancelled.]\\n\\nAbout the Event"',
        ),
      ).state,
    ).toBe("gone");
    expect(
      readAvailability(
        "nlb",
        page(
          "https://nlb.libcal.com/event/5910401",
          "<em><strong>In the event that&nbsp;this programme is cancelled due to unforeseen circumstances, information will be shared",
        ),
      ).state,
    ).toBe("open");
  });

  // 2026-10-09 audit: a Tampines storytime returned HTTP 400 in two Phase A
  // runs and was kept as "unreadable"; the body says "Event not found." —
  // libcal's answer for a deleted event, not a transient error.
  it("NLB: a 400 with 'Event not found' is gone; a bare 400 stays unknown", () => {
    expect(
      readAvailability(
        "nlb",
        page("https://nlb.libcal.com/event/5863211", "<h1>Event not found.</h1>", 400),
      ).state,
    ).toBe("gone");
    expect(readAvailability("nlb", page("https://nlb.libcal.com/event/1", "", 400)).state).toBe(
      "unknown",
    );
  });

  // 2026-10-23 batch: Tai Chi For Healthy Longevity (libcal 5977445) reached
  // week-preview; its page carries an alert "Registration has closed. (This
  // event has to be booked as part of a series)" — absent on open sessions.
  it("NLB: a 'Registration has closed' alert is full", () => {
    const html =
      '<div class="alert alert-warning">Registration has closed. (This event has to be booked as part of a series)</div>';
    expect(readAvailability("nlb", page("https://nlb.libcal.com/event/5977445", html)).state).toBe(
      "full",
    );
  });

  it("NLB: reads the structured audience list", () => {
    const html =
      'Registration is not required. <a href="/calendar/public?&t=g&cal%5B%5D=11498&audience%5B%5D=2274">Adults (36-49 yo)</a>, <a href="/calendar/public?&t=g&audience%5B%5D=2363">Young Adults (18-35 yo)</a>';
    expect(
      readAvailability("nlb", page("https://nlb.libcal.com/event/5975766", html)).audiences,
    ).toEqual(["Adults (36-49 yo)", "Young Adults (18-35 yo)"]);
  });

  // 2026-10-09 audit: a MakeIT 3D printing session with no waitlist shows
  // "Registrations are fully booked!" instead of the "no seats" line.
  it("NLB: 'Registrations are fully booked!' is full", () => {
    const html = '<div class="row" id="s-lc-event-reg-req-full"> Registrations are fully booked!';
    expect(readAvailability("nlb", page("https://nlb.libcal.com/event/5974704", html)).state).toBe(
      "full",
    );
  });

  it("NLB: a walk-in session with no seat line is open", () => {
    expect(
      readAvailability(
        "nlb",
        page("https://nlb.libcal.com/event/1", "Registration is not required."),
      ).state,
    ).toBe("open");
  });
});

// Pages fetched on 2026-11-06, the day Phase A ran for the 2026-11-08..14 batch.
describe("readAvailability — NLB, 2026-11-08 batch", () => {
  // From Paper to Procreate: libcal answers this deleted event with HTTP 200
  // and its "Whoops!" 404 page, not the 400 + "Event not found." shape.
  it("NLB: libcal's 200 'Whoops!' 404 page means the event is gone", () => {
    const v = readAvailability(
      "nlb",
      page(
        "https://nlb.libcal.com/event/5976465",
        fixture("nlb-whoops-404-5976465-2026-11-06.html"),
      ),
    );
    expect(v.state).toBe("gone");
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
