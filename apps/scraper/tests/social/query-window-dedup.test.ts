import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Event } from "@sg-today/types";
import { loadPreviousThemeUrls, loadRecentSelectedUrls } from "../../src/social/post-history.js";
import { scoreEvent } from "../../src/social/score.js";
import { selectEvents } from "../../src/social/select.js";
import { assertEventsAreFuture, computeDateWindow } from "../../src/social/theme-window.js";
import { THEMES } from "../../src/social/types.js";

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
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    venue: {
      id: "v1",
      name: "Esplanade",
      address: null,
      area: null,
      location: null,
      website: null,
    },
    _occurrence_date: "",
    _occurrences: [],
    ...overrides,
  } as Event;
}

describe("computeDateWindow — weekend-lookahead", () => {
  const theme = THEMES.family;

  it("uses weekend-lookahead dateFilter (was 'week')", () => {
    expect(theme.dateFilter).toBe("weekend-lookahead");
  });

  it("Wed release → [Wed, next Mon) = 5 days", () => {
    // 2026-06-03 is a Wednesday.
    const w = computeDateWindow(theme, "2026-06-03");
    expect(w.start.slice(0, 10)).toBe("2026-06-03");
    expect(w.end.slice(0, 10)).toBe("2026-06-08"); // next Monday
  });

  it("Mon release → [Mon, next Mon) = 7 days (full week ahead)", () => {
    // 2026-06-01 is a Monday.
    const w = computeDateWindow(theme, "2026-06-01");
    expect(w.start.slice(0, 10)).toBe("2026-06-01");
    expect(w.end.slice(0, 10)).toBe("2026-06-08");
  });

  it("Fri release → [Fri, next Mon) = 3 days", () => {
    // 2026-06-05 is a Friday.
    const w = computeDateWindow(theme, "2026-06-05");
    expect(w.start.slice(0, 10)).toBe("2026-06-05");
    expect(w.end.slice(0, 10)).toBe("2026-06-08");
  });

  it("Sat release → [Sat, next Mon) = 2 days", () => {
    // 2026-06-06 is a Saturday.
    const w = computeDateWindow(theme, "2026-06-06");
    expect(w.start.slice(0, 10)).toBe("2026-06-06");
    expect(w.end.slice(0, 10)).toBe("2026-06-08");
  });

  it("Sun release → [Sun, next Mon) = 1 day", () => {
    // 2026-06-07 is a Sunday.
    const w = computeDateWindow(theme, "2026-06-07");
    expect(w.start.slice(0, 10)).toBe("2026-06-07");
    expect(w.end.slice(0, 10)).toBe("2026-06-08");
  });

  it("never returns a window with start < release date", () => {
    // Iterate over a full week of releases — verifies the no-past-events
    // invariant that the 2026-05-20 incident regressed.
    for (const release of [
      "2026-06-01",
      "2026-06-02",
      "2026-06-03",
      "2026-06-04",
      "2026-06-05",
      "2026-06-06",
      "2026-06-07",
    ]) {
      const w = computeDateWindow(theme, release);
      expect(w.start.slice(0, 10)).toBe(release);
    }
  });
});

