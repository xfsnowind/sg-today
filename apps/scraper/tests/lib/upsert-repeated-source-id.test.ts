/**
 * #451: two events of one batch with the same `source_id`. `upsertEvents` writes
 * the first and used to drop the other without a word, while `afterWrite` still
 * got both, so the dropped event's sessions replaced those of the kept one.
 *
 * mandai builds the id from the title, so two cards with one title and different
 * dates share it. Runs the real scraper, upsert and occurrence modules over the
 * shared PostgREST fake; nothing leaves the process.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  const fake = fakeSupabase({
    schema: {
      events: { unique: [["source", "source_id"]], defaults: (n) => ({ id: `row-${n}` }) },
    },
  });
  // The replace_event_occurrences migration: delete the event's rows, insert the new ones.
  Object.assign(fake.client, {
    rpc: async (_: string, a: { p_event_id: string; p_rows: Record<string, unknown>[] }) => {
      await fake.client.from("event_occurrences").delete().eq("event_id", a.p_event_id);
      return fake.client.from("event_occurrences").insert(a.p_rows);
    },
  });
  return fake;
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { persistPendingOccurrences } from "../../src/lib/occurrences/persist-occurrences.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { structureWarningSignal } from "../../src/lib/health/health-history.js";
import { upsertEvents } from "../../src/lib/store/upsert.js";
import { scrapeMandai } from "../../src/sources/mandai.js";
import { renderHealthDigest } from "./render-digest.js";

let logged: string[];

beforeEach(() => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  db.reset();
  resetStructureWarnings();
  logged = [];
  for (const level of ["log", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => void logged.push(args.join(" ")));
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const digest = () => renderHealthDigest({ structureWarnings: drainStructureWarnings() });

const storedDates = () => db.rows("event_occurrences").map((o) => o.date);

/** The lines of the digest's "Watch" part. */
function watchLines(text: string): string[] {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.startsWith("⚠️ Watch"));
  if (start < 0) return [];
  return lines.slice(start + 1, lines.indexOf("", start));
}

describe("two mandai cards with one title (#451)", () => {
  const card = (dateLabels: string) => ({
    title: "Rhino Discovery Booth",
    dateLabels,
    image: { src: "/dam/rhino.jpg", alt: "" },
    ctaLink: "/en/discover-mandai/events/rhino.html",
    shortDescription: "Meet the rhinos and their keepers.",
  });

  function serve(cards: object[]): void {
    const props = JSON.stringify({ cardList: cards }).replace(/&/g, "&amp;").replace(/"/g, "&#34;");
    const html = `<html><body><div data-props="${props}"></div>${"<p>padding</p>".repeat(50)}</body></html>`;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, text: async () => html })),
    );
  }

  beforeEach(() => serve([card("19 & 20 Sep 2027"), card("26 & 27 Sep 2027")]));

  it("keeps the dates of the card it kept", async () => {
    expect(await scrapeMandai()).toEqual({ found: 2, created: 1, updated: 0 });

    expect(db.rows("events").map((r) => r.raw_date_text)).toEqual(["19 & 20 Sep 2027"]);
    expect(storedDates()).toEqual(["2027-09-19", "2027-09-20"]);
  });

  it("names the dropped card in the log and on a Watch line that does not escalate", async () => {
    await scrapeMandai();

    expect(
      logged.filter((l) => l.includes("[mandai]") && l.includes("rhino-discovery-booth")),
    ).toHaveLength(1);
    const { subject, text } = await digest();
    const watch = watchLines(text);
    expect(watch).toHaveLength(1);
    expect(watch[0]).toContain("mandai: a listed event was not written");
    expect(watch[0]).toContain("rhino-discovery-booth");
    expect(watch[0]).toMatch(/kept .*2027-09-19.*19 & 20 Sep 2027.*dropped .*2027-09-26/);
    expect(text).not.toContain("Needs action");
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  it("logs a card listed twice, and leaves it out of the digest", async () => {
    serve([card("19 & 20 Sep 2027"), card("19 & 20 Sep 2027")]);

    expect(await scrapeMandai()).toEqual({ found: 2, created: 1, updated: 0 });

    expect(
      logged.filter((l) => l.includes("[mandai]") && l.includes("rhino-discovery-booth")),
    ).toHaveLength(1);
    expect(drainStructureWarnings()).toEqual([]);
    expect(storedDates()).toEqual(["2027-09-19", "2027-09-20"]);
  });
});

