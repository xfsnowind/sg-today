import { describe, it, expect } from "vitest";
import {
  DROPPED_FB_GROUPS,
  FB_GROUPS,
  areaOf,
  droppedByUrl,
  groupByUrl,
  groupLink,
  postByError,
  postDate,
  scopeOf,
  WEEK_LISTS_FROM,
  fridayOfWeek,
  weekDir,
  weekTag,
} from "../../src/social/fb-groups.js";

const bySlug = (slug: string) => FB_GROUPS.find((g) => g.slug === slug)!;

describe("FB_GROUPS", () => {
  it("has unique slugs, numbers, urls and UTM campaigns", () => {
    const uniq = (xs: unknown[]) => new Set(xs).size === xs.length;
    expect(uniq(FB_GROUPS.map((g) => g.slug))).toBe(true);
    expect(uniq(FB_GROUPS.map((g) => g.n))).toBe(true);
    expect(uniq(FB_GROUPS.map((g) => g.url))).toBe(true);
    expect(uniq(FB_GROUPS.flatMap((g) => g.link?.campaign ?? []))).toBe(true);
  });

  // An empty or odd campaign makes the group's traffic invisible in GA4.
  it("gives every link a UTM campaign", () => {
    for (const g of FB_GROUPS) if (g.link) expect(g.link.campaign, g.slug).toMatch(/^[a-z0-9-]+$/);
  });

  // Added 2026-11-02 after the Page joined them; rules read that day.
  it("lists the groups the Page joined", () => {
    expect(FB_GROUPS.map((g) => g.slug)).toEqual([
      "all-about-singapore-events",
      "sengkang-punggol-neighbours",
      "great-activities-for-kids",
      "kids-family-events-sg",
      "sg-parents-primary",
      "our-tampines-hub",
      "singapore-events",
      // Added 2026-11-30: theme groups beyond kids; rules read that day.
      "all-about-singapore-arts",
      "all-about-singapore-fitness",
      "all-about-singapore-eat-drink",
    ]);
  });

  // `n` names the week's files (`8-sg-kids-activities.md`), so a dropped
  // group leaves its number unused rather than renumbering every later group
  // and breaking the comparison with last week's files.
  it("keeps group numbers unique and ascending, with gaps where a group was dropped", () => {
    const ns = FB_GROUPS.map((g) => g.n);
    expect(ns).toEqual([...ns].sort((a, b) => a - b));
    expect(new Set(ns).size).toBe(ns.length);
    for (const gone of [2, 4, 6, 8, 9, 12, 17]) expect(ns).not.toContain(gone);
  });

  // Owner, 2026-12-01: a group the Page cannot post in yet — join questions,
  // a participant review, a Join click that did not register — is dropped,
  // not kept on hold. Dropped: Singapore Kid's Activities (review pending,
  // nothing ever published), All About Singapore - Nightlife, Live Music Singapore and
  // Support Singapore Music! (Join did not register), Arts SG (participant
  // question; and its once-per-event rule is about promoting events, while
  // these posts exist to bring readers to sgtoday.sg).
  it("registers only groups the Page can post in now", () => {
    for (const g of FB_GROUPS) expect(g).not.toHaveProperty("pending");
    for (const slug of [
      "sg-kids-activities",
      "all-about-singapore-nightlife",
      "arts-sg",
      "live-music-singapore",
      "support-singapore-music",
      // 2026-12-05: its post of 2 Dec stopped at a "Participation review"
      // (membership questions) before the composer.
      "weekend-activities-kids-sg",
      // 2026-12-10: its admins declined both posts the Page made (3 and 10 Dec).
      "sg-party-nightlife-guide",
    ])
      expect(
        FB_GROUPS.find((g) => g.slug === slug),
        slug,
      ).toBeUndefined();
  });

  // The dropped groups stay on record so they are never proposed again, and
  // so the posts already made to #8 still read as history, not as errors.
  // Weekend Activities for Kids Singapore was dropped as pending on 2026-12-01,
  // then found Joined with no questions left, and restored the same day.
  // Kidlander (#6) was dropped that day too: its admins published 1 of the
  // Page's last ~4 posts and left the rest pending past their weekend.
  it("records every dropped group, none of them still registered", () => {
    expect(DROPPED_FB_GROUPS.map((d) => d.url).sort()).toEqual(
      [
        "https://www.facebook.com/groups/1883320831986978/",
        "https://www.facebook.com/groups/allaboutsingaporeNightlife/",
        "https://www.facebook.com/groups/4814476811/",
        "https://www.facebook.com/groups/653871925055848/",
        "https://www.facebook.com/groups/18722368616/",
        "https://www.facebook.com/groups/1433831023313533/",
        "https://www.facebook.com/groups/7285207784839285/",
        "https://www.facebook.com/groups/696956841181702/",
        "https://www.facebook.com/groups/SGfamilyfun/",
        "https://www.facebook.com/groups/WeekendActivitiesforKidsSG/",
        "https://www.facebook.com/groups/327614342839/",
      ].sort(),
    );
    for (const d of DROPPED_FB_GROUPS) {
      expect(groupByUrl(d.url), d.url).toBeUndefined();
      expect(["2026-12-01", "2026-12-05", "2026-12-10"]).toContain(d.dropped);
      expect(d.why.length).toBeGreaterThan(10);
    }
    expect(droppedByUrl("https://www.facebook.com/groups/1883320831986978")?.name).toBe(
      "Singapore Kid's Activities",
    );
    expect(droppedByUrl(bySlug("great-activities-for-kids").url)).toBeUndefined();
  });

  // 2026-11-30: a theme group's link opens that theme's weekend page, not the
  // generic one — a nightlife reader who lands on kids' workshops bounces.
  it("sends each theme group to its category's weekend page", () => {
    const landingFor = {
      events: ["weekend", "week"],
      neighbourhood: ["weekend", "week"],
      kids: ["weekend/family", "week/family"],
      nightlife: ["weekend/music"],
      arts: ["weekend/arts"],
      fitness: ["weekend/sports"],
      food: ["weekend/food"],
    };
    for (const g of FB_GROUPS) expect(landingFor[g.audience]).toContain(g.link?.landing);
    expect(groupLink(bySlug("all-about-singapore-arts"), "2026-12-04")).toBe(
      "https://sgtoday.sg/events/weekend/arts?utm_source=facebook&utm_medium=group&utm_campaign=allabout-arts&utm_content=2026-12-w1",
    );
  });

  // The All About Singapore network runs #1 and four theme groups under one
  // rule: "To post about it again … leave 10+ days, and genuinely rewrite it",
  // and a ban in one of its groups is a ban in all of them.
  it("applies the All About network's 10-day repost gap to every group it runs", () => {
    const network = FB_GROUPS.filter((g) => g.slug.startsWith("all-about-singapore-"));
    expect(network.map((g) => g.slug)).toHaveLength(4);
    for (const g of network) expect(g.repostGapDays).toBe(10);
  });

  // The theme groups in the network share members with #1, so the lint compares
  // their posts with #1's (near-duplicate).
  it("checks each network theme group against #1", () => {
    const events = bySlug("all-about-singapore-events").sharesMembersWith;
    expect([...events].sort()).toEqual(
      [
        "all-about-singapore-arts",
        "all-about-singapore-fitness",
        "all-about-singapore-eat-drink",
      ].sort(),
    );
  });

  // Owner, 2026-12-01: the posts are there to bring readers to sgtoday.sg, so
  // a group whose rules ban the link is not worth a post (#2 and #12 were
  // dropped for it).
  it("lets every group's post link to the site", () => {
    for (const g of FB_GROUPS) {
      expect(groupLink(g, "2026-12-04"), g.slug).toMatch(/^https:\/\/sgtoday\.sg\/events\/weekend/);
      expect(groupLink(g, "2026-12-11"), g.slug).toMatch(
        /^https:\/\/sgtoday\.sg\/events\/(weekend|week)[/?]/,
      );
    }
  });

  it("lists only east venues for Our Tampines Hub", () => {
    expect(bySlug("our-tampines-hub").area).toBe("east");
  });

  // Owner, 2026-11-03: posts are English only, so there is no per-group language.
  it("has no bilingual group", () => {
    for (const g of FB_GROUPS) expect(g).not.toHaveProperty("language");
  });

  // Owner, 2026-12-01: the posts are there for site traffic, not for one
  // weekend's events, so groups that can carry it post a list of the whole
  // week on Monday or Tuesday, linking to the week page. The rest keep the
  // weekend list Wednesday to Saturday: the All About network reviews every
  // post by hand with no fixed wait and needs a 10-day gap, so a Monday list
  // could surface midweek (#9 and #17, which approved posts, were dropped).
  it("posts a week list on Monday or Tuesday, and a weekend list Wednesday to Saturday", () => {
    for (const g of FB_GROUPS) expect(g.link?.landing.split("/")[0], g.slug).toBe(scopeOf(g));
    expect(FB_GROUPS.filter((g) => scopeOf(g) === "week").map((g) => g.slug)).toEqual([
      "sengkang-punggol-neighbours",
      "sg-parents-primary",
      "our-tampines-hub",
      "singapore-events",
    ]);
  });

  it("keeps the week list to groups that post at once and have no repost gap", () => {
    for (const g of FB_GROUPS.filter((x) => scopeOf(x) === "week")) {
      expect(g.repostGapDays, g.slug).toBeNull();
      expect(g.slot.time, g.slug).not.toMatch(/approval/i);
    }
  });

  // The week lists start with the week of Mon 7 Dec. The posts these groups
  // made before it were weekend lists linking to the weekend page, and the
  // lint still checks them against that link.
  it("links a week group to the week page from WEEK_LISTS_FROM, and to the weekend page before", () => {
    expect(WEEK_LISTS_FROM).toBe("2026-12-11");
    expect(groupLink(bySlug("singapore-events"), "2026-12-04")).toBe(
      "https://sgtoday.sg/events/weekend?utm_source=facebook&utm_medium=group&utm_campaign=sg-events&utm_content=2026-12-w1",
    );
    expect(groupLink(bySlug("singapore-events"), "2026-12-11")).toBe(
      "https://sgtoday.sg/events/week?utm_source=facebook&utm_medium=group&utm_campaign=sg-events&utm_content=2026-12-w2",
    );
    expect(groupLink(bySlug("sg-parents-primary"), "2026-12-04")).toContain(
      "/events/weekend/family?",
    );
    expect(groupLink(bySlug("sg-parents-primary"), "2026-12-11")).toContain("/events/week/family?");
    expect(groupLink(bySlug("great-activities-for-kids"), "2026-12-11")).toContain(
      "/events/weekend/family?",
    );
  });

  // Mon 2 / Tue 2 / Wed 3 / Thu 3 / Fri 2: before 2026-12-01 the groups went
  // Wed 4 / Thu 6 / Fri 3, with nothing on Monday or Tuesday.
  it("spreads the posts Monday to Friday", () => {
    const perDay: Record<string, number> = {};
    for (const g of FB_GROUPS) perDay[g.slot.day] = (perDay[g.slot.day] ?? 0) + 1;
    // Wednesday lost #9 on 2026-12-05 (dropped: participation review), and
    // Thursday #17 on 2026-12-10 (dropped: its admins declined both posts).
    // 2026-12-15: #16 (Thu) and #15 (Fri) moved to Wednesday with the rest
    // of the All About network.
    expect(perDay).toEqual({ mon: 2, tue: 2, wed: 4, thu: 1, fri: 1 });
  });

  // The All About network's rules, re-read 2026-12-15 (expatsg.com/rules):
  // "For events, send it in days or weeks before, never hours before", and
  // "On a Friday evening it waits behind a few hundred others". #16 (Thu
  // 3 Dec) and #15 (Fri 4 Dec) were still pending on 10 Dec, after their
  // weekend.
  it("posts the All About network's weekend lists on Wednesday, due by Thursday", () => {
    const network = FB_GROUPS.filter((g) => g.repostGapDays);
    expect(network.map((g) => g.slug)).toEqual([
      "all-about-singapore-events",
      "all-about-singapore-arts",
      "all-about-singapore-fitness",
      "all-about-singapore-eat-drink",
    ]);
    for (const g of network) expect(g.slot.day, g.slug).toBe("wed");
    for (const g of FB_GROUPS)
      expect(g.postBy ?? null, g.slug).toBe(g.repostGapDays ? "thu" : null);
  });

  // One day carrying most of the posts reads as a Page blasting the same list
  // around.
  it("spreads the groups so no posting day carries more than six", () => {
    const perDay = new Map<string, number>();
    for (const g of FB_GROUPS) perDay.set(g.slot.day, (perDay.get(g.slot.day) ?? 0) + 1);
    for (const [day, n] of perDay) expect(n, day).toBeLessThanOrEqual(7);
    const automated = new Map<string, number>();
    for (const g of FB_GROUPS.filter((x) => !x.manual))
      automated.set(g.slot.day, (automated.get(g.slot.day) ?? 0) + 1);
    for (const [day, n] of automated) expect(n, day).toBeLessThanOrEqual(6);
  });

  it("gives every neighbourhood group an area and no other group one", () => {
    for (const g of FB_GROUPS) expect(g.area !== null).toBe(g.audience === "neighbourhood");
  });

  it("points sharesMembersWith at real groups, both ways", () => {
    for (const g of FB_GROUPS)
      for (const s of g.sharesMembersWith) expect(bySlug(s).sharesMembersWith).toContain(g.slug);
  });
});