describe("scoreEvent — live-music keyword boost", () => {
  // The Thursday theme is sold as "concert / party / festival", but there is no
  // such category — `music` is the closest. These keywords lift the actual
  // concerts and festivals above the routine community-band listings that share
  // the category, without hard-filtering anything out.
  it("boosts a titled festival above an otherwise identical event", () => {
    const plain = makeEvent({ title: "Community Band Rehearsal" });
    const festival = makeEvent({ title: "Baybeats Festival 2026" });
    expect(scoreEvent(festival, "value", "general", null, "live-music")).toBeGreaterThan(
      scoreEvent(plain, "value", "general", null, "live-music"),
    );
  });

  it("boosts concert / party / live / gig titles too", () => {
    const plain = scoreEvent(
      makeEvent({ title: "Music Appreciation Talk" }),
      "value",
      "general",
      null,
      "live-music",
    );
    for (const title of [
      "JJ Lin Concert 2026",
      "Rooftop Party — NYE Edition",
      "Live at the Esplanade",
      "Indie Gig Night",
    ]) {
      expect(
        scoreEvent(makeEvent({ title }), "value", "general", null, "live-music"),
      ).toBeGreaterThan(plain);
    }
  });

  it("applies the boost ONLY to the live-music theme", () => {
    const festival = makeEvent({ title: "Baybeats Festival 2026" });
    const plain = makeEvent({ title: "Community Band Rehearsal" });
    // Same pair scored without a theme key must tie — otherwise the boost has
    // leaked into every other theme's ranking.
    expect(scoreEvent(festival, "value", "general", null)).toBe(
      scoreEvent(plain, "value", "general", null),
    );
    expect(scoreEvent(festival, "value", "general", null, "weekend-essentials")).toBe(
      scoreEvent(plain, "value", "general", null, "weekend-essentials"),
    );
  });

  it("is case-insensitive", () => {
    const lower = scoreEvent(
      makeEvent({ title: "baybeats festival 2026" }),
      "value",
      "general",
      null,
      "live-music",
    );
    const upper = scoreEvent(
      makeEvent({ title: "BAYBEATS FESTIVAL 2026" }),
      "value",
      "general",
      null,
      "live-music",
    );
    expect(lower).toBe(upper);
  });

  it("does not stack the boost when several keywords appear", () => {
    const one = scoreEvent(
      makeEvent({ title: "Sundown Festival" }),
      "value",
      "general",
      null,
      "live-music",
    );
    const many = scoreEvent(
      makeEvent({ title: "Sundown Festival — Live Concert Party" }),
      "value",
      "general",
      null,
      "live-music",
    );
    expect(many).toBe(one);
  });
});

describe("scoreEvent — just-on-sale boost (#60)", () => {
  // A concert whose tickets JUST went on sale is the one piece of genuinely
  // fresh news a weekly post can carry, so it earns a lift — but a SOFT one,
  // for the same reason `liveMusicBonus` is soft: a marquee show that went on
  // sale months ago must still be able to win on image + venue + price.
  //
  // The clock is the RELEASE DATE, not Date.now(). Post output is committed,
  // so re-running a past release week has to reproduce the same ranking.
  const RELEASE = "2026-06-05";
  const daysBefore = (n: number) =>
    new Date(Date.parse(`${RELEASE}T00:00:00+08:00`) - n * 86_400_000).toISOString();

  it("boosts a concert that went on sale inside the window", () => {
    const fresh = makeEvent({ on_sale_at: daysBefore(3) });
    const stale = makeEvent({ on_sale_at: daysBefore(200) });
    expect(scoreEvent(fresh, "value", "general", null, "live-music", RELEASE)).toBeGreaterThan(
      scoreEvent(stale, "value", "general", null, "live-music", RELEASE),
    );
  });

  it("is exactly +2 — no more, so it cannot outvote the -5 dedup penalty", () => {
    const e = makeEvent({ on_sale_at: daysBefore(3) });
    const withoutClock = scoreEvent(e, "value", "general", null, "live-music");
    const withClock = scoreEvent(e, "value", "general", null, "live-music", RELEASE);
    expect(withClock).toBe(withoutClock + 2);
  });

  it("a just-on-sale REPEAT still loses to an equal fresh event", () => {
    // The whole point of the +2 ceiling. Dedup is -5; if the on-sale boost
    // could cancel it, a marquee concert would repeat every single week for a
    // month after its tickets dropped, which is exactly what the dedup penalty
    // exists to prevent.
    const repeat = makeEvent({
      id: "1",
      on_sale_at: daysBefore(3),
      source_url: "https://example.com/already-posted",
    });
    const freshPick = makeEvent({
      id: "2",
      on_sale_at: null,
      source_url: "https://example.com/never-posted",
    });
    const dedup = new Set(["https://example.com/already-posted"]);
    expect(scoreEvent(repeat, "value", "general", dedup, "live-music", RELEASE)).toBeLessThan(
      scoreEvent(freshPick, "value", "general", dedup, "live-music", RELEASE),
    );
  });

  it("null on_sale_at is neutral, never a penalty", () => {
    // 26 of sportshub's future music events have on_sale_at = null. If absence
    // scored below a known-stale release, every stadium headliner would sink
    // below club gigs purely because we have not captured its release time.
    const unknown = makeEvent({ on_sale_at: null });
    const stale = makeEvent({ on_sale_at: daysBefore(200) });
    expect(scoreEvent(unknown, "value", "general", null, "live-music", RELEASE)).toBe(
      scoreEvent(stale, "value", "general", null, "live-music", RELEASE),
    );
  });

  it("a FUTURE release date earns nothing — it is not on sale yet", () => {
    // `now - on_sale_at` goes negative, which is trivially <= the window and
    // would advertise "just on sale" for tickets nobody can buy. Same trap the
    // web badge guards at concert-badge.ts.
    const notYet = makeEvent({
      on_sale_at: new Date(Date.parse(`${RELEASE}T00:00:00+08:00`) + 5 * 86_400_000).toISOString(),
    });
    const stale = makeEvent({ on_sale_at: daysBefore(200) });
    expect(scoreEvent(notYet, "value", "general", null, "live-music", RELEASE)).toBe(
      scoreEvent(stale, "value", "general", null, "live-music", RELEASE),
    );
  });

  it("applies ONLY to the live-music theme", () => {
    const fresh = makeEvent({ on_sale_at: daysBefore(3) });
    const stale = makeEvent({ on_sale_at: daysBefore(200) });
    // Same pair on any other theme must tie, or the boost has leaked into
    // pools where ticket-release recency is not the story.
    expect(scoreEvent(fresh, "value", "general", null, null, RELEASE)).toBe(
      scoreEvent(stale, "value", "general", null, null, RELEASE),
    );
    expect(scoreEvent(fresh, "value", "general", null, "weekend-essentials", RELEASE)).toBe(
      scoreEvent(stale, "value", "general", null, "weekend-essentials", RELEASE),
    );
  });

  it("no clock passed → no boost, so every existing caller is unchanged", () => {
    const fresh = makeEvent({ on_sale_at: daysBefore(3) });
    const stale = makeEvent({ on_sale_at: daysBefore(200) });
    expect(scoreEvent(fresh, "value", "general", null, "live-music")).toBe(
      scoreEvent(stale, "value", "general", null, "live-music"),
    );
  });
});

