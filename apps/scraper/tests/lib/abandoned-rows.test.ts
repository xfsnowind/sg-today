/**
 * Detecting rows the upstream listing has stopped mentioning.
 *
 * Why this exists (found 2026-09-03 while building #60, not by any alert).
 * `UNIQUE(source, source_id)` treats the upstream slug as a permanent identity,
 * but a CMS can change how it generates slugs. thekallang.com.sg did exactly
 * that on 2026-08-24: `bts-world-tour-arirang-singapore` became
 * `bts-world-tour--arirang--in-singapore` because its new pipeline replaces
 * each punctuation character individually instead of collapsing runs. The old
 * row keeps `status: "active"` and a future `start_time`, so it stays on the
 * site — but nothing will ever update it again. BTS had gone 71 days untouched
 * with a start date one day off the live listing's.
 *
 * This is the same failure family CLAUDE.md documents for the six sources that
 * sat dead for up to 60 days: HTTP 200, status success, plausible numbers, and
 * a scraper that had silently stopped tracking reality. The zero-event alert
 * catches "the whole source broke"; nothing caught "some rows quietly went
 * stale", which is what this closes.
 *
 * DETECTION ONLY, deliberately. Auto-retiring the rows needs a hysteresis rule
 * (N consecutive absences) and a hard guard against acting on an empty or
 * partial listing — one upstream 403 would otherwise wipe the source. That
 * needs measured data on how much the listing fluctuates, which is exactly
 * what this reporting produces.
 *
 * The `events` table lives in the shared PostgREST fake, which applies the
 * query's filters and clamps each response at db-max-rows, so these tests see
 * the warning a stored table produces, not the builder calls behind it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { reportAbandonedRows } from "../../src/lib/store/abandoned-rows.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
  type StructureWarning,
} from "../../src/lib/health/structure-warnings.js";
import {
  structureWarningSignal,
  trackHealthHistory,
  type HealthSignal,
  type HealthSnapshot,
} from "../../src/lib/health/health-history.js";
import { renderHealthDigest } from "./render-digest.js";

// Only rows that are not over count, so the clock is held at 12:00 SGT on
// 3 Sep 2026, the day this check was built.
const NOW = new Date("2026-09-03T04:00:00.000Z");
const future = "2026-12-17T12:00:00.000Z";
const DETAIL_TAIL =
  " active rows that are not over are no longer in the upstream listing — they will never be updated again. Likely an upstream id/slug change.";

/**
 * What a check whose read failed records (#342): a skip, which carries the last
 * run's warning over, and a database failure, which escalates. Both keep a fixed
 * `detail`, so a changing reason neither restarts the day count nor puts a
 * gateway's HTML error page into a health-snapshot key; the reason is the sample.
 */
function failedRead(reason: string, count = 1): StructureWarning[] {
  return [
    {
      source: "sportshub",
      selector: "abandonedRows check",
      detail: "abandoned-row check skipped (events read failed)",
      sample: reason,
      skippedCheck: "abandonedRows",
      count,
    },
    {
      source: "sportshub",
      selector: "abandonedRows events read",
      detail: "stored-row read for the abandoned-row check failed",
      sample: reason,
      kind: "database",
      count,
    },
  ];
}

/** A stored `events` row: an active sportshub event in December unless overridden. */
function eventRow(source_id: string, overrides: Record<string, unknown> = {}) {
  return {
    source: "sportshub",
    source_id,
    title: source_id.toUpperCase(),
    status: "active",
    start_time: future,
    updated_at: future,
    ...overrides,
  };
}

