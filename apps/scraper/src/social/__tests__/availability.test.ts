import { describe, it, expect, vi } from "vitest";
import { readAvailability, dropUnavailable } from "../availability.js";

// The 2026-10-04..09 batch selected 13 distinct events that were later dropped
// by hand; 10 were knowable from the source page at selection time: 7 NLB
// sessions with "no seats available", a sold-out Eventbrite audition, a full
// NParks Wader Watch and an NParks walk whose page had been taken down.
const page = (url: string, html: string, status = 200) => ({ url, status, html });

describe("readAvailability", () => {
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

  // Same batch: a ManageEngine Malaysia "Live Webinar" and an Indian AWS user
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

  // Same audit: a beach volleyball session (8 going, 4 waiting) led a reel.
  // People on the waitlist means the RSVP limit is reached.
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

  // Same batch: National Gallery's "Lim Tze Peng: A Singapore Story in Ink"
  // is shown at the Shanghai Art Museum; the row carries no venue, only the
  // page's JSON-LD names it.
  it("National Gallery: a JSON-LD location outside Singapore is gone", () => {
    const html = (name: string) =>
      `<script type="application/ld+json">{"@type":"ExhibitionEvent","location":{"@type":"Place","name":"${name}","address":{}}}</script>`;
    const url = "https://www.nationalgallery.sg/sg/en/exhibitions/x.html";
    expect(
      readAvailability(
        "natgallery",
        page(
          url,
          html(
            "Shanghai Art Museum, 161 Shangnan Road, Pudong New District, Shanghai, P. R. China",
          ),
        ),
      ),
    ).toEqual({
      state: "gone",
      reason:
        "overseas venue: Shanghai Art Museum, 161 Shangnan Road, Pudong New District, Shanghai, P. R. China",
    });
    expect(
      readAvailability("natgallery", page(url, html("National Gallery Singapore"))).state,
    ).toBe("open");
    expect(readAvailability("natgallery", page(url, "<html></html>")).state).toBe("open");
  });

  it("Luma: a page without the structured field is unknown", () => {
    expect(readAvailability("luma", page("https://luma.com/x", "<html></html>")).state).toBe(
      "unknown",
    );
  });

  it("any source: an HTTP error is unknown, never a verdict", () => {
    expect(readAvailability("nlb", page("https://nlb.libcal.com/event/1", "", 503)).state).toBe(
      "unknown",
    );
  });

  // Was SISTIC until the 2026-11-08 batch gave SISTIC a sales-end rule
  // (availability-2026-11-06.test.ts pins that); Esplanade has none.
  it("sources it has no rule for are open", () => {
    expect(readAvailability("esplanade", page("https://www.esplanade.com/x", "")).state).toBe(
      "open",
    );
  });
});

