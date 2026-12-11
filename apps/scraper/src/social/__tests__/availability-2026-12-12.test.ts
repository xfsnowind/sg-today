import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readAvailability, dropUnavailable } from "../availability.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): string =>
  readFileSync(join(HERE, "fixtures", "availability", name), "utf8");
const page = (url: string, html: string, status = 200) => ({ url, status, html });

// 2026-12-13..19 batch: "Physical AI Hackathon by Hebbian Robotics & OpenAI"
// (Sun 20 Dec) reached the Tue 15 Dec tech post with
// `"registration_availability":"open"` while the copy's first line reads
// "Sign-up deadline: December 13" — closed for every reader of the post.
// Luma has no structured field for it. Fetched 2026-12-12.
describe("Luma — 'Sign-up deadline: <Month> <day>' in the copy", () => {
  const url = "https://luma.com/8lkh4gy4";

  it("reads the deadline, taking the year from the event's startDate", () => {
    const v = readAvailability(
      "luma",
      page(url, fixture("luma-physical-ai-hackathon-signup-deadline-2026-12-12.html")),
    );
    expect(v.state).toBe("open");
    expect(v.closesAt).toBe("2026-12-13T23:59:59+08:00");
  });

  it("drops the event from a post published after the deadline", async () => {
    const html = fixture("luma-physical-ai-hackathon-signup-deadline-2026-12-12.html");
    const { kept, dropped } = await dropUnavailable(
      [{ source: "luma", source_url: url, start_time: "2026-12-20T01:00:00+00:00", title: "x" }],
      async () => readAvailability("luma", page(url, html)),
      { publishDate: "2026-12-15" },
    );
    expect(kept).toHaveLength(0);
    expect(dropped[0]?.reason).toMatch(/before the post/);
  });

  it("puts a deadline in a month after the event's into the year before", () => {
    const v = readAvailability(
      "luma",
      page(
        url,
        '"registration_availability":"open","startDate":"2027-01-05T19:00:00.000+08:00" <p>Registration deadline: December 30</p>',
      ),
    );
    expect(v.closesAt).toBe("2026-12-30T23:59:59+08:00");
  });

  it("ignores other deadlines in the copy (a submission deadline is not sign-up)", () => {
    const v = readAvailability(
      "luma",
      page(
        url,
        '"registration_availability":"open","startDate":"2026-12-20T09:00:00.000+08:00" <p>5:00 PM: Submission deadline (hard stop)</p>',
      ),
    );
    expect(v.state).toBe("open");
    expect(v.closesAt).toBeUndefined();
  });
});

// Same batch: "HFPG '27 Learning Journey: Care Corner" and "… The Straits
// Times" (Mon 14 Dec) reached next-week with `"registration_availability":
// "open"` while the copy's first line reads "[Closed event (OGP + partners).
// Approval required.]" — Hack for Public Good participants only, not open to
// a reader of the post. Fetched 2026-12-12.
describe("Luma — '[Closed event …]' in the copy", () => {
  it.each([
    ["https://luma.com/kwsakwek", "luma-hfpg-care-corner-closed-event-2026-12-12.html"],
    ["https://luma.com/iruree60", "luma-hfpg-straits-times-closed-event-2026-12-12.html"],
  ])("%s is closed to the public", (url, file) => {
    const v = readAvailability("luma", page(url, fixture(file)));
    expect(v.state).toBe("full");
    expect(v.reason).toMatch(/closed event/i);
  });

  it("an open event that merely mentions a closed one stays open", () => {
    const v = readAvailability(
      "luma",
      page(
        "https://luma.com/x",
        '"registration_availability":"open" <p>Last month\'s session was a closed event for members; this one is open to all.</p>',
      ),
    );
    expect(v.state).toBe("open");
  });
});

// Same batch: "Bridges to Flourishing (Youth)" (Brahm Centre, paid) reached the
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
