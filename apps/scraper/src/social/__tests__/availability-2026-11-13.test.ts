import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readAvailability } from "../availability.js";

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