describe("dropUnavailable", () => {
  const ev = (title: string, source: string, source_url: string) => ({ title, source, source_url });

  it("drops full and gone events, keeps open ones", async () => {
    const verdicts: Record<string, "open" | "full" | "gone"> = {
      "https://a/1": "full",
      "https://a/2": "gone",
      "https://a/3": "open",
    };
    const { kept, dropped } = await dropUnavailable(
      [
        ev("Line Dance", "nlb", "https://a/1?utm=x"),
        ev("Walk", "nparks", "https://a/2"),
        ev("Board Games", "nlb", "https://a/3"),
      ],
      async (e) => ({ state: verdicts[e.source_url.split("?")[0]], reason: "test" }),
    );
    expect(kept.map((e) => e.title)).toEqual(["Board Games"]);
    expect(dropped.map((d) => [d.title, d.state])).toEqual([
      ["Line Dance", "full"],
      ["Walk", "gone"],
    ]);
  });

  it("drops an online event like a full one, and names the state", async () => {
    const { kept, dropped } = await dropUnavailable(
      [
        ev("SAFe POPM", "eventbrite", "https://e/1"),
        ev("Data Connect", "eventbrite", "https://e/2"),
      ],
      async (e) => ({
        state: e.source_url === "https://e/1" ? "online" : "open",
        reason: "test",
      }),
    );
    expect(kept.map((e) => e.title)).toEqual(["Data Connect"]);
    expect(dropped.map((d) => [d.title, d.state])).toEqual([["SAFe POPM", "online"]]);
  });

  // 2026-10-09 audit: a film screening (Adults / Young Adults), a Mandarin
  // singer-songwriter set (Adults / Teenagers) and a trivia night (Young
  // Adults) reached the family post through the "family" category.
  it("family: drops an NLB event whose audience has no child or family tier", async () => {
    const audiences: Record<string, string[]> = {
      "https://n/1": ["Adults (36-49 yo)", "Young Adults (18-35 yo)"],
      "https://n/2": ["Children (7-12 yo)", "Preschoolers (4-6 yo)"],
      "https://n/3": ["Adults (36-49 yo)", "Teenagers (13-17 yo)"],
      "https://n/4": [],
    };
    const probe = async (e: { source_url: string }) => ({
      state: "open" as const,
      reason: "",
      audiences: audiences[e.source_url],
    });
    const events = [
      ev("Film Screening", "nlb", "https://n/1"),
      ev("Storytime", "nlb", "https://n/2"),
      ev("Open Stage", "nlb", "https://n/3"),
      ev("No audience listed", "nlb", "https://n/4"),
    ];
    const family = await dropUnavailable(events, probe, { childAudience: true });
    expect(family.kept.map((e) => e.title)).toEqual(["Storytime", "No audience listed"]);
    expect(family.dropped.map((d) => [d.title, d.state])).toEqual([
      ["Film Screening", "adult"],
      ["Open Stage", "adult"],
    ]);
    // Other themes keep all four.
    expect((await dropUnavailable(events, probe)).kept).toHaveLength(4);
  });

  // 2026-11-06 batch: "Storytime at Choa Chu Kang Library" (Preschoolers,
  // Children, Parents) reached friday-night, an after-work theme.
  it("friday-night: drops an NLB event whose audience is only children and parents", async () => {
    const audiences: Record<string, string[]> = {
      "https://n/1": ["Children (7-12 yo)", "Parents", "Preschoolers (4-6 yo)"],
      "https://n/2": ["Adults (36-49 yo)", "Young Adults (18-35 yo)"],
      "https://n/3": ["Families", "Adults (36-49 yo)"],
      "https://n/4": [],
    };
    const probe = async (e: { source_url: string }) => ({
      state: "open" as const,
      reason: "",
      audiences: audiences[e.source_url],
    });
    const events = [
      ev("Storytime", "nlb", "https://n/1"),
      ev("Film Screening", "nlb", "https://n/2"),
      ev("Family Concert", "nlb", "https://n/3"),
      ev("No audience listed", "nlb", "https://n/4"),
    ];
    const night = await dropUnavailable(events, probe, { adultAudience: true });
    expect(night.kept.map((e) => e.title)).toEqual([
      "Film Screening",
      "Family Concert",
      "No audience listed",
    ]);
    expect(night.dropped.map((d) => [d.title, d.state])).toEqual([["Storytime", "children"]]);
    expect((await dropUnavailable(events, probe)).kept).toHaveLength(4);
  });

  it("drops an event whose registration closes before the publish date", async () => {
    const closes: Record<string, string | undefined> = {
      "https://m/1": "2026-11-04T16:00:00+08:00",
      "https://m/2": "2026-11-06T18:00:00+08:00",
      "https://m/3": undefined,
    };
    const probe = async (e: { source_url: string }) => ({
      state: "open" as const,
      reason: "",
      closesAt: closes[e.source_url],
    });
    const events = [
      ev("Closed Wednesday", "meetup", "https://m/1"),
      ev("Closes Friday evening", "meetup", "https://m/2"),
      ev("No close time", "meetup", "https://m/3"),
    ];
    const v = await dropUnavailable(events, probe, { publishDate: "2026-11-06" });
    expect(v.kept.map((e) => e.title)).toEqual(["Closes Friday evening", "No close time"]);
    expect(v.dropped).toEqual([
      {
        title: "Closed Wednesday",
        state: "full",
        reason: "registration closes 2026-11-04T16:00:00+08:00, before the post",
      },
    ]);
    expect((await dropUnavailable(events, probe)).kept).toHaveLength(3);
  });

  // A failed lookup must not silently shrink the post — keep it and report it.
  it("keeps an event whose page cannot be read, and reports it", async () => {
    const { kept, unknown } = await dropUnavailable([ev("Gig", "nlb", "https://a/9")], async () => {
      throw new Error("timeout");
    });
    expect(kept).toHaveLength(1);
    expect(unknown).toEqual([{ title: "Gig", reason: "timeout" }]);
  });

  it("only probes sources it has a rule for", async () => {
    const probe = vi.fn(async () => ({ state: "open" as const, reason: "" }));
    await dropUnavailable(
      [ev("Concert", "esplanade", "https://s/1"), ev("Talk", "nlb", "https://n/1")],
      probe,
    );
    expect(probe).toHaveBeenCalledTimes(1);
  });
});