describe("scoreEvent — dedup penalty", () => {
  it("subtracts 5 when event's source_url is in dedupUrls", () => {
    const e = makeEvent({ source_url: "https://example.com/marquee" });
    const baseline = scoreEvent(e, "balanced", "general", null);
    const penalised = scoreEvent(
      e,
      "balanced",
      "general",
      new Set(["https://example.com/marquee"]),
    );
    expect(penalised).toBe(baseline - 5);
  });

  it("no penalty when dedupUrls is null", () => {
    const e = makeEvent({ source_url: "https://example.com/x" });
    expect(scoreEvent(e, "balanced", "general", null)).toBe(scoreEvent(e, "balanced", "general"));
  });

  it("no penalty when source_url not in set", () => {
    const e = makeEvent({ source_url: "https://example.com/fresh" });
    const baseline = scoreEvent(e, "balanced", "general", null);
    const withSet = scoreEvent(
      e,
      "balanced",
      "general",
      new Set(["https://example.com/something-else"]),
    );
    expect(withSet).toBe(baseline);
  });

  it("marquee event can survive penalty when bias + signature stack high", () => {
    // image (+3) + value bias paid ≥80 (+3) + signature venue (+3) = 9, then
    // -5 dedup penalty = 4. Should still beat a generic fresh event.
    const marqueeRepeat = makeEvent({
      title: "G.E.M. World Tour",
      is_free: false,
      price_min: 168,
      source_url: "https://example.com/marquee",
    });
    const freshGeneric = makeEvent({
      id: "2",
      title: "Generic library workshop",
      is_free: true,
      image_url: "https://example.com/x.jpg",
      source_url: "https://example.com/generic",
      venue: { ...makeEvent().venue!, name: "Random Library" },
    });
    const dedup = new Set(["https://example.com/marquee"]);
    expect(scoreEvent(marqueeRepeat, "value", "general", dedup)).toBeGreaterThan(
      scoreEvent(freshGeneric, "value", "general", dedup),
    );
  });
});

describe("selectEvents — dedup behaviour", () => {
  it("prefers fresh events when scores would otherwise be equal", () => {
    const seen = makeEvent({
      id: "seen",
      title: "Same-tier seen",
      source_url: "https://example.com/seen",
      category: ["music"],
    });
    const fresh = makeEvent({
      id: "fresh",
      title: "Same-tier fresh",
      source_url: "https://example.com/fresh",
      category: ["arts"],
    });
    const events = [seen, fresh];
    const selected = selectEvents(
      events,
      1,
      "balanced",
      "general",
      new Set(["https://example.com/seen"]),
    );
    expect(selected[0]!.id).toBe("fresh");
  });
});