/** The Watch lines for listed rows this run did not write: how many, and which. */
function heldLines() {
  return drainStructureWarnings()
    .filter((w) => w.kind === "unwritten")
    .map((w) => ({ rows: Number.parseInt(w.detail, 10), sample: w.sample }));
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  resetStructureWarnings();
  db.reset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("reportAbandonedRows", () => {
  it("reports a future active row the listing no longer mentions", async () => {
    db.reset({
      events: [
        eventRow("bts-world-tour-arirang-singapore", {
          title: "BTS WORLD TOUR 'ARIRANG'",
          updated_at: "2026-06-24T00:00:00.000Z",
        }),
        eventRow("bts-world-tour--arirang--in-singapore", { title: "BTS WORLD TOUR 'ARIRANG'" }),
        // Another source's row and a cancelled row are not this listing's to report.
        eventRow("bts-world-tour-arirang-singapore-x", { source: "sistic" }),
        eventRow("cancelled-show", { status: "cancelled" }),
      ],
    });

    await reportAbandonedRows("sportshub", new Set(["bts-world-tour--arirang--in-singapore"]));

    // The operator needs to know WHICH rows, and how long they have been stale.
    expect(drainStructureWarnings()).toEqual([
      {
        source: "sportshub",
        selector: "abandonedRows",
        detail: `1${DETAIL_TAIL}`,
        sample: "bts-world-tour-arirang-singapore (BTS WORLD TOUR 'ARIRANG', 71d stale)",
        count: 1,
      },
    ]);
  });

  it("stays silent when every future row is still listed", async () => {
    db.reset({ events: [eventRow("a"), eventRow("b")] });

    await reportAbandonedRows("sportshub", new Set(["a", "b"]));

    expect(drainStructureWarnings()).toEqual([]);
  });

  // 🚨 The guard that stops this becoming a source-wiping alarm. An upstream
  // 403, a cached empty page, or a parser break makes EVERY row look abandoned.
  // That is a fetch/parse failure — already reported by other telemetry — not
  // 31 cancelled concerts, and reporting it as such would train the operator
  // to ignore this line.
  it("refuses to report anything when the listing came back empty", async () => {
    db.reset({ events: [eventRow("a")] });

    await reportAbandonedRows("sportshub", new Set());

    expect(drainStructureWarnings()).toEqual([]);
  });

  // A past event legitimately disappears from an upcoming-events listing —
  // reporting those would bury the real signal under every show that ever ran.
  it("ignores rows whose event is already over", async () => {
    // A row that started two days ago and is gone from the listing.
    db.reset({
      events: [
        eventRow("last-week", {
          title: "Over",
          start_time: "2026-09-01T12:00:00.000Z",
          updated_at: "2026-08-01T00:00:00.000Z",
        }),
      ],
    });

    await reportAbandonedRows("sportshub", new Set(["something-else"]));

    expect(drainStructureWarnings()).toEqual([]);
  });

  // An exhibition taken down while it runs stays on the site until its last
  // day, and only rows that had not started were checked (#450).
  it("reports a running event the listing no longer mentions", async () => {
    const running = {
      start_time: "2026-05-22T02:00:00.000Z",
      end_time: "2026-10-18T11:00:00.000Z",
    };
    db.reset({
      events: [
        eventRow("still-listed", running),
        eventRow("after-the-monsoon", { ...running, updated_at: "2026-07-07T21:25:36.000Z" }),
        eventRow("closed-yesterday", { ...running, end_time: "2026-09-02T11:00:00.000Z" }),
      ],
    });

    await reportAbandonedRows("sportshub", new Set(["still-listed"]));

    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({
        selector: "abandonedRows",
        detail: `1${DETAIL_TAIL}`,
        sample: "after-the-monsoon (AFTER-THE-MONSOON, 57d stale)",
      }),
    ]);
  });

  // Nothing says when it is over, and a recurring row would be named every day.
  it("does not report a started row that has no end time and no session ahead", async () => {
    db.reset({
      events: [
        eventRow("daily-tour", {
          id: "e1",
          start_time: "2026-06-01T02:00:00.000Z",
          is_recurring: true,
        }),
      ],
      event_occurrences: [{ id: "o1", event_id: "e1", date: "2026-09-02" }],
    });

    await reportAbandonedRows("sportshub", new Set(["something-else"]));

    expect(drainStructureWarnings()).toEqual([]);
  });

  // The site lists a row by its sessions too, whatever is_recurring says, and
  // its own start and end are those of one session. On 2026-12-24 three sistic
  // rows had left the listing with ten sessions to come, and none was named (#731).
  it("reports a row that is over by its own end but has a session from today on", async () => {
    // The daily run, when the UTC day is still 23 December.
    vi.setSystemTime(new Date("2026-12-24T03:00:00+08:00"));
    const session = { start_time: "2026-11-26T04:00:00Z", end_time: "2026-11-26T05:30:00Z" };
    const stored = { updated_at: "2026-11-26T02:07:43Z" };
    db.reset({
      events: [
        eventRow("art-in-layers", { id: "e1", ...session, ...stored, is_recurring: true }),
        eventRow("dinner-cruise", {
          id: "e2",
          ...session,
          ...stored,
          end_time: null,
          is_recurring: false,
        }),
        eventRow("last-session-yesterday", { id: "e3", ...session, is_recurring: true }),
        eventRow("still-listed", { id: "e4", ...session, is_recurring: true }),
      ],
      event_occurrences: [
        { id: "o1", event_id: "e1", date: "2026-12-17" },
        { id: "o2", event_id: "e1", date: "2026-12-31" },
        { id: "o3", event_id: "e2", date: "2026-12-24" },
        { id: "o4", event_id: "e3", date: "2026-12-23" },
        { id: "o5", event_id: "e4", date: "2026-12-31" },
      ],
    });

    await reportAbandonedRows("sportshub", new Set(["still-listed"]));

    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({
        selector: "abandonedRows",
        detail: `2${DETAIL_TAIL}`,
        sample:
          "art-in-layers (ART-IN-LAYERS, 27d stale); dinner-cruise (DINNER-CRUISE, 27d stale)",
      }),
    ]);
  });

  // Best-effort: this is telemetry. A read failure must never fail a scrape
  // that has already succeeded in fetching and upserting its events.
  // The check that did not run still says so (#342), as a skipped check.
  it("survives a query error", async () => {
    db.reset({ events: [eventRow("a")] });
    db.fault = () => ({ error: { message: "boom" } });
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(reportAbandonedRows("sportshub", new Set(["b"]))).resolves.toBeUndefined();

    expect(drainStructureWarnings()).toEqual(failedRead("events read failed: boom, HTTP 500"));
  });

  it("survives a throwing client", async () => {
    db.reset({ events: [eventRow("a")] });
    db.fault = () => ({ reject: new TypeError("supabase.from is not a function") });
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(reportAbandonedRows("sportshub", new Set(["b"]))).resolves.toBeUndefined();

    expect(drainStructureWarnings()).toEqual(failedRead("supabase.from is not a function"));
  });

  // #264 review: visitsg stored a card with no readable start at scrape time, so
  // its row starts in the past, and with a future end the site shows it as
  // ongoing. The card is still listed and this run writes nothing for it, so
  // the row is named with its stored start whether that is past or future.
  it("names a listed row this run did not write, past start or future", async () => {
    db.reset({
      events: [
        eventRow("written", { source: "visitsg" }),
        eventRow("scrape-time-start", {
          source: "visitsg",
          start_time: "2026-09-01T19:05:00.000Z",
          end_time: "2026-10-31T15:59:00.000Z",
        }),
        eventRow("tba-show", { source: "visitsg" }),
        // Not this listing's to report.
        eventRow("cancelled-undated", { source: "visitsg", status: "cancelled" }),
        eventRow("scrape-time-start", { source: "sistic", start_time: "2026-09-01T19:05:00.000Z" }),
      ],
    });
    const unwritten = new Set(["scrape-time-start", "tba-show", "cancelled-undated"]);

    await reportAbandonedRows("visitsg", new Set(["written", ...unwritten]), undefined, unwritten);

    expect(drainStructureWarnings()).toEqual([
      {
        source: "visitsg",
        selector: "abandonedRows",
        detail:
          "2 active rows are still listed, but this run read no start date for them, so it " +
          "did not update them and the site keeps their stored start",
        sample: "scrape-time-start (stored 2026-09-02); tba-show (stored 2026-12-17)",
        kind: "unwritten",
        count: 1,
      },
    ]);
  });

  // PR #424 review: natgallery's sitemap keeps the pages of ended events, so
  // without this every such row would be a Watch line on every run. Over means
  // what it means on the site: end_time passed, or no end_time and started.
  it("does not name a listed row whose event is over", async () => {
    db.reset({
      events: [
        eventRow("closed-exhibition", {
          start_time: "2026-06-01T02:00:00.000Z",
          end_time: "2026-09-02T11:00:00.000Z",
        }),
        eventRow("one-night-talk", { start_time: "2026-09-02T11:00:00.000Z", end_time: null }),
      ],
    });
    const unwritten = new Set(["closed-exhibition", "one-night-talk"]);

    await reportAbandonedRows(
      "sportshub",
      new Set(["written", ...unwritten]),
      undefined,
      unwritten,
    );

    expect(drainStructureWarnings()).toEqual([]);
  });

  it("names a listed exhibition that opened in the past and is still running", async () => {
    db.reset({
      events: [
        eventRow("running-exhibition", {
          start_time: "2026-06-01T02:00:00.000Z",
          end_time: "2026-09-03T11:00:00.000Z",
        }),
        eventRow("closed-exhibition", {
          start_time: "2026-06-01T02:00:00.000Z",
          end_time: "2026-09-02T11:00:00.000Z",
        }),
      ],
    });
    const unwritten = new Set(["running-exhibition", "closed-exhibition"]);

    await reportAbandonedRows(
      "sportshub",
      new Set(["written", ...unwritten]),
      undefined,
      unwritten,
    );

    expect(heldLines()).toEqual([{ rows: 1, sample: "running-exhibition (stored 2026-06-01)" }]);
  });

  // The site lists a recurring row by its occurrences, not by its own window: a
  // mandai "Daily" row has no end_time, and its start is the first session.
  it("names a listed recurring row whose first session has passed", async () => {
    db.reset({
      events: [
        eventRow("daily-quest", {
          is_recurring: true,
          start_time: "2026-09-01T16:00:00.000Z",
          end_time: null,
        }),
      ],
    });
    const unwritten = new Set(["daily-quest"]);

    await reportAbandonedRows(
      "sportshub",
      new Set(["written", ...unwritten]),
      undefined,
      unwritten,
    );

    expect(heldLines()).toEqual([{ rows: 1, sample: "daily-quest (stored 2026-09-02)" }]);
  });

  // The ids travel in the GET URL. 200 natgallery ids in one read is a 10 KB
  // URL, which the API gateway refuses with 414, and the whole check with it.
  it("reads many listed rows in several requests and counts them all", async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `undated-${i}`);
    db.reset({ events: ids.map((id) => eventRow(id)) });
    // One request can answer for 50 ids at most.
    db.maxRows = 50;

    await reportAbandonedRows("sportshub", new Set(["written", ...ids]), undefined, new Set(ids));

    expect(heldLines().map((l) => l.rows)).toEqual([120]);
  });

  it("lists at most a handful of rows but always reports the true count", async () => {
    db.reset({
      events: Array.from({ length: 12 }, (_, i) =>
        eventRow(`gone-${i}`, { title: `Show ${i}`, updated_at: "2026-06-24T00:00:00.000Z" }),
      ),
    });
    // Each response holds 5 rows, so the true count needs three reads.
    db.maxRows = 5;

    await reportAbandonedRows("sportshub", new Set(["still-here"]));

    // The sample is an excerpt, not the whole list — a digest line must stay
    // readable — but the count must be the real total.
    expect(drainStructureWarnings()).toEqual([
      {
        source: "sportshub",
        selector: "abandonedRows",
        detail: `12${DETAIL_TAIL}`,
        sample:
          "gone-0 (Show 0, 71d stale); gone-1 (Show 1, 71d stale); " +
          "gone-2 (Show 2, 71d stale); gone-3 (Show 3, 71d stale)",
        count: 1,
      },
    ]);
  });
});

