import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readAvailability, dropUnavailable, probeUrl, PROBED_SOURCES } from "../availability.js";

// The 2026-11-08..14 batch: designers found six picks a reader could not get
// into by the time the post went out. Every page below was fetched on
// 2026-11-06, the day Phase A ran.
const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): string =>
  readFileSync(join(HERE, "fixtures", "availability", name), "utf8");
const page = (url: string, html: string, status = 200) => ({ url, status, html });

const NPARKS = "https://www.nparks.gov.sg/visit/events/event-detail/";

describe("readAvailability — 2026-11-08 batch", () => {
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

  // 队长 YoungCaptain and Songs That Keep Us Together 3: the detail API's
  // Details tab reads "21 Aug 2026, 10am - 10 Nov 2026, 11.59pm" under
  // "Start Sales Date" — sales end four days before the show.
  it("SISTIC: the sales window's end becomes closesAt", () => {
    const v = readAvailability(
      "sistic",
      page("x", fixture("sistic-detail-sales-end-captain1126-2026-11-06.json")),
    );
    expect(v.state).toBe("open");
    expect(v.closesAt).toBe("2026-11-10T23:59:00+08:00");
  });

  // Only the LAST sale phase counts: keichan's presale ended 31 Jul but its
  // general sale runs "onwards"; sp1126's public sale has no end.
  it("SISTIC: a sale phase with no end after an ended presale is open-ended", () => {
    for (const name of [
      "sistic-detail-general-sale-onwards-keichan1126-2026-11-06.json",
      "sistic-detail-public-sales-open-sp1126-2026-11-06.json",
    ]) {
      const v = readAvailability("sistic", page("x", fixture(name)));
      expect(v.state, name).toBe("open");
      expect(v.closesAt, name).toBeUndefined();
    }
  });

  it("SISTIC: soldout_status 1 is full; an unreadable payload is unknown", () => {
    const json = JSON.parse(fixture("sistic-detail-sales-end-captain1126-2026-11-06.json"));
    expect(
      readAvailability("sistic", page("x", JSON.stringify({ ...json, soldout_status: 1 }))).state,
    ).toBe("full");
    expect(readAvailability("sistic", page("x", "<html>")).state).toBe("unknown");
  });

  it("SISTIC is probed through its detail API", () => {
    expect(PROBED_SOURCES.has("sistic")).toBe(true);
    expect(
      probeUrl("sistic", "https://www.sistic.com.sg/events/captain1126?utm_source=sgtoday"),
    ).toBe("https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code=captain1126");
    expect(probeUrl("nlb", "https://nlb.libcal.com/event/1?utm_source=sgtoday")).toBe(
      "https://nlb.libcal.com/event/1",
    );
  });

  // Singapore Writers Festival on the family post: "Suitable For: Adults,
  // Visitors with accessibility needs, Students and Educators, Young Adults".
  it("National Gallery: the 'Suitable For' line is read as audiences", () => {
    const url = "https://www.nationalgallery.sg/sg/en/talks/x.html";
    expect(
      readAvailability(
        "natgallery",
        page(url, fixture("natgallery-adults-only-swf-2026-11-06.html")),
      ).audiences,
    ).toEqual([
      "Adults",
      "Visitors with accessibility needs",
      "Students and Educators",
      "Young Adults",
    ]);
    expect(
      readAvailability(
        "natgallery",
        page(url, fixture("natgallery-families-storymakers-2026-11-06.html")),
      ).audiences,
    ).toEqual(["Families"]);
  });
});

describe("dropUnavailable — 2026-11-08 batch", () => {
  const read = (source: string, name: string) => readAvailability(source, page("x", fixture(name)));

  it("drops the four registration/sales-deadline picks before their posts", async () => {
    const pages: Record<string, () => ReturnType<typeof readAvailability>> = {
      festive: () => read("nparks", "nparks-form-deadline-festive-tree-2026-11-06.html"),
      captain: () => read("sistic", "sistic-detail-sales-end-captain1126-2026-11-06.json"),
      keichan: () =>
        read("sistic", "sistic-detail-general-sale-onwards-keichan1126-2026-11-06.json"),
    };
    const events = [
      { title: "Festive Tree", source: "nparks", source_url: "festive" },
      { title: "YoungCaptain", source: "sistic", source_url: "captain" },
      { title: "Keichan", source: "sistic", source_url: "keichan" },
    ];
    const v = await dropUnavailable(events, async (e) => pages[e.source_url](), {
      publishDate: "2026-11-13",
    });
    expect(v.kept.map((e) => e.title)).toEqual(["Keichan"]);
    expect(v.dropped.map((d) => d.title)).toEqual(["Festive Tree", "YoungCaptain"]);
  });

  it("family: a National Gallery event for adults only is dropped, Families kept", async () => {
    const pages: Record<string, string> = {
      swf: "natgallery-adults-only-swf-2026-11-06.html",
      sm: "natgallery-families-storymakers-2026-11-06.html",
    };
    const events = [
      { title: "Singapore Writers Festival 2026", source: "natgallery", source_url: "swf" },
      { title: "Gallery StoryMakers!", source: "natgallery", source_url: "sm" },
    ];
    const probe = async (e: { source_url: string }) => read("natgallery", pages[e.source_url]);
    const fam = await dropUnavailable(events, probe, { childAudience: true });
    expect(fam.kept.map((e) => e.title)).toEqual(["Gallery StoryMakers!"]);
    expect(fam.dropped.map((d) => [d.title, d.state])).toEqual([
      ["Singapore Writers Festival 2026", "adult"],
    ]);
    expect((await dropUnavailable(events, probe)).kept).toHaveLength(2);
  });
});
