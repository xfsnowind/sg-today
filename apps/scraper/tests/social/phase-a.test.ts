import { describe, it, expect } from "vitest";
import type { Event } from "@sg-today/types";
import {
  availabilityOpts,
  buildJobs,
  computePublishDates,
  resolveBatchAnchor,
  narrowCandidates,
  activityKey,
  clusterOf,
  isSunday,
  decodeTitleEntities,
  slotCutoff,
  dropStartedBeforeSlot,
  SLOT_LEAD_MS,
} from "../../src/social/phase-a.js";
import { dropUnavailable } from "../../src/social/availability.js";
import type { ThemeKey } from "../../src/social/types.js";

function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: "1",
    title: "Test Event",
    description: null,
    language: "en",
    start_time: "2026-06-10T19:30:00+08:00",
    end_time: "2026-06-10T21:30:00+08:00",
    venue_id: null,
    category: ["music"],
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: false,
    is_sold_out: false,
    ticket_url: null,
    image_url: "https://example.com/hero.jpg",
    source: "test",
    source_id: "t1",
    source_url: "https://example.com/event-1",
    status: "active",
    created_at: "2026-06-01T00:00:00Z",
    updated_at: "2026-06-01T00:00:00Z",
    raw_date_text: null,
    review_status: null,
    deepseek_response: null,
    ...overrides,
  } as Event;
}

// The batch runs Friday evening or at the weekend, and its window is the
// upcoming Sunday through the Friday after it. Until 2026-09-26 it anchored on
// the NEXT Monday, which put `next-week` last — generated nine days before it
// published, so every event listed in the intervening week was missing from it.
// `next-week` now publishes first, on the Sunday the batch starts.
describe("resolveBatchAnchor", () => {
  it("anchors a Friday or Saturday run on the coming Sunday", () => {
    expect(resolveBatchAnchor("2026-09-25", "20:00")).toEqual({
      anchor: "2026-09-27",
      skipNextWeek: false,
    }); // Fri
    expect(resolveBatchAnchor("2026-09-26", "09:00")).toEqual({
      anchor: "2026-09-27",
      skipNextWeek: false,
    }); // Sat
  });

  // next-week goes out at 17:30 and a slot has to be armed at least 3h ahead,
  // so a Sunday run still makes today's post up to 14:30 and not after it.
  it("keeps today's next-week on a Sunday run that leaves 3h before 17:30", () => {
    expect(resolveBatchAnchor("2026-09-27", "10:00")).toEqual({
      anchor: "2026-09-27",
      skipNextWeek: false,
    });
    expect(resolveBatchAnchor("2026-09-27", "14:30")).toEqual({
      anchor: "2026-09-27",
      skipNextWeek: false,
    });
  });

  it("drops today's next-week on a later Sunday run and starts at Monday", () => {
    expect(resolveBatchAnchor("2026-09-27", "14:31")).toEqual({
      anchor: "2026-09-27",
      skipNextWeek: true,
    });
    expect(resolveBatchAnchor("2026-09-27", "21:00")).toEqual({
      anchor: "2026-09-27",
      skipNextWeek: true,
    });
  });

  it("refuses a Monday-to-Thursday run and says why", () => {
    for (const d of ["2026-09-28", "2026-09-29", "2026-09-30", "2026-10-01"]) {
      expect(() => resolveBatchAnchor(d, "20:00"), d).toThrow(/Friday.*Sunday|--date/);
    }
  });
});

