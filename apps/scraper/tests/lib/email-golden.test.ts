import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScrapeDigest } from "../../src/lib/digest/email.js";
import { renderHealthDigest } from "./render-digest.js";

/**
 * Golden files for the digest email: the subject, the whole text part and the
 * whole HTML part of three runs, as `lib/digest/email.ts` renders them today. They are
 * the proof that a reshape of `email.ts` (SRUN-01, SRUN-02 in #69) changed no
 * output: any difference in a golden is a change in the email.
 *
 * Recorded before two open defects were fixed, so their fixes update these
 * files on purpose:
 * - #295 (fixed) moved a fetch failure with no HTTP status and a 5xx out from
 *   under the "upstream rejected the request" heading: the fetch-failure
 *   run's esplanade timeout and mandai 503 each sit under their own cause now.
 * - #275 changes the date part's "Active rules in DB" line. These health-only
 *   runs do not set `activeRuleCount`, so the line is absent here and the fix
 *   updates these files only if it renders a line when the count is absent.
 *
 * To re-record after an intended change: `pnpm exec vitest run
 * tests/lib/email-golden.test.ts -u`, then read the diff of every file.
 */

type Health = NonNullable<ScrapeDigest["health"]>;

const days = (n: number, isNew = false) => ({ days: n, atLeast: false, isNew });

/** What every daily run reports when nothing is wrong: activesg is a deliberate stub. */
const QUIET: Partial<Health> = {
  expectedEmptySources: ["activesg"],
  warningHistory: { firstRun: false, cleared: [] },
  eventbriteCleanup: { deleted: 4, checked: 132, cancelled: 1, failures: [] },
};

const RUNS: Record<string, Partial<Health>> = {
  healthy: QUIET,
  "zero-streak": {
    ...QUIET,
    // esplanade is past ZERO_STREAK_ALERT_DAYS (3) and escalates the subject;
    // mandai's first dry day only watches.
    zeroFoundSources: ["esplanade", "mandai"],
    zeroStreaks: { esplanade: 56, mandai: 1 },
  },
  "fetch-failure": {
    ...QUIET,
    fetchFailures: [
      {
        source: "heritage-museum",
        status: 403,
        count: 2,
        urls: ["https://www.heritage.sg/whats-on", "https://www.heritage.sg/whats-on?page=2"],
        urlCount: 2,
        history: days(41),
      },
      {
        source: "esplanade",
        error: "TimeoutError: The operation was aborted due to timeout",
        count: 3,
        urls: ["https://www.esplanade.com/whats-on"],
        urlCount: 1,
        history: days(1, true),
      },
      {
        source: "mandai",
        status: 503,
        count: 1,
        url: "https://www.mandai.com/en/whats-on.html",
        history: days(2),
      },
    ],
  },
};

describe("digest golden files", () => {
  beforeEach(() => {
    // The digest reads the clock for "in N days" wording; pin it so the files
    // do not drift with the calendar.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T03:15:00+08:00"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  for (const [name, health] of Object.entries(RUNS)) {
    it(`renders the ${name} run as recorded`, async () => {
      const { subject, text, html } = await renderHealthDigest(health);
      await expect(`${subject}\n`).toMatchFileSnapshot(`./__golden__/email/${name}.subject.txt`);
      await expect(text).toMatchFileSnapshot(`./__golden__/email/${name}.txt`);
      await expect(html).toMatchFileSnapshot(`./__golden__/email/${name}.html`);
    });
  }
});
