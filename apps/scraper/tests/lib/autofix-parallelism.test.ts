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
 * The call sites are found, not listed: every file under `src/` that calls one
 * of the helpers below is checked, so moving or splitting a file keeps it
 * guarded, and a new call site is guarded the day it lands. Today that is
 * `lib/store/upsert.ts` (the occurrence backstop, the loop with the largest fan-out),
 * `lib/price/price-enrichment.ts` (visitsg and mandai), `sources/sistic.ts`,
 * `sports-hub.ts`, `nparks.ts` and `gardens-by-the-bay.ts`.
 *
 * Rename blockers: the helper names in `HELPERS`, `mapWithConcurrency` and
 * `DEEPSEEK_CONCURRENCY`. Renaming one fails this file with a message that says
 * so; update this file in the same commit.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "../../src");

/** The DeepSeek-bearing helpers a scraper fans out over a batch of events. */
const HELPERS = ["applyDateAutoFix", "applyPriceAutoFix", "applyOccurrenceAutoFix"];

const SOURCES = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".ts"))
  .sort()
  .map((file) => ({ file, src: readFileSync(join(ROOT, file), "utf8") }));

/** Every (file, helper) pair where the file calls the helper it does not define. */
const CALL_SITES = SOURCES.flatMap(({ file, src }) =>
  HELPERS.filter(
    (helper) => src.includes(`${helper}(`) && !new RegExp(`function\\s+${helper}\\s*\\(`).test(src),
  ).map((helper) => ({ file, helper, src })),
);

for (const helper of HELPERS) {
  if (!SOURCES.some(({ src }) => new RegExp(`export async function ${helper}\\(`).test(src))) {
    throw new Error(`${helper} is no longer defined under src/: renamed? Update HELPERS.`);
  }
  if (!CALL_SITES.some((site) => site.helper === helper)) {
    throw new Error(`no call site of ${helper} under src/: renamed or removed? Update HELPERS.`);
  }
}

describe("inline autofix call sites run DeepSeek calls in parallel", () => {
  for (const { file, helper, src } of CALL_SITES) {
    it(`${file} drives ${helper} through mapWithConcurrency`, () => {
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
    for (const { file, src } of CALL_SITES) {
      expect(src, `${file} should use the shared DEEPSEEK_CONCURRENCY cap`).toMatch(
        /DEEPSEEK_CONCURRENCY/,
      );
    }
  });
});
