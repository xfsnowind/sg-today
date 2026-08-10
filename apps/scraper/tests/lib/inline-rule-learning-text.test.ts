/**
 * A learned rule must be trained on the SAME text `tryRules` will later be
 * given — i.e. the value stored in `events.raw_date_text` — not the enriched
 * prompt string built for the DeepSeek call.
 *
 * The bug (2026-08-10): sistic and eventbrite pass their DeepSeek *prompt
 * context* to `learnRuleFromInlineCall`:
 *
 *   sistic:     `Event date range: ${detail.event_date}\nSchedule: ${rawNotes}`
 *   eventbrite: `${event.title}. Start: ${start}, End: ${end}. ${desc}`
 *
 * but store only the bare value in `raw_date_text` ("Sat, 29 Aug - Sun, 30 Aug
 * 2026" / "2026-12-02 08:00 | desc: ..."). So the learned regex anchors on
 * literals ("Event date range:", "Start:", even the event TITLE) that never
 * appear in the text it is tested against. Six rules persisted on 2026-08-10 and
 * `tryRules` matched NONE of the five repeat-offender events — every one paid
 * for a fresh 8-19k-token phase-2 call on the very next scrape.
 *
 * These tests assert the anchor text is derived from the raw date value. They
 * are source-file guards (regex over the call site) because the actual defect is
 * *which argument* the source passes, which a unit test of the helper cannot
 * see.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dirname, "../../src/sources");

function read(file: string): string {
  return readFileSync(join(SRC, file), "utf8");
}

describe("inline rule learning trains on raw_date_text, not the prompt context", () => {
  it("sistic does NOT pass the 'Event date range:' prompt composite to the learner", () => {
    const src = read("sistic.ts");
    const call = src.match(/learnRuleFromInlineCall\(\s*"sistic",\s*([A-Za-z0-9_.]+)/);
    expect(call, "learnRuleFromInlineCall call not found in sistic.ts").not.toBeNull();

    const argName = call![1];
    // `contextText` is the DeepSeek prompt string: it prepends "Event date
    // range:" and a "Schedule:" line that raw_date_text never carries.
    expect(argName).not.toBe("contextText");
  });

  it("eventbrite does not attempt phase-2 rule learning at all", () => {
    // Eventbrite's DeepSeek call is NOT a format-parsing problem, so there is no
    // reusable format to learn:
    //   - the candidate filter (line ~346) selects events whose API timestamp is
    //     midnight or multi-day, i.e. already-known-unreliable;
    //   - `raw_date_text` is "YYYY-MM-DD HH:MM", which date-handler Layer 0
    //     (`parseISODateTime`) already parses BEFORE rules run — a rule for that
    //     shape is unreachable by construction;
    //   - the actual signal DeepSeek mines is the free-text DESCRIPTION, which is
    //     unique per event.
    // So every phase-2 call here is pure spend. Six such calls on 2026-08-10 cost
    // 8-19k tokens each and produced rules `tryRules` never matched.
    const src = read("eventbrite.ts");
    expect(src).not.toMatch(/learnRuleFromInlineCall/);
  });

  it("sistic learns from rawNotes — the same text that triggered the call", () => {
    const src = read("sistic.ts");
    // The DeepSeek call at this site is gated on `isScheduleText(rawNotes)`, so
    // rawNotes is the text a rule must match to ever intercept it. Training on
    // `detail.event_date` (a different field) or `contextText` (the prompt)
    // yields a rule that can never fire here.
    expect(src).toMatch(/isScheduleText\(rawNotes\)/);
    const call = src.match(/learnRuleFromInlineCall\(\s*"sistic",\s*([A-Za-z0-9_.]+)/);
    expect(call![1]).toBe("rawNotes");
  });
});
