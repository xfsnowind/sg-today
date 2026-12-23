/**
 * The digest must print SGT, because the reader is in Singapore.
 *
 * 2026-09-05's "auto-resolved" table listed six sportshub events, every one of
 * them at `16:00`:
 *
 *   Singapore Tennis Open 2026        2026-09-20 16:00   (raw: "21 - 27 Sep 2026")
 *   PGL Major Singapore 2026          2026-12-09 16:00   (raw: "10 - 13 Dec 2026")
 *   Pokémon RUN 30 Singapore Edition  2026-11-06 16:00   (raw: "7 & 8 Nov 2026")
 *   Maroon 5 Asia 2027                2027-02-11 16:00   (raw: "12 Feb 2027")
 *
 * 16:00Z IS SGT midnight, so every printed date is one day EARLIER than the
 * event, and the 16:00 is an artefact rather than a start time. Confirmed
 * against the live rows — `start_time` for the Tennis Open is
 * `2026-09-20T16:00:00+00:00`, i.e. SGT 2026-09-21 00:00, matching its raw
 * text. The DATA is right; only the digest was wrong.
 *
 * The cause is a representation mismatch across the cache, not bad arithmetic:
 *
 *   fresh answer   → `auto-fix.ts` builds "2026-09-21T00:00:00+08:00"
 *   cached answer  → `deepseek_date_cache.start_time` is timestamptz, so
 *                    PostgREST replays it as "2026-09-20T16:00:00+00:00"
 *
 * `shortTime` sliced the digits out with a regex, so the same event printed
 * differently depending on whether that run paid for it — and all six of those
 * rows were cache hits (the digest's own "date sportshub 6" avoided-calls
 * line). Formatting has to convert, not slice.
 */
import { describe, it, expect } from "vitest";
import { renderDigestTime } from "../../src/lib/digest/render-html.js";

describe("renderDigestTime", () => {
  it("converts a UTC instant to SGT (the cached-answer shape)", () => {
    // The exact live value for Singapore Tennis Open 2026.
    expect(renderDigestTime("2026-09-20T16:00:00+00:00")).toBe("2026-09-21 00:00");
  });

  it("leaves an SGT-offset instant on the same wall clock (the fresh shape)", () => {
    expect(renderDigestTime("2026-09-21T00:00:00+08:00")).toBe("2026-09-21 00:00");
  });

  it("prints the same string for both shapes of one instant", () => {
    // The whole point: an event must not read differently on the day it was
    // paid for versus the day it was served from cache.
    expect(renderDigestTime("2026-09-20T16:00:00+00:00")).toBe(
      renderDigestTime("2026-09-21T00:00:00+08:00"),
    );
  });

  it("keeps a real clock time intact", () => {
    expect(renderDigestTime("2026-05-10T11:30:00.000Z")).toBe("2026-05-10 19:30");
  });

  it("shows a malformed timestamp verbatim rather than blanking it", () => {
    // Unchanged behaviour: a broken value is exactly what this column exists
    // to reveal, so it must not be swallowed.
    expect(renderDigestTime("not a date")).toBe("not a date");
    expect(renderDigestTime("")).toBe("");
  });
});
