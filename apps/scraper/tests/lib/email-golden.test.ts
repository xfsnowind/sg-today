import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HEADLINE_RUNS, RUNS, SILENT_RUNS } from "./digest-runs.js";
import { renderDigest, type DigestRun, type SentDigest } from "./render-digest.js";

/**
 * Golden files for the digest email: the subject, the whole text part and the
 * whole HTML part of the runs in `digest-runs.ts`, which together reach every
 * branch that renders. They are the proof that a reshape of the digest changed
 * no output: any difference in a golden is a change in the email.
 *
 * To re-record after an intended change: `pnpm exec vitest run
 * tests/lib/email-golden.test.ts -u`, then read the diff of every file.
 */

/** A UTF-8 file cannot hold half a surrogate pair, so it is written as its escape. */
const storable = (s: string) =>
  s.replace(/\p{Surrogate}/gu, (half) => `\\u${half.charCodeAt(0).toString(16)}`);

async function sent(run: DigestRun): Promise<SentDigest> {
  const mail = await renderDigest(run);
  if (!mail) throw new Error("no digest was sent");
  return mail;
}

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

  for (const [name, run] of Object.entries(RUNS)) {
    it(`renders the ${name} run as recorded`, async () => {
      const { subject, text, html } = await sent(run);
      const golden = `./__golden__/email/${name}`;
      await expect(`${subject}\n`).toMatchFileSnapshot(`${golden}.subject.txt`);
      await expect(storable(text)).toMatchFileSnapshot(`${golden}.txt`);
      await expect(storable(html)).toMatchFileSnapshot(`${golden}.html`);
    });
  }

  it("names the most urgent cause in the subject, the text and the HTML", async () => {
    const seen: string[] = [];
    for (const [run, health] of HEADLINE_RUNS) {
      const { subject, text, html } = await sent({ digest: { health } });
      seen.push(
        `# ${run}`,
        subject,
        text.split("\n").find((line) => line.startsWith("  ▸ Health:")) ?? "(no headline)",
        html.match(/<div style="[^"]*"><strong>.*?<\/div>/s)?.[0] ?? "(no banner)",
        "",
      );
    }
    await expect(seen.join("\n")).toMatchFileSnapshot("./__golden__/email/headlines.txt");
  });

  for (const [name, run] of Object.entries(SILENT_RUNS)) {
    it(`sends nothing for a run with ${name}`, async () => {
      expect(await renderDigest(run)).toBeNull();
    });
  }
});