describe("weekTag / weekDir", () => {
  // Week 1 (Fri 23 Oct) shipped as 2026-10-w4 and week 2 (Fri 30 Oct) as
  // 2026-10-w5; GA4 compares weeks by this string, so it must not drift.
  it("numbers the weekend by its Friday's week of the month", () => {
    expect(weekTag("2026-10-23")).toBe("2026-10-w4");
    expect(weekTag("2026-10-30")).toBe("2026-10-w5");
    expect(weekTag("2026-11-06")).toBe("2026-11-w1");
  });

  it("files the week under its Monday", () => {
    expect(weekDir("2026-10-23")).toBe("2026-10-19");
    expect(weekDir("2026-10-30")).toBe("2026-10-26");
  });

  it("reads the Friday back from the folder name, across a month and a year end", () => {
    expect(fridayOfWeek("2026-10-26")).toBe("2026-10-30");
    expect(fridayOfWeek("2026-11-30")).toBe("2026-12-04");
    expect(fridayOfWeek("2026-12-28")).toBe("2027-01-01");
  });

  // #529: a post whose folder has another name comes from a copy.
  it.each(["notes", "2026-12-14 copy", "2026-12", "2026-12-15", "2026-13-01"])(
    "refuses a folder named %j: that is not the date of a Monday",
    (name) => {
      expect(() => fridayOfWeek(name)).toThrow(name);
    },
  );

  it("refuses a date that is not a Friday", () => {
    expect(() => weekTag("2026-10-31")).toThrow(/Friday/);
  });
});