describe("events that share a source_id in one batch (#451)", () => {
  const event = (over: Partial<ScraperEvent> = {}): ScraperEvent => ({
    source: "meetup",
    source_id: "310000001",
    title: "Saturday Jazz Jam",
    description: null,
    start_time: "2027-09-18T11:00:00.000Z",
    end_time: "2027-09-25T13:00:00.000Z",
    category: ["music"],
    is_free: false,
    ...over,
  });
  const sessions = (...dates: string[]): Partial<ScraperEvent> => ({
    is_recurring: true,
    _pendingOccurrences: dates.map((date) => ({ date, start_time: "19:00" })),
  });
  const write = (events: ScraperEvent[]) =>
    upsertEvents(events, { afterWrite: (written) => persistPendingOccurrences("meetup", written) });

  it.each([
    ["title", { title: "Saturday Blues Jam" }, "Saturday Blues Jam"],
    ["start", { start_time: "2027-09-18T12:00:00.000Z" }, "2027-09-18 20:00"],
    ["end", { end_time: "2027-10-02T13:00:00.000Z" }, "310000001"],
    ["sessions", sessions("2027-09-18", "2027-09-19", "2027-09-25"), "310000001"],
  ])("puts a drop with another %s in the digest", async (_, over, named) => {
    const kept = event(sessions("2027-09-18", "2027-09-25"));

    await write([kept, { ...kept, ...over }]);

    expect(db.rows("events").map((r) => r.title)).toEqual(["Saturday Jazz Jam"]);
    expect(storedDates()).toEqual(["2027-09-18", "2027-09-25"]);
    const watch = watchLines((await digest()).text);
    expect(watch).toHaveLength(1);
    expect(watch[0]).toContain("meetup: a listed event was not written");
    expect(watch[0]).toContain(named);
  });

  it("names every drop on a line of its own, and logs each", async () => {
    const other = event({ source_id: "310000002", title: "Sunday Swing" });

    await write([
      event(),
      other,
      event({ title: "Saturday\nBlues  Jam", raw_date_text: "18 Sep\n7pm" }),
      event({ title: "Saturday Funk Jam" }),
      { ...other, title: "Sunday Samba" },
      { ...other },
    ]);

    const watch = watchLines((await digest()).text);
    expect(watch.map((l) => /dropped "([^"]+)"/.exec(l)?.[1]).sort()).toEqual([
      "Saturday Blues Jam",
      "Saturday Funk Jam",
      "Sunday Samba",
    ]);
    expect(logged.filter((l) => l.includes("[meetup]") && l.includes("310000001"))).toHaveLength(2);
    expect(logged.filter((l) => l.includes("[meetup]") && l.includes("310000002"))).toHaveLength(2);
  });

  // The log line and the warning's selector are what the operator searches for,
  // and the digest counts days in a row by selector and detail.
  it("says which event it kept and which it dropped, each text cut at 40 characters", async () => {
    await write([
      event({
        title: "Saturday Jazz Jam at the Old Bandstand by the Lake",
        raw_date_text: "18 Sep",
      }),
      event({ title: "Saturday Blues Jam", start_time: "2027-09-18T12:30:00.000Z" }),
    ]);

    const kept = '"Saturday Jazz Jam at the Old Bandstand b" 2027-09-18 19:00 (18 Sep)';
    const dropped = '"Saturday Blues Jam" 2027-09-18 20:30';
    expect(logged).toEqual([
      `[meetup] source_id repeated in one batch: 310000001 kept ${kept}, dropped ${dropped}`,
    ]);
    expect(drainStructureWarnings()).toEqual([
      {
        source: "meetup",
        selector: `310000001 dropped ${dropped}`,
        detail:
          "a listed event was not written: an earlier event of this run with another title or " +
          "time has the same source_id",
        subject: "310000001",
        sample: `310000001 kept ${kept}, dropped ${dropped}`,
        kind: "unwritten",
        count: 1,
      },
    ]);
  });

  // The history folds digits, and a weekly event has one title under many ids.
  it("counts the days of each id apart when only the digits differ", async () => {
    const renamed = { title: "Saturday Blues Jam" };
    await write([
      event(),
      event({ source_id: "310000002" }),
      event(renamed),
      event({ source_id: "310000002", ...renamed }),
    ]);

    const keys = drainStructureWarnings().map((w) => structureWarningSignal(w).key);
    expect(new Set(keys).size).toBe(2);
  });

  // A repeat gets no occurrence backstop, so it can lack the sessions the kept
  // copy has. Handed on, it had the kept row demoted to a plain date range.
  it("keeps the kept row recurring when the dropped copy has no sessions", async () => {
    await write([
      event(sessions("2027-09-18", "2027-09-25")),
      event({ is_recurring: true, _pendingOccurrences: undefined }),
    ]);

    expect(db.rows("events").map((r) => r.is_recurring)).toEqual([true]);
    expect(storedDates()).toEqual(["2027-09-18", "2027-09-25"]);
  });

  it("keeps the kept row's sessions when another request of the batch fails", async () => {
    let writes = 0;
    db.fault = (req) =>
      req.table === "events" && req.op === "upsert" && ++writes === 1
        ? { error: { message: "invalid input syntax for type json" } }
        : undefined;

    // `review_status` puts the first event in a request of its own, which fails.
    const run = write([
      event({ source_id: "310000009", review_status: "auto_resolved" }),
      event(sessions("2027-09-18")),
      event(sessions("2027-09-25")),
    ]);

    await expect(run).rejects.toThrow("1 of 2 rows written");
    expect(db.rows("events").map((r) => r.source_id)).toEqual(["310000001"]);
    expect(storedDates()).toEqual(["2027-09-18"]);
  });
});