describe("loadRecentSelectedUrls", () => {
  let tmpRoot: string;

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), "sg-social-dedup-"));
  });

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  function writePost(
    date: string,
    platform: string,
    theme: string,
    events: Array<{ source_url: string }>,
  ): void {
    const dir = join(tmpRoot, date, platform, theme);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "post.json"), JSON.stringify({ events }, null, 2));
  }

  it("returns empty set when no prior posts exist", () => {
    const urls = loadRecentSelectedUrls("2026-06-03", "rednote", "tech", tmpRoot);
    expect(urls.size).toBe(0);
  });

  it("collects source_urls from posts in past 6 days, same platform", () => {
    writePost("2026-06-01", "rednote", "week-preview", [
      { source_url: "https://example.com/a" },
      { source_url: "https://example.com/b" },
    ]);
    writePost("2026-06-02", "rednote", "weekend-guide", [{ source_url: "https://example.com/c" }]);
    const urls = loadRecentSelectedUrls("2026-06-03", "rednote", "tech", tmpRoot);
    expect(urls.size).toBe(3);
    expect(urls.has("https://example.com/a")).toBe(true);
    expect(urls.has("https://example.com/c")).toBe(true);
  });

  it("ignores other platform's posts", () => {
    writePost("2026-06-01", "instagram", "week-preview", [
      { source_url: "https://example.com/ig-only" },
    ]);
    const urls = loadRecentSelectedUrls("2026-06-03", "rednote", "tech", tmpRoot);
    expect(urls.size).toBe(0);
  });

  it("ignores posts older than 6 days", () => {
    writePost("2026-05-25", "rednote", "week-preview", [
      { source_url: "https://example.com/too-old" },
    ]);
    const urls = loadRecentSelectedUrls("2026-06-03", "rednote", "tech", tmpRoot);
    expect(urls.size).toBe(0);
  });

  it("includes the release date's own folder so same-day batch posts dedup against each other", () => {
    // Weekly-batch writes 5 themes under the same release date. The earlier-written
    // themes' post.json must be visible to later themes so the -5 cross-post penalty
    // in scoreEvent fires and the same marquee event doesn't get reselected.
    writePost("2026-06-03", "rednote", "week-preview", [
      { source_url: "https://example.com/today" },
    ]);
    const urls = loadRecentSelectedUrls("2026-06-03", "rednote", "tech", tmpRoot);
    expect(urls.size).toBe(1);
    expect(urls.has("https://example.com/today")).toBe(true);
  });

  // A rerun read the placeholder of the run before it as another post, took 5
  // points from its own picks and chose others.
  it("leaves out the post that is being selected, and no other", () => {
    writePost("2026-06-03", "rednote", "tech", [{ source_url: "https://example.com/own" }]);
    writePost("2026-06-03", "rednote", "family", [{ source_url: "https://example.com/other" }]);
    writePost("2026-06-02", "rednote", "tech", [{ source_url: "https://example.com/earlier" }]);
    expect([...loadRecentSelectedUrls("2026-06-03", "rednote", "tech", tmpRoot)].sort()).toEqual([
      "https://example.com/earlier",
      "https://example.com/other",
    ]);
  });

  it("same-day cross-platform isolation: rednote same-day post does not bleed into instagram", () => {
    writePost("2026-06-03", "rednote", "week-preview", [
      { source_url: "https://example.com/rn-pick" },
    ]);
    const urls = loadRecentSelectedUrls("2026-06-03", "instagram", "tech", tmpRoot);
    expect(urls.size).toBe(0);
  });

  it("combined same-day + prior-day window: walks today + last 6 days", () => {
    writePost("2026-06-01", "rednote", "week-preview", [{ source_url: "https://example.com/d1" }]);
    writePost("2026-06-03", "rednote", "weekend-guide", [{ source_url: "https://example.com/d3" }]);
    writePost("2026-06-03", "rednote", "family", [{ source_url: "https://example.com/d3b" }]);
    const urls = loadRecentSelectedUrls("2026-06-03", "rednote", "tech", tmpRoot);
    expect(urls.size).toBe(3);
    expect(urls.has("https://example.com/d1")).toBe(true);
    expect(urls.has("https://example.com/d3")).toBe(true);
    expect(urls.has("https://example.com/d3b")).toBe(true);
  });

  it("survives malformed post.json without throwing", () => {
    const dir = join(tmpRoot, "2026-06-01", "rednote", "week-preview");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "post.json"), "{ not valid json");
    expect(() => loadRecentSelectedUrls("2026-06-03", "rednote", "tech", tmpRoot)).not.toThrow();
  });

  it("survives missing events array", () => {
    const dir = join(tmpRoot, "2026-06-01", "rednote", "week-preview");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "post.json"), JSON.stringify({ platform: "rednote" }));
    const urls = loadRecentSelectedUrls("2026-06-03", "rednote", "tech", tmpRoot);
    expect(urls.size).toBe(0);
  });
});