describe("groupLink", () => {
  it("builds the landing URL with the group's campaign and the week tag", () => {
    expect(groupLink(bySlug("sengkang-punggol-neighbours"), "2026-10-30")).toBe(
      "https://sgtoday.sg/events/weekend?utm_source=facebook&utm_medium=group&utm_campaign=sk-pg-neighbours&utm_content=2026-10-w5",
    );
    expect(groupLink(bySlug("great-activities-for-kids"), "2026-10-30")).toContain(
      "/events/weekend/family?",
    );
  });

  // No registered group bans links any more; the rule stays for a future one.
  it("is null for a group whose rules ban links", () => {
    const noLink = { ...bySlug("great-activities-for-kids"), link: null };
    expect(groupLink(noLink, "2026-10-30")).toBeNull();
  });
});

describe("postDate", () => {
  it("is the group's slot weekday in the week of the weekend", () => {
    expect(postDate(bySlug("great-activities-for-kids"), "2026-10-30")).toBe("2026-10-29");
    expect(postDate(bySlug("kids-family-events-sg"), "2026-10-30")).toBe("2026-10-30");
  });

  // The week folder is named by its Monday, so a Monday post goes up on it.
  it("puts the week lists on the week's Monday and Tuesday", () => {
    expect(postDate(bySlug("singapore-events"), "2026-12-11")).toBe("2026-12-07");
    expect(postDate(bySlug("sg-parents-primary"), "2026-12-11")).toBe("2026-12-07");
    expect(postDate(bySlug("sengkang-punggol-neighbours"), "2026-12-11")).toBe("2026-12-08");
    expect(postDate(bySlug("our-tampines-hub"), "2026-12-11")).toBe("2026-12-08");
  });

  // All About Singapore - Events: a repost needs 10+ days. Posted Mon 30 Nov,
  // the Wednesday slot (9 Dec) is too early and Thu 10 Dec is the first day.
  it("moves past the slot when the repost gap since the last post has not passed", () => {
    const g = bySlug("all-about-singapore-events");
    expect(postDate(g, "2026-10-30")).toBe("2026-10-28");
    expect(postDate(g, "2026-12-11", "2026-11-30")).toBe("2026-12-10");
  });

  // Until 2026-12-15 the gap could push a network list to Saturday: posted
  // Wed 21 Oct, #1 went up Sat 31 Oct, and posted Wed 2 Dec, Sat 12 Dec —
  // hours before the weekend it listed, which the network's rules now rule
  // out ("never hours before"). Its weekend lists are due by Thursday
  // (`postBy`), so such a week is skipped.
  it("skips a network group's week when the gap runs past Thursday", () => {
    const g = bySlug("all-about-singapore-events");
    expect(postDate(g, "2026-10-30", "2026-10-21")).toBeNull();
    expect(postDate(g, "2026-12-11", "2026-12-02")).toBeNull();
    expect(postDate(g, "2026-12-18", "2026-12-02")).toBe("2026-12-16");
  });

  it("is null when the gap ends after the weekend's Saturday, so the group sits the week out", () => {
    const g = bySlug("all-about-singapore-events");
    expect(postDate(g, "2026-11-06", "2026-10-31")).toBeNull();
    expect(postDate(g, "2026-11-13", "2026-10-31")).toBe("2026-11-11");
  });
});