/**
 * #342: a failed read of `events` threw supabase-js's `error`, a plain object,
 * so the log said "[object Object]", the digest said nothing, and the last
 * run's abandoned-row warning was listed as cleared.
 */
describe("a failed read of events", () => {
  const TIMEOUT = {
    code: "57014",
    message: "canceling statement due to statement timeout",
    details: null,
    hint: null,
  };
  const REASON =
    "events read failed: canceling statement due to statement timeout, code 57014, HTTP 500";
  const SKIP_LINE = "sportshub: abandoned-row check skipped (events read failed)";
  const DATABASE_LINE = "sportshub: stored-row read for the abandoned-row check failed";
  /** What a good run reports for the source's abandoned rows. */
  const ABANDONED: StructureWarning = {
    source: "sportshub",
    selector: "abandonedRows",
    detail: `9${DETAIL_TAIL}`,
    sample: "old-bts (BTS, 71d stale)",
    count: 1,
  };

  beforeEach(() => {
    db.reset({ events: [eventRow("a")] });
    db.fault = () => ({ error: TIMEOUT });
  });

  /** One run's health history, against `snapshots`; also returns what it stored. */
  async function track(warnings: StructureWarning[], now: string, snapshots: HealthSnapshot[]) {
    let saved: HealthSignal[] = [];
    const result = await trackHealthHistory(
      { fetchFailures: [], structureWarnings: warnings, failedSources: [], now },
      {
        load: async () => ({ snapshots }),
        save: async (signals) => {
          saved = signals;
          return null;
        },
      },
    );
    return { ...result, saved };
  }

  it("logs the database's message, code and status, not [object Object]", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await reportAbandonedRows("sportshub", new Set(["b"]));

    const logged = warn.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).not.toContain("[object Object]");
    expect(logged).toContain("check failed for sportshub");
    expect(logged).toContain("canceling statement due to statement timeout");
    expect(logged).toContain("code 57014");
    expect(logged).toContain("HTTP 500");
  });

  // The listed rows this run did not write are read by id, after the paged read.
  it("names the reason when only the read of the unwritten rows fails", async () => {
    db.fault = (req) => (req.n === 2 ? { error: TIMEOUT } : undefined);
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await reportAbandonedRows("sportshub", new Set(["a", "tba"]), undefined, new Set(["tba"]));

    expect(drainStructureWarnings()).toEqual(failedRead(REASON));
  });

  // postgrest-js uses a non-JSON error body as the message, so a 503 with an
  // empty body has message "", and the status is all there is to name.
  it("names the status when the error has no message", async () => {
    db.fault = () => ({ error: { message: "" }, status: 503 });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await reportAbandonedRows("sportshub", new Set(["b"]));

    expect(warn.mock.calls.map((c) => c.join(" ")).join("\n")).toContain("HTTP 503");
  });

  it("tells the digest the check did not run, once per run", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await reportAbandonedRows("sportshub", new Set(["b"]));
    await reportAbandonedRows("sportshub", new Set(["b"]));

    expect(drainStructureWarnings()).toEqual(failedRead(REASON, 2));
  });

  it("does not list the last run's abandoned-row warning as cleared", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const lastRun = {
      createdAt: "2026-09-02T04:00:00.000Z",
      signals: [structureWarningSignal(ABANDONED)],
    };

    await reportAbandonedRows("sportshub", new Set(["b"]));
    const { warningHistory, saved } = await track(drainStructureWarnings(), NOW.toISOString(), [
      lastRun,
    ]);

    expect(warningHistory.cleared).toEqual([]);
    // Stored again under this run, so its streak does not end here.
    expect(saved.map((s) => s.key)).toContain(structureWarningSignal(ABANDONED).key);
  });

  it("keeps the warning's day count going into the next good run", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const dayOne = {
      createdAt: "2026-09-02T04:00:00.000Z",
      signals: [structureWarningSignal(ABANDONED)],
    };

    // Day two: the read fails.
    await reportAbandonedRows("sportshub", new Set(["b"]));
    const failed = await track(drainStructureWarnings(), NOW.toISOString(), [dayOne]);
    const dayTwo = { createdAt: NOW.toISOString(), signals: failed.saved };

    // Day three: the read works and finds the same rows.
    const next = await track([ABANDONED], "2026-09-04T04:00:00.000Z", [dayOne, dayTwo]);

    expect(next.structureWarnings[0].history).toMatchObject({ days: 3, isNew: false });
    // What cleared is the skip itself: the check ran again.
    // What cleared is the failed read itself: the check ran again.
    expect([...next.warningHistory.cleared].sort()).toEqual([DATABASE_LINE, SKIP_LINE].sort());
  });

  it("escalates the digest on the day the read fails, and names the reason", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const dayOne = {
      createdAt: "2026-09-02T04:00:00.000Z",
      signals: [structureWarningSignal(ABANDONED)],
    };

    await reportAbandonedRows("sportshub", new Set(["b"]));
    const failed = await track(drainStructureWarnings(), NOW.toISOString(), [dayOne]);
    const { subject, text } = await renderHealthDigest({
      structureWarnings: failed.structureWarnings,
      warningHistory: failed.warningHistory,
    });

    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain("database step failed: sportshub");
    expect(text).toContain(
      "sportshub: a database step failed (stored-row read for the abandoned-row check failed). " +
        'Saw "events read failed: canceling statement due to statement timeout, code 57014',
    );
    expect(text).toContain("Check Supabase");
    expect(text).toContain(
      `${SKIP_LINE}, so rows the listing no longer names go unreported this run.`,
    );
    expect(text).not.toContain("Cleared since the last run");
  });

  // A gateway's HTML error page becomes postgrest-js's message: it stays out of
  // the detail, so out of the health-snapshot key and the digest's lines.
  it("keeps an HTML error page out of the warning's detail", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const page = `<html><body>${"x".repeat(5000)}</body></html>`;
    db.fault = () => ({ error: { message: page }, status: 502 });

    await reportAbandonedRows("sportshub", new Set(["b"]));
    const warnings = drainStructureWarnings();

    expect(warnings.map((w) => w.detail)).toEqual(failedRead("").map((w) => w.detail));
    for (const w of warnings) {
      expect(structureWarningSignal(w).key).not.toContain("html");
      expect(w.sample!.length).toBeLessThanOrEqual(300);
    }
  });

  it("keeps the day count when the reason changes between failed reads", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});

    // The day before: a good run with nothing to report.
    const before = { createdAt: "2026-09-01T04:00:00.000Z", signals: [] };

    // Day one: a statement timeout.
    await reportAbandonedRows("sportshub", new Set(["b"]));
    const dayOne = await track(drainStructureWarnings(), "2026-09-02T04:00:00.000Z", [before]);

    // Day two: the network.
    db.fault = () => ({ fetchFailed: new TypeError("fetch failed") });
    await reportAbandonedRows("sportshub", new Set(["b"]));
    const dayTwo = await track(drainStructureWarnings(), NOW.toISOString(), [
      before,
      { createdAt: "2026-09-02T04:00:00.000Z", signals: dayOne.saved },
    ]);
    const { text } = await renderHealthDigest({
      structureWarnings: dayTwo.structureWarnings,
      warningHistory: dayTwo.warningHistory,
    });

    expect(dayTwo.warningHistory.cleared).toEqual([]);
    expect(text).toMatch(
      /abandoned-row check skipped \(events read failed\)[^\n]*\. 2 days running/,
    );
    expect(text).toMatch(/abandoned-row check failed\)[^\n]*\. 2 days running/);
  });
});
