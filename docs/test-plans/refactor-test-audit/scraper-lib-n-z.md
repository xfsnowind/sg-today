# Test audit: apps/scraper/tests/lib/[n-z]*.test.ts (top level)

## Summary
44 files, 639 tests. All 44 were opened. Verdicts are per file. Per-test actions are in the TSV.

| Verdict | Files | Tests in those files | Tests that actually need work |
| --- | --- | --- | --- |
| KEEP | 17 | 196 | 0 (orchestrator needs one missing mock added) |
| KEEP-TIDY | 9 | 102 | setup and helper cleanup only |
| MERGE | 8 | 60 | 0 lost. The 8 files collapse into 5 existing files |
| REWRITE | 10 | 281 | about 50 (schedule-parser 18, occurrence-text-parser 13, price-enrich-hydrates 5, validator ~6, price-runner 2, price-fix-respects-asked 2, one each in upsert, sistic-on-sale, sitemap-parser, sports-hub-onsale) |
| DELETE | 0 | 0 | 8 individual tests are exact or subsumed duplicates (listed below) |

Individual tests to delete (all are duplicates; delete only during the merge):
- occurrence-classifier.test.ts:114 duplicates :41.
- rule-engine.test.ts:261, :295 and :365 duplicate rule-engine-save-dedup.test.ts:49/:65/:82. rule-engine.test.ts:87 is subsumed by rule-engine-failure-visibility.test.ts:93.
- price-auto-fix.test.ts:131 and price-autofix-rule-independence.test.ts:167 assert the same thing. Keep one.
- rule-validator-date-only.test.ts:89 duplicates rule-validator-selfcheck.test.ts:123.
- sistic-on-sale.test.ts:159 is subsumed by :237.

No test file targets dead code. knip.json lists no file under apps/scraper/src/lib.

Runs used: 2 of 10. schedule-parser and occurrence-text-parser pass (155 tests). sports-hub-fetch-telemetry, sistic-fetch-telemetry and sports-hub-onsale pass (15 tests).

## Patterns

**1. `toBeDefined()` on a nullable field proves nothing.** `ScheduleResult.start` is `string | null`, and `toBeDefined()` passes on null.
- schedule-parser.test.ts:131, :139, :147, :161, :208, :245, :332, :348, :364, :372, :411, :453, :461.
- schedule-parser.test.ts:470 is titled "returns null" but asserts `r === null || r.date !== undefined`, which is always true.
- occurrence-text-parser.test.ts:829 asserts inside `if (result)`, so a null result passes.

**2. Set checks that cannot catch a leak.** `toContain` per weekday passes when extra days leak in. occurrence-text-parser.test.ts:733 shows that leak is a real bug class.
- occurrence-text-parser.test.ts:264 (Tue-Fri listed one by one), :344, :691, :801.
- schedule-parser.test.ts:41-63 uses `arrayContaining`. Only :42 also checks an absent day.

**3. The mock answers whatever the query is.** The real filter or order can be deleted and the test stays green.
- price-fix-respects-asked.test.ts:74 passes if any string argument mentions `price_asked_at`. An inverted filter passes. :80 uses empty rows, so `{fixed:0}` holds regardless.
- price-runner.test.ts:104 feeds rows already sorted. The mock ignores `.order("priority")`.
- rule-validator*.test.ts use `mockReturnThis` chains, so the sampling filters (source, review_status, limit) are never checked.

**4. The title claims an effect that is never asserted.**
- upsert.test.ts:977 "applies cached categories via UPDATE" never looks at `mockUpdate`.
- sistic-on-sale.test.ts:358 asserts `console.error`. The digest-bound `recordStructureWarning({selector:"detailFetchBudget"})` (sistic.ts:766) has no test anywhere (rg).
- sitemap-parser.test.ts:39 says it "ignores image:loc" but asserts only that the page URL is present.

**5. Tests that depend on the real clock.**
- validator.test.ts:38 uses 2027-06-01 as "future", and :5, :16, :74, :134, :196 and :207 use 2028-06-15. They go red in mid-2027 and mid-2028.
- schedule-parser.test.ts:320 and :434 ("picks upcoming") read the real clock and only assert not-null.
- sports-hub-fetch-telemetry.test.ts uses the 2026-08-24 fixture without the clock pin that sports-hub-onsale.test.ts:83 added after that suite broke in October.

**6. Stale or dead setup.**
- price-autofix-rule-independence.test.ts:40 mocks `../../src/lib/deepseek-price-cache.js`. That module does not exist and nothing imports it.
- price-asked-state.test.ts:55-64 says the dedup cache "exposes no reset hook". `clearScrapeSessionDedup()` exists (scrape-session-dedup.ts:30).
- upsert.test.ts re-stubs `mockIn` and `mockUpsertSelect` in about 25 tests with the values beforeEach already sets (e.g. :200, :222, :259, :374).

