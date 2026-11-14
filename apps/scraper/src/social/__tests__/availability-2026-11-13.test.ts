import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readAvailability, dropUnavailable } from "../availability.js";

// The 2026-11-15..21 batch: the instagram/tech designer found "Staying
// Relevant in the Age of AI" cancelled on Meetup after Phase A had kept it —
// Meetup still serves the cancelled event with HTTP 200, so neither the /404
// rule nor any seat rule saw it. Both pages fetched on 2026-11-13.
const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): string =>
  readFileSync(join(HERE, "fixtures", "availability", name), "utf8");
const page = (url: string, html: string, status = 200) => ({ url, status, html });

describe("readAvailability — 2026-11-15 batch", () => {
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
      const v = await dropUnavailable([walk], probe, { publishDate });
      expect(v.kept, publishDate).toHaveLength(0);
      expect(v.dropped[0]?.state).toBe("full");
      expect(v.dropped[0]?.reason).toMatch(/registration closes 3 days before the event/);
    }
    // Published on the 17th, the walk is still open to sign-ups.
    expect((await dropUnavailable([walk], probe, { publishDate: "2026-11-17" })).kept).toHaveLength(
      1,
    );
  });

  it("an event with no start time keeps the relative deadline unread", async () => {
    const probe = async () => ({ state: "open" as const, reason: "", closesDaysBefore: 3 });
    const v = await dropUnavailable([{ title: "x", source: "nparks", source_url: RAIL }], probe, {
      publishDate: "2026-11-21",
    });
    expect(v.kept).toHaveLength(1);
  });
});
