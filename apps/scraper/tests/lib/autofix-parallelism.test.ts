/**
 * The inline autofix loops must run their DeepSeek calls with bounded
 * PARALLELISM, not one-at-a-time.
 *
 * The defect (observed 2026-08-09/08-10): every call site was a `for await`
 * loop, so event N+1's DeepSeek call didn't start until event N's returned.
 * `DEEPSEEK_TIMEOUT_MS` is 300000 and timeouts are deliberately never retried,
 * so a group with nine fully-timed-out calls burned 45 minutes of wall clock
 * and produced NO log output for the duration. The calls are independent per
 * event — nothing required the ordering.
 *
 * These are source-file guards rather than behavioural tests of each scraper.
 * The defect is *which construct* the call site uses, and reproducing it
 * behaviourally would mean booting six scrapers against mocked HTTP. A guard
 * that pins the construct catches a regression to `for await` directly, which
 * is the failure mode that matters: it would silently restore 45-minute stalls
 * with no other failing test and no wrong data.
 *
 * `upsertEvents`' occurrence backstop is covered here too — it is the loop with
 * the largest fan-out (every recurring event in the batch).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "../../src");

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

/** Call sites that fan a DeepSeek-bearing helper out over a batch of events. */
const PARALLEL_CALL_SITES: Array<{ file: string; helper: string }> = [
  { file: "lib/upsert.ts", helper: "applyOccurrenceAutoFix" },
  { file: "sources/sistic.ts", helper: "applyDateAutoFix" },
  { file: "sources/sports-hub.ts", helper: "applyDateAutoFix" },
  { file: "sources/nparks.ts", helper: "applyDateAutoFix" },
  { file: "sources/gardens-by-the-bay.ts", helper: "applyDateAutoFix" },
  { file: "sources/stb.ts", helper: "applyPriceAutoFix" },
  { file: "sources/mandai.ts", helper: "applyPriceAutoFix" },
];

describe("inline autofix call sites run DeepSeek calls in parallel", () => {
  for (const { file, helper } of PARALLEL_CALL_SITES) {
    it(`${file} drives ${helper} through mapWithConcurrency`, () => {
      const src = read(file);
      expect(src, `${file} should import the bounded-parallelism helper`).toMatch(
        /mapWithConcurrency/,
      );
      // The helper must be invoked from inside a concurrency-bounded worker,
      // never from a bare sequential loop. Deliberately not a proximity window:
      // nparks' worker body carries a ~600-char P0c comment between the two, and
      // a character budget would be measuring comment length, not structure.
      const firstMap = src.indexOf("mapWithConcurrency(");
      const helperCall = src.indexOf(`${helper}(`, firstMap);
      expect(firstMap, `${file} should call mapWithConcurrency(...)`).toBeGreaterThan(-1);
      expect(
        helperCall,
        `${file} should invoke ${helper} after entering mapWithConcurrency`,
      ).toBeGreaterThan(firstMap);
    });

    it(`${file} does not await ${helper} inside a for-loop`, () => {
      const src = read(file);
      // The exact regression: `for (const ev of ...) { await applyXAutoFix(...) }`.
      // Allow up to ~400 chars of guard clauses between the `for` and the await,
      // which is what these loops actually contain.
      const serialLoop = new RegExp(
        `for\\s*\\([^)]*\\)\\s*\\{[\\s\\S]{0,400}?await\\s+${helper}\\(`,
      );
      expect(src, `${file} still awaits ${helper} sequentially inside a for-loop`).not.toMatch(
        serialLoop,
      );
    });
  }

  it("the concurrency cap is a shared named constant, not per-file magic numbers", () => {
    // One knob for upstream API pressure. Divergent per-file literals would make
    // the effective fan-out (sum across concurrent sources) impossible to reason
    // about against DeepSeek's RPM ceiling.
    for (const { file } of PARALLEL_CALL_SITES) {
      expect(read(file), `${file} should use the shared DEEPSEEK_CONCURRENCY cap`).toMatch(
        /DEEPSEEK_CONCURRENCY/,
      );
    }
  });

  it("keeps the throttle's serialized spacing intact", () => {
    // Parallelism at the call sites is safe ONLY because acquireThrottleSlot
    // still spaces request STARTS process-wide. Removing that gate would turn
    // bounded parallelism into a 429 cascade (2026-05-02 audit).
    const src = read("lib/deepseek.ts");
    expect(src).toMatch(/await acquireThrottleSlot\(minIntervalMs\)/);
    expect(src).toMatch(/throttleChain = slot\.catch/);
  });
});
