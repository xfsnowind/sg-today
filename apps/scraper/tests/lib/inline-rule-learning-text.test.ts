/**
 * A learned rule must be trained on the SAME text `tryRules` will later be
 * given for that source. Both inline call sites failed that test, in different
 * ways, and BOTH have now stopped attempting phase-2 learning — so these are
 * negative guards over the source files.
 *
 * Why source-file guards rather than unit tests: the defect is *which argument the
 * source passes* (or that it asks for a rule at all), which a unit test of the
 * learning code cannot see. The helper of the history below is gone; asking takes
 * `callDeepSeek` with `learnRule: true`.
 *
 * History (all 2026-08-10, four commits in one day):
 *
 *   41719c55  Added the helper. Real gap: sistic/eventbrite call `callDeepSeek`
 *             directly and discard `rule`, so they could never learn at ANY
 *             confidence. But both trained on their PROMPT string, so every
 *             learned regex anchored on literals ("Event date range:", "Start:",
 *             even the event TITLE) absent from the text rules are tested
 *             against. Six rules persisted; `tryRules` matched NONE, and the
 *             same five events each re-paid an 8-19k-token call next scrape.
 *   014bcf8e  sistic -> `detail.event_date` ("exactly what the scraper stores in
 *             raw_date_text" — correct, and REACHABLE). eventbrite -> removed.
 *   a0788ec0  sistic -> `rawNotes`, reasoning that the call is gated on
 *             `isScheduleText(rawNotes)` so a rule trained on `event_date` could
 *             never intercept THIS call. True locally, but it swapped a
 *             reachable config for an unreachable one: `extractDateTime` runs
 *             only at sistic.ts:640, on `ev.event_date`.
 *   (same day) 20260810-deactivate-redundant-date-rules.sql deactivated all three
 *             rules that commit learned — including the Speedboat
 *             `hourly_recurring_time_range` it cited as proof the row was live.
 *
 * Net: the inline path never produced a surviving rule, while paying phase-2
 * every run. Verified against production 2026-08-14 — sistic has 5 active rules,
 * all 4-5 May, all `event_date`-shaped; the three 08-10 prose rules are all off.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dirname, "../../src/sources");

function read(file: string): string {
  return readFileSync(join(SRC, file), "utf8");
}

describe("inline call sites do not attempt phase-2 rule learning", () => {
  it("eventbrite does not attempt phase-2 rule learning at all", () => {
    // Not a format-parsing problem, so there is no reusable format to learn:
    //   - the candidate filter selects events whose API timestamp is midnight or
    //     multi-day, i.e. already-known-unreliable;
    //   - `raw_date_text` is "YYYY-MM-DD HH:MM", which date-handler Layer 0
    //     (`parseISODateTime`) parses BEFORE rules run — a rule for that shape is
    //     unreachable by construction;
    //   - the signal DeepSeek mines is the free-text DESCRIPTION, unique per event.
    const src = read("eventbrite.ts");
    expect(src).not.toMatch(/learn\w*Rule/);
  });

  it("sistic does not attempt phase-2 rule learning at its inline call site", () => {
    // This site fetches the detail page to mine a TIME out of prose — the DATE
    // already came from `event_date`, which is why the call is gated on
    // `isScheduleText(rawNotes)` (a cost gate: no clock time, nothing to mine).
    //
    // Rules for sistic execute at sistic.ts:640 on `ev.event_date`, so both
    // candidate training texts fail:
    //   - `rawNotes` (prose) is never given to `tryRules` for this source;
    //   - `event_date` IS, but measured over 16 live events it carries a clock
    //     time in 0/16 — so a rule trained on it cannot supply the one thing
    //     this call site wants.
    //
    // sistic still learns rules, via `applyDateAutoFix` (sistic.ts:761), which
    // trains on `event.raw_date_text` — and sistic.ts:705 sets
    // `raw_date_text: ev.event_date`, the exact execution stream. That path is
    // reachable and is where the 5 surviving active rules came from.
    const src = read("sistic.ts");
    expect(src).not.toMatch(/learn\w*Rule/);
  });

  it("sistic still routes stuck events through applyDateAutoFix, which trains reachably", () => {
    // The removal above must not be read as "sistic stopped learning rules".
    // If this regresses, sistic loses rule learning entirely and nothing else fails.
    expect(read("sistic.ts")).toMatch(/applyDateAutoFix\(\s*event,\s*"sistic"\s*\)/);
    expect(read("../lib/handlers/sistic-listing.ts")).toMatch(/raw_date_text:\s*ev\.event_date/);
  });
});