describe("isSunday", () => {
  // Regression carried over from isMonday: testing the weekday with
  // `new Date(`${d}T00:00:00+08:00`).getUTCDay()` reads the PREVIOUS day in
  // UTC — SGT midnight is 16:00 UTC the day before — and rejects every valid
  // anchor. Same off-by-one-day class as the computeDateWindow incidents.
  it("accepts a real Sunday", () => {
    expect(isSunday("2026-09-27")).toBe(true);
    expect(isSunday("2026-06-07")).toBe(true);
  });

  it("rejects the neighbouring days", () => {
    expect(isSunday("2026-09-26")).toBe(false); // Sat
    expect(isSunday("2026-09-28")).toBe(false); // Mon
  });

  it("holds for a year of Sundays", () => {
    let d = "2026-01-04"; // a Sunday
    for (let i = 0; i < 52; i++) {
      expect(isSunday(d)).toBe(true);
      const next = new Date(`${d}T00:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 7);
      d = next.toISOString().slice(0, 10);
    }
  });
});

describe("resolveBatchAnchor with --date", () => {
  it("takes a coming Sunday on any day of the week", () => {
    expect(resolveBatchAnchor("2026-09-22", "09:00", "2026-10-04")).toEqual({
      anchor: "2026-10-04",
      skipNextWeek: false,
    });
  });

  it("skips next-week when the Sunday is today and past the cutoff", () => {
    expect(resolveBatchAnchor("2026-09-27", "14:30", "2026-09-27").skipNextWeek).toBe(false);
    expect(resolveBatchAnchor("2026-09-27", "14:31", "2026-09-27").skipNextWeek).toBe(true);
  });

  it("refuses a day that is not a Sunday, and a Sunday that is over", () => {
    expect(() => resolveBatchAnchor("2026-09-26", "09:00", "2026-09-28")).toThrow(
      "--date 2026-09-28 is not a Sunday",
    );
    expect(() => resolveBatchAnchor("2026-09-26", "09:00", "2026-09-20")).toThrow(
      "--date 2026-09-20 is in the past (today is 2026-09-26 SGT)",
    );
  });
});

describe("computePublishDates", () => {
  // friday-night and weekend-essentials share Friday — 08:00 and 17:30 — so
  // the Friday folder holds two themes.
  it("maps the seven themes onto Sun, then Mon/Tue/Wed/Thu/Fri/Fri of the week after", () => {
    expect(computePublishDates("2026-09-27")).toEqual({
      "next-week": "2026-09-27",
      "week-preview": "2026-09-28",
      tech: "2026-09-29",
      family: "2026-09-30",
      "live-music": "2026-10-01",
      "friday-night": "2026-10-02",
      "weekend-essentials": "2026-10-02",
    });
  });

  it("never assigns a Saturday", () => {
    const dates = Object.values(computePublishDates("2026-09-27"));
    for (const d of dates) {
      expect(new Date(`${d}T12:00:00+08:00`).getUTCDay()).not.toBe(6);
    }
  });

  it("crosses a month boundary correctly", () => {
    const d = computePublishDates("2026-06-28");
    expect(d["next-week"]).toBe("2026-06-28");
    expect(d["weekend-essentials"]).toBe("2026-07-03");
  });
});

// Owner's call 2026-10-18: after Xiaohongshu's permanent account warning
// named the Saturday repeat ("仅对素材做少量修改就发布"), RedNote stopped posting
// weekend-essentials twice. It now goes out ONCE, on Saturday 09:00, as its own
// post; Friday 17:30 is Instagram's. Instagram keeps Friday + its Saturday repeat.
describe("computePublishDates — per platform", () => {
  it("RedNote's weekend-essentials publishes on the Saturday", () => {
    expect(computePublishDates("2026-10-25", "rednote")["weekend-essentials"]).toBe("2026-10-31");
  });
  it("every other RedNote theme keeps its day; friday-night stays Friday", () => {
    const rn = computePublishDates("2026-10-25", "rednote");
    const base = computePublishDates("2026-10-25");
    for (const t of Object.keys(base).filter((t) => t !== "weekend-essentials")) {
      expect(rn[t]).toBe(base[t]);
    }
    expect(rn["friday-night"]).toBe("2026-10-30");
  });
  it("Instagram (and no platform) keep weekend-essentials on the Friday", () => {
    expect(computePublishDates("2026-10-25", "instagram")["weekend-essentials"]).toBe("2026-10-30");
    expect(computePublishDates("2026-10-25")["weekend-essentials"]).toBe("2026-10-30");
  });
});

describe("slotCutoff / dropStartedBeforeSlot", () => {
  it("is 09:00 SGT for RedNote weekend-essentials on a Saturday, and null otherwise", () => {
    expect(new Date(slotCutoff("weekend-essentials", "rednote", "2026-10-31")!).toISOString()).toBe(
      "2026-10-31T01:00:00.000Z",
    );
    expect(slotCutoff("weekend-essentials", "instagram", "2026-10-31")).toBeNull();
    expect(slotCutoff("weekend-essentials", "rednote", "2026-10-30")).toBeNull();
    expect(slotCutoff("family", "rednote", "2026-10-31")).toBeNull();
  });

  // The weekend window opens at Saturday 00:00, but the post appears at 09:00:
  // a 07:30 guided walk has started by the time anyone reads it. A date-only
  // listing stored at exactly midnight is an all-day event and stays.
  //
  // CHANGED 2026-11-13 (owner's call): a reader needs an hour from the post to
  // get there. Until then a 09:00 start was kept (the slot itself was the
  // cutoff), and the 2026-11-21 post opened on two 09:00 walks — a Chestnut
  // nature walk and an Orchid Garden tour that wants check-in 15 min early —
  // with a caption hook of "今天早上9点就是其中一场". Now anything starting
  // before 10:00 (slot + SLOT_LEAD_MS) is dropped; 10:00 stays.
  it("drops events timed between midnight and an hour after the slot", () => {
    const cutoff = slotCutoff("weekend-essentials", "rednote", "2026-10-31")!;
    expect(SLOT_LEAD_MS).toBe(60 * 60_000);
    const ev = (title: string, start_time: string) => ({ title, start_time });
    const { kept, dropped } = dropStartedBeforeSlot(
      [
        ev("all-day exhibition", "2026-10-31T00:00:00+08:00"),
        ev("07:30 walk", "2026-10-31T07:30:00+08:00"),
        ev("09:00 talk", "2026-10-31T09:00:00+08:00"),
        ev("09:30 walk", "2026-10-31T09:30:00+08:00"),
        ev("10:00 workshop", "2026-10-31T10:00:00+08:00"),
        ev("Sunday 08:00 run", "2026-11-01T08:00:00+08:00"),
      ],
      cutoff,
    );
    expect(kept.map((e) => e.title)).toEqual([
      "all-day exhibition",
      "10:00 workshop",
      "Sunday 08:00 run",
    ]);
    expect(dropped.map((e) => e.title)).toEqual(["07:30 walk", "09:00 talk", "09:30 walk"]);
  });

  it("starts at midnight for a slot at another hour too", () => {
    const events = [
      { start_time: "2026-10-31T00:00:00+08:00" },
      { start_time: "2026-10-31T07:30:00+08:00" },
    ];
    expect(dropStartedBeforeSlot(events, Date.parse("2026-10-31T17:30:00+08:00"))).toEqual({
      kept: [events[0]],
      dropped: [events[1]],
    });
  });
});

describe("buildJobs — platform scoping", () => {
  // --force re-selects, and re-selection rewrites post.json as a placeholder.
  // Three times in one batch that clobbered FINALISED posts on the platform I
  // was not trying to fix, because --themes has no platform companion. Scoping
  // the job list is the fix: no job, no overwrite.
  it("restricts to one platform when asked", () => {
    const jobs = buildJobs(undefined, "instagram");
    expect(jobs).toHaveLength(7);
    expect(jobs.every((j) => j.platform === "instagram")).toBe(true);
  });

  // `max: 14` is the deliberate 2026-09-05 change; this asserted 9 before, when
  // the single eventFloor number served as both the ask and the lint threshold.
  it("combines a platform and a theme subset", () => {
    const jobs = buildJobs(["weekend-essentials"], "instagram");
    expect(jobs).toEqual([
      { platform: "instagram", theme: "weekend-essentials", audience: "general", max: 14 },
    ]);
  });

  it("still returns both platforms when none is named", () => {
    expect(new Set(buildJobs().map((j) => j.platform))).toEqual(new Set(["rednote", "instagram"]));
  });

  it("rejects an unknown platform rather than silently running everything", () => {
    expect(() => buildJobs(undefined, "tiktok" as never)).toThrow(/tiktok/);
  });
});

describe("buildJobs", () => {
  it("produces 14 jobs — 7 themes x 2 platforms", () => {
    expect(buildJobs()).toHaveLength(14);
  });

  // `max` is the TARGET, not the floor — Phase A aims high and reports what it
  // could not fill, rather than failing. eventFloor stays the lint threshold.
  it("derives max from eventTarget, so tech asks for 6 not 17/14", () => {
    const jobs = buildJobs();
    const techRn = jobs.find((j) => j.theme === "tech" && j.platform === "rednote");
    const techIg = jobs.find((j) => j.theme === "tech" && j.platform === "instagram");
    expect(techRn?.max).toBe(6);
    expect(techIg?.max).toBe(6);

    const famRn = jobs.find((j) => j.theme === "family" && j.platform === "rednote");
    const famIg = jobs.find((j) => j.theme === "family" && j.platform === "instagram");
    expect(famRn?.max).toBe(17);
    expect(famIg?.max).toBe(14);

    const friRn = jobs.find((j) => j.theme === "friday-night" && j.platform === "rednote");
    const friIg = jobs.find((j) => j.theme === "friday-night" && j.platform === "instagram");
    expect(friRn?.max).toBe(12);
    expect(friIg?.max).toBe(10);
  });

  it("uses the cn audience for rednote and general for instagram", () => {
    for (const j of buildJobs()) {
      expect(j.audience).toBe(j.platform === "rednote" ? "cn" : "general");
    }
  });

  it("keeps each platform's themes in cadence order, since Phase A dedup is read-after-write", () => {
    const rn = buildJobs()
      .filter((j) => j.platform === "rednote")
      .map((j) => j.theme);
    expect(rn).toEqual([
      "next-week",
      "week-preview",
      "tech",
      "family",
      "live-music",
      "friday-night",
      "weekend-essentials",
    ]);
  });

  it("honours a theme subset while preserving cadence order", () => {
    expect(buildJobs(["tech", "next-week"]).map((j) => j.theme)).toEqual([
      "next-week",
      "tech",
      "next-week",
      "tech",
    ]);
  });

  it("rejects a theme that is not in the weekly cadence", () => {
    expect(() => buildJobs(["weekend-guide"])).toThrow(/weekend-guide/);
  });
});

// A venue outside Singapore is not a Singapore event. Two SISTIC `axs-` resale
// listings (Yokohama, Tokyo) reached the render stage of the 2026-09-14 batch
// and had to be pulled by hand from two finished posts.
describe("narrowCandidates — non-Singapore venues", () => {
  const ev = (): Event =>
    ({
      id: Math.random().toString(36).slice(2),
      title: "Some Show",
      description: "",
      start_time: "2026-09-20T12:00:00Z",
      category: ["music"],
      venue: null,
      is_free: false,
      source: "sistic",
      source_url: "https://example.test/x",
    }) as unknown as Event;

  it("drops a pick whose venue is overseas", () => {
    const out = narrowCandidates(
      [
        { ...ev(), title: "Mone Kamishiraishi Live", venue: "Yokohama Arena" } as never,
        { ...ev(), title: "Local Gig", venue: "Esplanade Concert Hall" } as never,
      ],
      5,
    );
    expect(out.map((e) => e.title)).toEqual(["Local Gig"]);
  });

  it("keeps a foreign act playing a Singapore venue", () => {
    const out = narrowCandidates(
      [{ ...ev(), title: "YOASOBI Asia Tour", venue: "Singapore Indoor Stadium" } as never],
      5,
    );
    expect(out).toHaveLength(1);
  });
});

describe("narrowCandidates", () => {
  const filler = (n: number, prefix: string) =>
    Array.from({ length: n }, (_, i) =>
      makeEvent({
        id: `${prefix}${i}`,
        title: `${prefix} Event ${i}`,
        source_url: `https://example.com/${prefix}-${i}`,
      }),
    );

  it("drops cancelled, networking, online-Vietnamese and learn-Mandarin events", () => {
    const events = [
      makeEvent({ id: "a", title: "[CANCELLED] Jazz Night" }),
      makeEvent({ id: "b", title: "BNI Networking Meeting" }),
      makeEvent({ id: "c", title: "🌎 Free online conversation practice" }),
      makeEvent({ id: "d", title: "Learn Mandarin for beginners" }),
      makeEvent({ id: "e", title: "Symphony at the Esplanade" }),
    ];
    const out = narrowCandidates(events, 12);
    expect(out.map((e) => e.id)).toEqual(["e"]);
  });

  it("drops an online-format marker in the TITLE when the description is silent", () => {
    // Observed in the 2026-09-21 week-preview / 2026-09-22 tech run: four picks
    // announced the format ONLY in the title and had descriptions with no online
    // signal at all ("Building Market Opportunities ... Across Southeast Asia"),
    // so the description-reading arms never fired and webinars reached rendered
    // slides on a "what's on in Singapore" post.
    const out = narrowCandidates(
      [
        makeEvent({
          id: "a",
          title: "[LIVE Webinar] Uncovering Hidden Opportunities in This Volatile Market",
          description: "Discover how smart investors are navigating this market using ViA Atlas.",
        }),
        makeEvent({
          id: "b",
          title: "ASEAN Market Entry Masterclass (Online)",
          description: "Building Market Opportunities and Export Success Across Southeast Asia",
        }),
        makeEvent({
          id: "c",
          title: "Rooftop Philosophy Club [Virtual]",
          description: "Meet us on a rooftop wherever you are in the world, and we'll call.",
        }),
        makeEvent({
          id: "d",
          title: "Mid-Autumn Festival Learning Painting Workshop",
          description: "Paint lanterns at the Visual Arts Centre.",
        }),
      ],
      12,
    );
    expect(out.map((e) => e.id)).toEqual(["d"]);
  });

  it("drops a separator-suffixed online marker at the END of the title", () => {
    // Observed in the 2026-10-09 batch: "AWS User Group Trichy: MCP Edition |
    // Online Event" (a meetup in India) reached a rendered tech slide. The
    // marker is unbracketed but set off by a separator at the end of the
    // title, which is a format label, not subject matter.
    const out = narrowCandidates(
      [
        makeEvent({
          id: "a",
          title: "AWS User Group Trichy: MCP Edition | Online Event",
          description: "Join us to explore MCP Servers for AWS.",
        }),
        makeEvent({
          id: "b",
          title: "Intro to Rust – Online",
          description: "Learn the basics of ownership and borrowing.",
        }),
        makeEvent({
          id: "c",
          title: "Mid-Autumn Festival Learning Painting Workshop",
          description: "Paint lanterns at the Visual Arts Centre.",
        }),
      ],
      12,
    );
    expect(out.map((e) => e.id)).toEqual(["c"]);
  });

  it("keeps a title that only STARTS with or mentions 'online' as a subject", () => {
    // The separator + end-of-title anchor is what makes it a format label;
    // "Online Safety for Parents" is an in-person talk about the topic.
    const out = narrowCandidates(
      [
        makeEvent({
          id: "a",
          title: "Online Safety for Parents | Bedok Library",
          description: "An in-person talk on keeping kids safe online.",
        }),
        makeEvent({
          id: "b",
          title: "Selling Online: A Hands-on Shopfront Workshop",
          description: "Bring a laptop to the Programme Zone.",
        }),
      ],
      12,
    );
    expect(out.map((e) => e.id)).toEqual(["a", "b"]);
  });

  it("keeps an in-person event whose title merely mentions virtual SUBJECT matter", () => {
    // "See a Virtual Team in Action" is a live demo ABOUT an AI team — the word
    // describes the subject, not the format. Judging on an unbracketed keyword
    // would drop a real in-person event, the same trap that keeps
    // `isNonSingapore` on venues instead of titles.
    const out = narrowCandidates(
      [
        makeEvent({
          id: "a",
          title: "AI for Singapore Business Owners: See a Virtual Team in Action",
          description:
            "A free live demo of the AI team behind Multifolds, followed by Q&A with Melvin Lau.",
        }),
        makeEvent({
          id: "b",
          title: "Register online for our Chinese Garden walking tour",
          description: "Meet at the main gate. Booking is done online.",
        }),
      ],
      12,
    );
    expect(out.map((e) => e.id)).toEqual(["a", "b"]);
  });

  it("drops an event whose DESCRIPTION says it is cancelled, not just its title", () => {
    // Observed in the 2026-09-23 family run: NLB had pulled a Tamil storytelling
    // session and recorded it only in the description — "📍 Woodlands Library —
    // Please note that this programme is cancelled." The title was untouched, so
    // the title-only pattern kept it and a renderer shipped a slide for a
    // programme nobody could attend. ADD-only: every title the old pattern
    // caught is still caught.
    const out = narrowCandidates(
      [
        makeEvent({
          id: "a",
          title: "Tamil Storytelling at Woodlands Library",
          description: "Please note that this programme is cancelled. Join us for stories.",
        }),
        makeEvent({
          id: "b",
          title: "Storytime at Punggol Library",
          description: "Bring your little ones down for a morning of stories.",
        }),
      ],
      12,
    );
    expect(out.map((e) => e.id)).toEqual(["b"]);
  });

  it("drops virtual career/networking hubs, not just 'Networking Meeting'", () => {
    // Observed in a live tech run: "CyberConnect: Virtual Career & Networking
    // Hub for Cybersecurity" passed the filter because the old pattern only
    // matched the literal "Networking Meeting". A virtual hub is neither
    // Singapore-physical nor a listing a reader can turn up to.
    const out = narrowCandidates(
      [
        makeEvent({ id: "a", title: "CyberConnect: Virtual Career & Networking Hub for Cyber" }),
        makeEvent({ id: "b", title: "TechConnect - Virtual Job and Networking Event for Data AI" }),
        makeEvent({ id: "c", title: "Flutter Singapore Q3 Meetup" }),
      ],
      12,
    );
    expect(out.map((e) => e.id)).toEqual(["c"]);
  });

  it("collapses a numbered-session series to one slide", () => {
    // Observed in a live next-week run: "The Great Heritage Hunt (Session 2)"
    // and "(Session 3)" both shipped. The occurrence-suffix strip only handled
    // "(10/06)" style dates, so a session series read as distinct activities.
    const out = narrowCandidates(
      [
        makeEvent({ id: "a", title: "The Great Heritage Hunt (Session 1)" }),
        makeEvent({ id: "b", title: "The Great Heritage Hunt (Session 2)" }),
        makeEvent({ id: "c", title: "The Great Heritage Hunt (Session 3)" }),
      ],
      12,
    );
    expect(out).toHaveLength(1);
  });

  it("drops investment / property / MLM sales pitches", () => {
    // A live week-preview run surfaced four of these at once: a Dubai property
    // expo, a REITs passive-income seminar, a VC panel and a founder meetup.
    // They are lead-gen events, not things an SG Today reader goes out to do,
    // and they read as spam in a consumer feed.
    const out = narrowCandidates(
      [
        makeEvent({ id: "a", title: "Exclusive Dubai Property Expo in Singapore" }),
        makeEvent({ id: "b", title: "Invest To Build Passive Income With Singapore REITs" }),
        makeEvent({ id: "c", title: "Forex & Crypto Trading Masterclass" }),
        makeEvent({ id: "d", title: "Storytime at Sengkang Library" }),
      ],
      12,
    );
    expect(out.map((e) => e.id)).toEqual(["d"]);
  });

  it("drops a pay-to-meet-investors pitch event", () => {
    // 2026-10-09 batch: "First Cheque: Singapore X Gulf | Meet Investors 1-1"
    // was listed free, but its page says "After payment we will book your
    // meeting" — the same lead-gen shape as the VC panel above.
    const out = narrowCandidates(
      [
        makeEvent({ id: "a", title: "First Cheque: Singapore X Gulf | Meet Investors 1-1" }),
        makeEvent({
          id: "b",
          title: "Meet the Investors Behind Singapore's Hawker Revival: A Talk",
        }),
        makeEvent({ id: "c", title: "Storytime at Sengkang Library" }),
      ],
      12,
    );
    expect(out.map((e) => e.id)).toEqual(["b", "c"]);
  });

  it("drops NLB online-only events, which the feed marks as venue N/A", () => {
    // Four picks in one live run led with "\u{1F4CD} N/A" and ALL FOUR turned out to
    // be Zoom-only when their nlb.libcal.com pages were checked. src/sources/nlb.ts
    // builds that prefix from `location.venue`, so "N/A" is NLB's own way of
    // saying there is no room to turn up to. The word "Zoom" appears only inside
    // the poster image, so no keyword filter on the text can catch these.
    //
    // These are not Singapore outings — an events reel that sends a reader to a
    // library that is not hosting anything is worse than one slide short.
    const out = narrowCandidates(
      [
        makeEvent({
          id: "a",
          title: "Breast Health Matters: Every Woman, Every Age",
          description:
            "\u{1F4CD} N/A \u2014 About the Event Breast cancer remains one of the most common",
        }),
        makeEvent({
          id: "b",
          title: "Storytime at Bishan Library",
          description: "\u{1F4CD} Bishan Library \u2014 Join us for stories",
        }),
      ],
      12,
    );
    expect(out.map((e) => e.id)).toEqual(["b"]);
  });

  it("drops an event the description calls virtual, even with a physical-sounding title", () => {
    // "Free 2 Day Microsoft Power App Workshop" reached a rendered slide with a
    // poster reading "FREE · VIRTUAL 2-DAY BOOTCAMP". Unlike the NLB Zoom case
    // this one WAS catchable — its meetup description says "virtual bootcamp"
    // in plain text — but the filter only looked at the title.
    const out = narrowCandidates(
      [
        makeEvent({
          id: "a",
          title: "Free 2 Day Microsoft Power App Workshop",
          description: "I'm running my first free 2-day Power Apps virtual bootcamp for beginners.",
        }),
        makeEvent({
          id: "b",
          title: "Rain Forest Tour",
          description: "A guided walk through the rainforest at the Botanic Gardens.",
        }),
      ],
      12,
    );
    expect(out.map((e) => e.id)).toEqual(["b"]);
  });

  it("catches the other ways a listing says it is not in the room", () => {
    for (const description of [
      "This is an online event. Event URL will be sent via registration email.",
      "Join us on Zoom for an evening of discussion.",
      "A live webinar for anyone curious about the topic.",
      "Held virtually over Microsoft Teams.",
    ]) {
      const out = narrowCandidates([makeEvent({ id: "x", title: "A Talk", description })], 1);
      expect(out, description).toHaveLength(0);
    }
  });

  it("keeps an in-person event that merely mentions an online sign-up", () => {
    // The words appear constantly in registration boilerplate. Only treat them
    // as disqualifying when they describe the FORMAT, not the booking step.
    const out = narrowCandidates(
      [
        makeEvent({
          id: "a",
          title: "Storytime at Bishan Library",
          description: "Register online at nlb.gov.sg. Meet at the Children's Section, Level 2.",
        }),
      ],
      1,
    );
    expect(out.map((e) => e.id)).toEqual(["a"]);
  });

  it("does not drop an event merely because it has no description", () => {
    // The N/A marker is specific. A pick with an empty description is normal
    // for most sources and must stay.
    const out = narrowCandidates([makeEvent({ id: "a", description: null })], 1);
    expect(out.map((e) => e.id)).toEqual(["a"]);
  });

  it("drops an investment seminar the title keywords alone would miss", () => {
    // Live weekend-essentials run: "Singapore Stocks Are Hitting Record Highs.
    // Should You Invest Now?" survived, because the title says "Stocks" and the
    // first pass only keyed on REITs / property / passive-income / forex. Its
    // description is the giveaway: "FREE Seminar in Pasir Ris • Learn from
    // Market Experts • Limited Seats" — the classic lead-gen shape.
    const out = narrowCandidates(
      [
        makeEvent({
          id: "a",
          title: "Singapore Stocks Are Hitting Record Highs. Should You Invest Now?",
          description:
            "FREE Seminar in Pasir Ris \u2022 Learn from Market Experts \u2022 Limited Seats",
        }),
        makeEvent({ id: "b", title: "Storytime at Bukit Batok Library" }),
      ],
      12,
    );
    expect(out.map((e) => e.id)).toEqual(["b"]);
  });

  it("keeps a legitimate talk that merely mentions money", () => {
    // The filter must not swallow real programming. A library talk about
    // household budgeting is a genuine free public event, not a sales funnel.
    const out = narrowCandidates(
      [
        makeEvent({
          id: "a",
          title: "Managing Your Household Budget",
          description: "An NLB talk on everyday budgeting for families.",
        }),
      ],
      12,
    );
    expect(out.map((e) => e.id)).toEqual(["a"]);
  });

  it("drops an event whose title is too short to mean anything", () => {
    // A live weekend-essentials run picked an event titled exactly "What".
    // A one-word title cannot carry a slide.
    const out = narrowCandidates(
      [
        makeEvent({ id: "a", title: "What" }),
        makeEvent({ id: "b", title: "Hi" }),
        makeEvent({ id: "c", title: "Rain Forest Tour" }),
      ],
      12,
    );
    expect(out.map((e) => e.id)).toEqual(["c"]);
  });

  it("collapses the same activity across different occurrences", () => {
    const out = narrowCandidates(
      [
        makeEvent({ id: "a", title: "Storytelling Time (10/06)" }),
        makeEvent({ id: "b", title: "Storytelling Time (17/06)" }),
      ],
      12,
    );
    expect(out).toHaveLength(1);
  });

  it("caps a cluster at 2 while the pool still has room", () => {
    // The non-music filler must be genuinely distinct activities, or activityKey
    // collapses it to one event and the backfill relaxes the cap to hit the floor.
    const distinctFiller = [
      "Nature Trail Walk",
      "Pottery Studio Session",
      "Hawker Food Tasting",
      "Comedy Open Mic",
      "Museum Late Opening",
      "Temple Heritage Visit",
      "Marathon Fun Run",
      "Board Game Cafe Night",
      "Watercolour Basics",
    ].map((title, i) =>
      makeEvent({ id: `f${i}`, title, source_url: `https://example.com/f-${i}` }),
    );
    const out = narrowCandidates(
      [
        makeEvent({ id: "a", title: "Jazz Concert One" }),
        makeEvent({ id: "b", title: "Piano Concert Two" }),
        makeEvent({ id: "c", title: "Orchestra Concert Three" }),
        ...distinctFiller,
      ],
      12,
    );
    expect(out).toHaveLength(12);
    // Only 2 of the 3 music-live events survive the cap; the third is backfilled
    // last, so it is present but the cap did its ordering job first.
    expect(out.slice(0, 11).filter((e) => clusterOf(e) === "music-live")).toHaveLength(2);
  });

  it("backfills past the cluster cap rather than shipping under the floor", () => {
    // 12 events that ALL land in one cluster. A strict cap-2 walk would return
    // 2 and the post would ship 2 slides. The floor wins: relax the cap.
    const out = narrowCandidates(filler(12, "Jazz Concert"), 12);
    expect(out).toHaveLength(12);
  });

  it("returns everything it can when even backfill cannot reach the floor", () => {
    // A genuinely dry week. Callers must report this, not pad it.
    const out = narrowCandidates(filler(4, "Jazz Concert"), 12);
    expect(out).toHaveLength(4);
  });

  it("never exceeds the floor", () => {
    expect(narrowCandidates(filler(40, "Nature Trail"), 9)).toHaveLength(9);
  });

  it("never returns a duplicate event", () => {
    const out = narrowCandidates(filler(30, "Mixed"), 12);
    expect(new Set(out.map((e) => e.id)).size).toBe(out.length);
  });
});

describe("decodeTitleEntities", () => {
  // A live weekend-essentials run selected "In a Day&#39;s Work: Orchid
  // Specialist". A renderer that runs titles through escapeXml RE-escapes the
  // ampersand and prints "&#39;" on the slide. Decoding at selection time means
  // every downstream renderer — carousel, reel, caption — gets a clean string.
  it("decodes the entities that show up in scraped titles", () => {
    expect(decodeTitleEntities("In a Day&#39;s Work")).toBe("In a Day's Work");
    expect(decodeTitleEntities("Arts &amp; Crafts")).toBe("Arts & Crafts");
    expect(decodeTitleEntities("&quot;Quoted&quot;")).toBe('"Quoted"');
    expect(decodeTitleEntities("A &mdash; B")).toBe("A — B");
  });

  it("decodes the curly quotes and bullets that scraped descriptions actually use", () => {
    // The first pass only covered 10 named entities and missed the ones the
    // sources emit most: a sweep of 12 live posts still found 19 fields
    // carrying &rsquo; / &lsquo; / &ldquo; / &rdquo; / &bull;. These reach the
    // slide's editorial body slot, so they print literally.
    // Curly forms are preserved as curly — that is correct typography, not a
    // straight-quote substitution.
    expect(decodeTitleEntities("Tai Chi&rsquo;s deliberate pace")).toBe(
      "Tai Chi\u2019s deliberate pace",
    );
    expect(decodeTitleEntities("&lsquo;end date&rsquo;")).toBe("\u2018end date\u2019");
    expect(decodeTitleEntities("&ldquo;Waste to Wealth&rdquo;")).toBe(
      "\u201cWaste to Wealth\u201d",
    );
    expect(decodeTitleEntities("&bull; Develop skills")).toBe("• Develop skills");
    expect(decodeTitleEntities("A &ndash; B &mdash; C")).toBe("A – B — C");
  });

  it("decodes numeric entities, not just named ones", () => {
    expect(decodeTitleEntities("Day&#8217;s Work")).toBe("Day\u2019s Work");
    expect(decodeTitleEntities("&#8220;quoted&#8221;")).toBe("\u201cquoted\u201d");
    expect(decodeTitleEntities("caf&#233;")).toBe("café");
  });

  it("leaves an unknown entity untouched rather than mangling it", () => {
    expect(decodeTitleEntities("&notarealentity; stays")).toBe("&notarealentity; stays");
  });

  it("handles double-encoded ampersands", () => {
    expect(decodeTitleEntities("Arts &amp;amp; Crafts")).toBe("Arts & Crafts");
  });

  it("leaves a clean title untouched", () => {
    expect(decodeTitleEntities("Storytime at Sengkang Library")).toBe(
      "Storytime at Sengkang Library",
    );
  });

  it("is applied by narrowCandidates, not just available", () => {
    const out = narrowCandidates([makeEvent({ title: "In a Day&#39;s Work" })], 1);
    expect(out[0].title).toBe("In a Day's Work");
  });

  it("also cleans the description, which renderers use for the body slot", () => {
    // 22 of 116 picks in a live run had entities in the description. The
    // editorial body slot is mandatory on every slide, so a raw "&amp;" there
    // is just as visible as one in the title.
    const out = narrowCandidates(
      [makeEvent({ title: "Clean Title", description: "Arts &amp; Crafts for kids" })],
      1,
    );
    expect(out[0].description).toBe("Arts & Crafts for kids");
  });
});

describe("activityKey", () => {
  it("ignores an occurrence suffix and a trailing pipe segment", () => {
    expect(activityKey(makeEvent({ title: "Yoga in the Park (10/06)" }))).toBe(
      activityKey(makeEvent({ title: "Yoga in the Park | Tampines" })),
    );
  });

  it("keeps genuinely different activities apart", () => {
    expect(activityKey(makeEvent({ title: "Yoga in the Park" }))).not.toBe(
      activityKey(makeEvent({ title: "Pottery in the Park" })),
    );
  });
});

// 2026-12-13..19 batch: backfills ran through social:select, which called
// availablePool with only the family rule — no publishDate and no
// friday-night rule — so a hackathon whose sign-up closed on 13 Dec and a
// children's Storytime came back as friday-night / weekend-essentials
// candidates that Phase A itself had dropped. Both scripts now share this.
describe("availabilityOpts — the same availability options in Phase A and social:select", () => {
  it("family reads child tiers, friday-night drops children's sessions", () => {
    expect(availabilityOpts("family", "2026-12-16").readers).toBe("families");
    expect(availabilityOpts("friday-night", "2026-12-18").readers).toBe("adults");
    expect(availabilityOpts("weekend-essentials", "2026-12-19").readers).toBeUndefined();
  });

  // #897: a Botanic Gardens yoga class stopped selling at 07:45 on Mon 28 Dec,
  // and the post went out at 08:00. Only 00:00 of that day was checked. A reader
  // also needs time to act, the same hour as before an event that starts.
  it("drops a registration that closes before a reader of the post can act, per theme", async () => {
    const kept = async (theme: ThemeKey, date: string, closesAt: string) => {
      const v = await dropUnavailable(
        [{ title: "Yoga", source: "eventbrite", source_url: "https://x/1" }],
        async () => ({ state: "open" as const, reason: "", closesAt }),
        availabilityOpts(theme, date),
      );
      return v.kept.length === 1;
    };
    const cases: Array<[ThemeKey, string, string]> = [
      ["week-preview", "2026-12-28", "08:00"],
      ["friday-night", "2027-01-01", "08:00"],
      ["weekend-essentials", "2027-01-02", "09:00"], // RedNote, Saturday
      ["weekend-essentials", "2027-01-01", "17:30"], // Instagram, Friday
      ["next-week", "2026-12-27", "17:30"],
    ];
    for (const [theme, date, slot] of cases) {
      const at = Date.parse(`${date}T${slot}:00+08:00`);
      const closes = (minutes: number) => new Date(at + minutes * 60_000).toISOString();
      expect(await kept(theme, date, closes(-15)), `${theme} ${date}`).toBe(false);
      expect(await kept(theme, date, closes(59)), `${theme} ${date}`).toBe(false);
      expect(await kept(theme, date, closes(61)), `${theme} ${date}`).toBe(true);
    }
  });
});