describe("assertEventsAreFuture — timezone-aware compare", () => {
  it("treats SGT midnight as not-past for same-day release (regression: Sat-midnight false-flag)", () => {
    // DB stores SGT 2026-06-06 00:00 as UTC 2026-06-05 16:00. The old lexicographic
    // compare false-flagged this as past relative to releaseDate 2026-06-06.
    const events = [{ start_time: "2026-06-05T16:00:00+00:00", title: "Sat midnight SGT event" }];
    expect(() => assertEventsAreFuture(events, "2026-06-06")).not.toThrow();
  });

  it("still throws for genuinely past events", () => {
    const events = [{ start_time: "2026-05-30T08:00:00+00:00", title: "Last week event" }];
    expect(() => assertEventsAreFuture(events, "2026-06-06")).toThrow(/start_time < release/);
  });

  it("accepts events strictly later than release start", () => {
    const events = [
      { start_time: "2026-06-06T02:00:00+08:00", title: "Sat 2am SGT" },
      { start_time: "2026-06-07T12:00:00+08:00", title: "Sun noon SGT" },
    ];
    expect(() => assertEventsAreFuture(events, "2026-06-06")).not.toThrow();
  });

  it("ignores events with missing/null start_time", () => {
    const events = [
      { start_time: null, title: "Bad row" },
      { start_time: "2026-06-06T02:00:00+08:00", title: "Good row" },
    ];
    expect(() => assertEventsAreFuture(events, "2026-06-06")).not.toThrow();
  });
});

// The 2026-10-08 live-music picks repeated 8 of 17 from the 2026-10-01 post.
// The cadence is weekly, so the previous live-music post is always exactly 7
// days back — one past loadRecentSelectedUrls' window. Other themes don't care
// (their events are inside a 7-day window and already past by then), but
// live-music's window runs months ahead, so the same arena shows came back.
describe("loadPreviousThemeUrls", () => {
  let tmpRoot: string;

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), "sg-social-prev-theme-"));
  });

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  function writePost(date: string, platform: string, theme: string, urls: string[]): void {
    const dir = join(tmpRoot, date, platform, theme);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "post.json"),
      JSON.stringify({ events: urls.map((source_url) => ({ source_url })) }),
    );
  }

  it("reads the same theme's post from 7 days back", () => {
    writePost("2026-10-01", "rednote", "live-music", ["https://x/westlife"]);
    const urls = loadPreviousThemeUrls("2026-10-08", "rednote", "live-music", tmpRoot);
    expect([...urls]).toEqual(["https://x/westlife"]);
  });

  it("covers a cadence that slipped a few days, up to 13 days back", () => {
    writePost("2026-09-25", "rednote", "live-music", ["https://x/old"]);
    writePost("2026-09-24", "rednote", "live-music", ["https://x/too-old"]);
    const urls = loadPreviousThemeUrls("2026-10-08", "rednote", "live-music", tmpRoot);
    expect([...urls]).toEqual(["https://x/old"]);
  });

  it("ignores other themes and other platforms", () => {
    writePost("2026-10-01", "rednote", "family", ["https://x/family"]);
    writePost("2026-10-01", "instagram", "live-music", ["https://x/ig"]);
    expect(loadPreviousThemeUrls("2026-10-08", "rednote", "live-music", tmpRoot).size).toBe(0);
  });

  it("leaves the 0-6 day window to loadRecentSelectedUrls", () => {
    writePost("2026-10-02", "rednote", "live-music", ["https://x/recent"]);
    expect(loadPreviousThemeUrls("2026-10-08", "rednote", "live-music", tmpRoot).size).toBe(0);
  });

  it("tolerates a malformed post.json", () => {
    const dir = join(tmpRoot, "2026-10-01", "rednote", "live-music");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "post.json"), "{not json");
    expect(loadPreviousThemeUrls("2026-10-08", "rednote", "live-music", tmpRoot).size).toBe(0);
  });
});