**7. Tests for src/sources/ live in tests/lib.** sistic-fetch-telemetry, sistic-on-sale, sports-hub-fetch-telemetry and sports-hub-onsale all test `src/sources/*.ts`. They belong in tests/sources/ next to sistic*.test.ts and sports-hub*.test.ts.

## Shared helpers worth extracting

**A PostgREST fake.** One in-memory fake that records ops and honours eq/in/is/not/or/order/range. It replaces about 14 hand-built chains:
- upsert.test.ts:16-39 and upsert-keyword-usage.test.ts:22-32.
- rule-engine.test.ts:119-129, :162-170, :193-201, :209-217, :226-248.
- price-runner.test.ts:36-48 and :81-93 (jscpd clone).
- onsale-extract.test.ts:64-98.
- persist-occurrences.test.ts:12-24 and persist-occurrences-orphan-guard.test.ts:48-55.
- occurrence-backstop-truncation.test.ts:56-66.
- upcoming-releases.test.ts:41-49.
- rule-validator.test.ts:46-69, rule-validator-selfcheck.test.ts:37-46 and rule-validator-date-only.test.ts:29-38 (jscpd clone).
- The recorders in price-asked-hydrate.test.ts:25-47, price-fix-respects-asked.test.ts:24-45 and sistic-on-sale-incremental.test.ts:36-63 already show the shape the fake should have.

**A source-scraper mock preamble.** It mocks supabase, upsert, persist-occurrences, inline-autofix, abandoned-rows and date-handler.
- sistic-fetch-telemetry.test.ts:20-33, sistic-on-sale.test.ts:5-9, sports-hub-fetch-telemetry.test.ts:30-44 and sports-hub-onsale.test.ts:24-41.
- jscpd finds clones of it in tests/sources/sistic-pagination-cap.test.ts:13-25 and tests/sources/sports-hub-aem.test.ts:40-61.

**A sportshub `stubFetch(listing, detail)` helper.** Copy sports-hub-onsale.test.ts:58-67. The same code is inlined at sports-hub-fetch-telemetry.test.ts:64, :82, :99, :121 and sports-hub-onsale.test.ts:196.

**A `makeRule()` / DateFormatRule builder.** rule-engine.test.ts:19 and rule-engine-failure-visibility.test.ts:28 each build one. The merge removes the second.

**Env-flag save/restore.** The `process.env.X = "0"; try { } finally { restore }` block appears in price-asked-hydrate.test.ts:162, price-asked-state.test.ts:247 and :268, upsert.test.ts:558 and :577, and sports-hub-onsale.test.ts:135 and :146. Use `vi.stubEnv` with `vi.unstubAllEnvs`.

## Coverage gaps
Each gap was checked with `rg` over apps/scraper/tests and scripts.

