import { describe, it, expect } from "vitest";
import { readAvailability, dropUnavailable } from "../../src/social/availability.js";
import { sgtMidnightMs } from "../../src/lib/dates/sgt-time.js";
import { fixture, page } from "./_availability-page.js";

describe("readAvailability — Luma", () => {
  // 2026-12-05 batch: "Singapore AI & Robotics Demo Night (Dec 2026)" was kept
  // as "unreadable — HTTP 404" in next-week and tech; luma.com answers a
  // deleted event with 404 + its "Page Not Found · Luma" page and
  // pageProps.status 404 — a taken-down listing, not a transient error.
  it("Luma: a 404 rendered as its Page Not Found page is gone; a bare 404 stays unknown", () => {
    expect(
      readAvailability(
        "luma",
        page(
          "https://luma.com/iue679ne",
          '<title data-next-head="">Page Not Found · Luma</title><h1>404 · Page Not Found</h1><script>{"pageProps":{"status":404},"page":"/[...url]"}</script>',
          404,
        ),
      ).state,
    ).toBe("gone");
    expect(readAvailability("luma", page("https://luma.com/x", "", 404)).state).toBe("unknown");
  });

  // The 2026-10-17 batch put luma.com/dwjl9h16 (Quandora masterclass) on both
  // next-week posts while its page said "Registration Closed". The structured
  // field is per event: the four other Luma picks that day read "open".
  it("Luma: registration_availability sold-out is full, open is open", () => {
    expect(
      readAvailability(
        "luma",
        page(
          "https://luma.com/dwjl9h16",
          '"waitlist_status":"disabled","registration_availability":"sold-out","sold_out":false',
        ),
      ),
    ).toEqual({ state: "full", reason: "registration_availability sold-out" });
    expect(
      readAvailability(
        "luma",
        page("https://luma.com/fe25l2au", '"registration_availability":"open"'),
      ).state,
    ).toBe("open");
  });

  // 2026-11-01 next-week: "WALK IT OUT" (luma dot5y9je) read
  // registration_availability "waitlist" — sold out, only a waitlist left.
  it("Luma: registration_availability waitlist is full", () => {
    const v = readAvailability(
      "luma",
      page("https://luma.com/dot5y9je", '"registration_availability":"waitlist","sold_out":true'),
    );
    expect(v).toEqual({ state: "full", reason: "registration_availability waitlist" });
  });

  it("Luma: a page without the structured field is unknown", () => {
    expect(readAvailability("luma", page("https://luma.com/x", "<html></html>")).state).toBe(
      "unknown",
    );
  });
});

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
      { postAt: sgtMidnightMs("2026-12-15") },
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