// `--arm` reads the `- Post on:` line a person wrote, which postDate never saw.
describe("postByError", () => {
  it("refuses a network post dated after Thursday of its weekend", () => {
    const g = bySlug("all-about-singapore-fitness");
    const err = postByError(g, "2026-12-18", "2026-12-18");
    expect(err).toMatch(/^post-by: all-about-singapore-fitness/);
    expect(err).toContain("by Thu 17 Dec");
    expect(postByError(g, "2026-12-19", "2026-12-18")).not.toBeNull();
    expect(postByError(g, "2026-12-17", "2026-12-18")).toBeNull();
    expect(postByError(g, "2026-12-16", "2026-12-18")).toBeNull();
  });

  it("passes a group with no deadline", () => {
    expect(postByError(bySlug("kids-family-events-sg"), "2026-12-18", "2026-12-18")).toBeNull();
  });
});

describe("areaOf", () => {
  it("tags Northeast venues", () => {
    expect(areaOf("Punggol Library")).toBe("northeast");
    expect(areaOf("One Punggol, Level 1 Celebration Square")).toBe("northeast");
    expect(areaOf("457A Sengkang West Rd #01-352")).toBe("northeast");
    expect(areaOf("Punggol CC, 3 Hougang Ave 6")).toBe("northeast");
    expect(areaOf("Serangoon Library")).toBe("northeast");
  });

  // Serangoon Road runs through Little India, nowhere near the Northeast groups.
  it("does not tag Serangoon Road or venues elsewhere", () => {
    expect(areaOf("Indian Heritage Centre, 5 Campbell Lane off Serangoon Road")).toBeNull();
    expect(areaOf("Esplanade Theatre")).toBeNull();
    expect(areaOf("")).toBeNull();
  });

  it("tags east venues", () => {
    expect(areaOf("Our Tampines Hub, 1 Tampines Walk")).toBe("east");
    expect(areaOf("Tampines Regional Library")).toBe("east");
    expect(areaOf("Pasir Ris Park")).toBe("east");
    expect(areaOf("Bedok Public Library")).toBe("east");
    expect(areaOf("Simei CC")).toBe("east");
  });

  // Changi Airport is a tourist venue, not a Tampines resident's weekend.
  it("does not tag Changi Airport or East Coast Park as the estate", () => {
    expect(areaOf("Jewel Changi Airport")).toBeNull();
    expect(areaOf("East Coast Park")).toBeNull();
  });

  // onePA names a place as "<where> (<the club or network that runs it>)" (#900).
  it("reads where the event is, not who runs it", () => {
    expect(
      areaOf(
        "Open space infront of blk 742/744 Bedok reservoir road (Bedok Reservoir-Punggol Rise RN)",
      ),
    ).toBe("east");
    expect(areaOf("Open Field next to Blk 716 Bedok Reservoir Road (Punggol CC)")).toBe("east");
    expect(areaOf("PAssionWave Bedok Reservoir (Punggol CC)")).toBe("east");
    expect(areaOf("Blk 537 Hougang St 52 N5 Marquee (Ang Mo Kio-Hougang Angsana RN)")).toBe(
      "northeast",
    );
  });

  // "Bedok Reservoir-Punggol" is a division with two parts. onePA gives the
  // address of each network: Garden and Rise are in Bedok (470719, 470707), the
  // others in Hougang (Heights 530422, Crest 530521, Harmony 530415, Park Crescent 537475).
  it("knows on which side of its division a Bedok Reservoir-Punggol network is", () => {
    expect(areaOf("Bedok Reservoir-Punggol Garden RN")).toBe("east");
    expect(areaOf("Bedok Reservoir-Punggol Rise RN")).toBe("east");
    expect(areaOf("719 Community Garden (Bedok Reservoir-Punggol Garden RN)")).toBe("east");
    for (const name of ["Heights", "Crest", "Harmony", "Park Crescent"])
      expect(areaOf(`Bedok Reservoir-Punggol ${name} RN`), name).toBe("northeast");
    expect(areaOf("BRP Park Crescent RN (Bedok Reservoir-Punggol Park Crescent RN)")).toBe(
      "northeast",
    );
  });

  it("knows the initials of an organiser as its own ground", () => {
    expect(areaOf("152C BSHRN (Bedok South Horizon RN)")).toBe("east");
    expect(areaOf("BSH RN Centre (Bedok South Horizon RN)")).toBe("east");
  });

  it("does not take the area of the organiser for a place elsewhere", () => {
    expect(areaOf("F1 pit (Bedok Reservoir-Punggol Vale RN)")).toBeNull();
    expect(areaOf("20 Ghim Moh Road Market & Food Centre (Punggol Seaview RN)")).toBeNull();
    expect(areaOf("51 Jalan Lekar Singapore 698946 (Bedok CC)")).toBeNull();
  });

  // A court or a room with no name is on the organiser's own ground.
  it("takes the area of the organiser when the place is only a room, a court or a block", () => {
    expect(areaOf("BBQ Pit A and B (Location) (Fernvale Zone H RN)")).toBe("northeast");
    expect(areaOf("Studio A (Tampines West CC)")).toBe("east");
    expect(areaOf("Blk 757 RN Centre Karaoke Room (Pasir Ris Zone 2 RN)")).toBe("east");
    expect(areaOf("Hardcourt in front of Blk 268B (Bedok Reservoir-Punggol Rise RN)")).toBe("east");
  });

  it("takes the area of the organiser when the place carries its name", () => {
    expect(areaOf("Greenverge Residents Network Centre (Tampines Greenverge RN)")).toBe("east");
    expect(areaOf("Ixora Residents' Committee Centre (Bedok Ixora RC)")).toBe("east");
    expect(areaOf("Parc Vera Condominium Function Room (Hougang Parc Vera RN)")).toBe("northeast");
    expect(areaOf("Piermont Grand Residences (Punggol Piermont Grand RN)")).toBe("northeast");
    expect(areaOf("Waterway Sunrise 1 RN (Punggol Waterway Sunrise 1 RN)")).toBe("northeast");
  });

  // The words of these names stand for other places too.
  it("does not take a common word or another town for the organiser's name", () => {
    expect(areaOf("Jewel Changi Airport (Punggol Jewel RN)")).toBeNull();
    expect(areaOf("AMK Hub, 53 Ang Mo Kio Ave 3 (Ang Mo Kio-Hougang Palmview RN)")).toBeNull();
    expect(areaOf("West Coast Park (Punggol West CC)")).toBeNull();
    expect(areaOf("Gardens by the Bay (Serangoon Gardens CC)")).toBeNull();
  });

  it("knows the streets, malls and clubs of an area that do not carry its name", () => {
    expect(areaOf("683 Edgedale Plains, Multi-Purpose Hall (Punggol Link RN)")).toBe("northeast");
    expect(areaOf("673 Edgefield Plains, Multi-Purpose Hall (Punggol Sunrise RN)")).toBe(
      "northeast",
    );
    expect(areaOf("Shaw Theatres, Waterway Point (Punggol Sapphirald RN)")).toBe("northeast");
    expect(areaOf("Northshore Plaza II (Punggol North CC)")).toBe("northeast");
    expect(areaOf("Culinary Studio 1 (inside OTH Library, Level 2) (Tampines Central CC)")).toBe(
      "east",
    );
    expect(areaOf("Time Park Pavilion (Pasir Ris Zone 2 RN)")).toBe("east");
    expect(areaOf("Siglap CC (Bedok CC)")).toBe("east");
    // In Pasir Ris, whoever runs the outing.
    expect(areaOf("Downtown East (Punggol West CC)")).toBe("east");
  });

  it("reads a zone, a postcode or no place at all as a spot of the organiser", () => {
    expect(areaOf("Zone 10 RN Centre - Blk 192 #01-06 (Pasir Ris Zone 10 RN)")).toBe("east");
    expect(areaOf("Multi Purpose Hall (S512245) (Pasir Ris Zone 9 RN)")).toBe("east");
    expect(areaOf("NA (Tampines North Zone 4 RN)")).toBe("east");
  });

  it("reads a bracket that names no organiser as part of the place", () => {
    expect(areaOf("SAFRA Clubhouse (Punggol)")).toBe("northeast");
    expect(areaOf("Marina Country Club (Punggol Waterfront RN)")).toBe("northeast");
  });
});

describe("groupByUrl", () => {
  it("finds a group by its URL, ignoring a trailing slash", () => {
    expect(groupByUrl("https://www.facebook.com/groups/kiddygreat")?.slug).toBe(
      "great-activities-for-kids",
    );
    expect(groupByUrl("https://www.facebook.com/groups/nope/")).toBeUndefined();
  });
});
