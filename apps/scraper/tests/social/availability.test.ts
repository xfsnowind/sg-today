import { describe, it, expect, vi } from "vitest";
import { readAvailability, dropUnavailable } from "../../src/social/availability.js";
import { sgtMidnightMs } from "../../src/lib/dates/sgt-time.js";
import { fixture, page } from "./_availability-page.js";

// The 2026-10-04..09 batch selected 13 distinct events that were later dropped
// by hand; 10 were knowable from the source page at selection time: 7 NLB
// sessions with "no seats available", a sold-out Eventbrite audition, a full
// NParks Wader Watch and an NParks walk whose page had been taken down.
//
// What each source's page says is tested in availability-{source}.test.ts.

describe("readAvailability", () => {
  it("any source: an HTTP error is unknown, never a verdict", () => {
    expect(readAvailability("nlb", page("https://nlb.libcal.com/event/1", "", 503)).state).toBe(
      "unknown",
    );
  });

  // Was SISTIC until the 2026-11-08 batch gave SISTIC a sales-end rule
  // (availability-sistic.test.ts pins that); Esplanade has none.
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
    const family = await dropUnavailable(events, probe, { readers: "families" });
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
    const night = await dropUnavailable(events, probe, { readers: "adults" });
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
    const v = await dropUnavailable(events, probe, { postAt: sgtMidnightMs("2026-11-06") });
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
      postAt: sgtMidnightMs("2026-11-13"),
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
    const fam = await dropUnavailable(events, probe, { readers: "families" });
    expect(fam.kept.map((e) => e.title)).toEqual(["Gallery StoryMakers!"]);
    expect(fam.dropped.map((d) => [d.title, d.state])).toEqual([
      ["Singapore Writers Festival 2026", "adult"],
    ]);
    expect((await dropUnavailable(events, probe)).kept).toHaveLength(2);
  });
});