1. `src/lib/price/price-runner.ts` `savePricePattern`. Covered by `price-runner-save-dedup.test.ts` (#84) over a stateful `price_patterns` fake; four other files only mock it.
   - It upserts with `onConflict: "source,pattern_name"`. rule-engine dropped that model-chosen key on 2026-08-10 after 71 duplicate rules piled up (rule-engine-save-dedup.test.ts header). price_patterns can drift the same way.
   - `loadPricePatterns` has no created_at tie-break. rule-engine added one on 2026-10-11 to fix nondeterministic rule order.
   - Add a characterization test first (payload, conflict key, throw on error). Changing the key is a MODIFY that needs the four-step audit.
2. `src/lib/health/zero-streaks.ts` `getZeroStreaks`. `zero-streaks-pagination.test.ts` (#85) covers the paged read past the 1000-row clamp, tied `started_at` values and a failed page.
   - It drives the subject-line escalation, CLAUDE.md rule 3.
   - It computes "today" with a manual `Date.now() + 8 * 3600 * 1000` (zero-streaks.ts:38 and :135), which CLAUDE.md forbids.
   - Still untested: the 90-day window and the SGT day boundary.
3. Orchestrator digest health inputs. orchestrator.test.ts does not mock `zero-streaks.js`, so `getZeroStreaks` runs against the `supabase: { from: vi.fn() }` stub (:147).
   - The #238 describe feeds it a failing `scraper_runs` chain and asserts `digest.health.zeroStreaks` (`{}`) and `zeroStreaksReadFailure`. No test asserts the streaks of a successful read through the orchestrator.
   - `occurrenceFallbackHits` is never asserted. email-health-summary.test.ts covers only the rendering.
   - Add an `occurrenceFallbackHits` assertion and a successful-read case to orchestrator.test.ts.
4. `src/lib/health/occurrence-fallback-stats.ts`. No test.
   - upsert.test.ts:1696 runs the non-atomic fallback but does not assert that `recordOccurrenceFallback` fires. That counter is what puts the "Occurrence RPC fallback hits" line in the digest (email.ts:907).
   - Add an assertion to the existing fallback test.
5. sistic detail-budget structure warning (`selector: "detailFetchBudget"`, sistic.ts:805). rg finds 0 test hits. A budget truncation that only reaches stdout is the silent-failure class CLAUDE.md forbids. Fix sistic-on-sale.test.ts:358.
6. `src/lib/deepseek/reasoning-usage.ts` `sumReasoning`. No direct test (rg finds 0 hits in tests). It runs inside `deepseek-stats` and the category re-ask; `category-fix-output-ceiling.test.ts:193` (#77) asserts one number-plus-number sum through `getStats()`. CLAUDE.md calls `usage.reasoning` the first thing to read when a bill moves. Add a small unit test covering undefined plus undefined and number plus undefined.
7. `src/lib/onsale/on-sale-tiers-column.ts`. Covered only indirectly through sports-hub-onsale.test.ts:131. Add a unit test like on-sale-column.test.ts. A wrong default loses whole batches.
8. Sampling query of `src/lib/rules/rule-validator.ts`. Which history rows are replayed (source filter, review_status set, limit, order) is never asserted, because all three files use `mockReturnThis`. Add a contract test with the recorder fake.
9. Ordering and filtering in `src/lib/price/price-runner.ts` `loadPricePatterns`. The `is_active` filter and the `priority` order are unasserted (pattern 3). The ReDoS skip in `tryPricePatterns` (`isRegexPatternSafe`) has no price-side test.

Out of slice but relevant: run-daily and scraper-schedule tests live at tests/run-daily.test.ts and tests/scraper-schedule.test.ts, not in tests/lib. They were not audited here.

## Refactor safety
These tests break on a pure internal reshape (moved files, renamed exports, merged helpers) while observable behavior stays the same. Rewrite them first, or move them in the same commit as the code.

- **orchestrator.test.ts:98-172.** The audit keeps this file (verdict KEEP in the TSV): most of its tests assert the digest payload. What breaks on a reshape is its mock list, so it is moved in the same commit as the code, not rewritten. It has 26 `vi.mock` calls on module paths and named exports, one per source (`scrapeEventbrite` and so on) plus scrape-session-dedup, category-fix-buffer, runner, cleanup-eventbrite, email, deepseek-stats, active-rules, health-history and supabase.
  - Moving or renaming any source file or export breaks the suite.
  - The call-order tests (:193, :205, :353, :367) record calls on `clearScrapeSessionDedup`, `flushAll`, `purgePastEventbriteEvents` and `resetStats`. Folding any of these into another module breaks them even if the digest is unchanged.
  - Keep the invariants, but assert them through the digest where possible. For example, flushed fixes should appear in `digest.category.fixed`.
- **upsert.test.ts and upsert-keyword-usage.test.ts.**
  - The hand-built builder shapes `.from().select().eq().in()`, `.upsert().select()` and `.update().eq()` mean that reordering `.eq/.in` breaks every test.
  - :320 and :512 compare the exact select column string.
  - They mock five sibling lib modules by path (category-fix-buffer, inline-autofix, deepseek-category-cache, deepseek-stats, category-keyword-cache) and assert `enqueueSuspicious` and `applyOccurrenceAutoFix` call shapes. Merging those modules into upsert breaks them.
  - The PostgREST fake removes the first class of breakage. The enqueue assertions are acceptable, because they are the hand-off to the category pipeline.
- **Every nested-chain mock listed under Shared helpers** (rule-engine, price-runner, onsale-extract, persist-occurrences x2, occurrence-backstop-truncation, upcoming-releases). These break on any change to the order of builder calls.
- **Path-mocked lib dependencies in the source-scraper suites:** sistic-fetch-telemetry, sistic-on-sale, sports-hub-fetch-telemetry and sports-hub-onsale. Merging upsert with persist-occurrences, or date-handler with inline-autofix, leaves a stale mock. The real module then loads and hits `supabase.ts`, which throws at import.
- **price-asked-state.test.ts:25-36 and occurrence-backstop-truncation.test.ts:34-66.** They mock deepseek.js, price-auto-fix.js, auto-fix.js and autofix-buffer.js by path and export name. Re-exporting `callDeepSeekWithFailure` from another module breaks them.
- **Deliberate source-text guards.** These are correct to keep, but they must be edited alongside any move:
  - price-enrich-hydrates.test.ts hard-codes `sources/stb.ts` and `sources/mandai.ts`.
  - structure-warnings.test.ts:109 expects exactly `["sources/luma.ts"]`.
  - persist-occurrences.test.ts:93 scans `src/sources`.
  - Renaming `hydratePriceAskState`, `applyPriceAutoFix` or `upsertOccurrences` breaks them.
- **rule-safety.test.ts:2-3** imports through both `src/lib/rules/rule-safety.js` and `@sg-today/rule-safety`. Collapsing the re-export breaks one of the two import paths.

## Not opened
None. All 44 files were read.
- Read in full: 42 files.
- occurrence-text-parser.test.ts (885 lines): read 1-370 and 600-800, then skimmed the rest by test title (grep) after confirming the pattern was uniform.
- schedule-parser.test.ts (683 lines): read 1-170, 300-330 and 430-510, then skimmed the rest by title and a grep for weak assertions (`toBeDefined`, `arrayContaining`).
