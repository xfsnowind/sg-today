# Test audit: apps/scraper/tests/lib/[e-m]*.test.ts + tests/lib/handlers/

Slice: 58 files, 1,197 tests by inventory count (28 top-level files, 30 handler files). I opened all 58. Of the large files, `email-highlights.test.ts` (1,349 lines) and `email.test.ts` (1,468 lines) were read in full for the first 170-420 lines and the last 200-370 lines; the middle was skimmed by title list (`rg "it\("`) and spy-assertion grep, because the pattern is uniform (send digest, regex the payload). `inline-autofix.test.ts` was read for lines 1-260 and 520-1125, and skimmed by title in between. Every other file was read in full. One test run: `tests/lib/handlers/sistic.test.ts` (109 passed), to confirm the real-clock session tests still pass with every 2026 date in the past.

## Summary

| verdict | files | tests in those files | tests actually affected |
| --- | --- | --- | --- |
| KEEP | 26 | 446 | 0 |
| KEEP-TIDY | 14 | 308 | about 8 deleted (exact duplicates, coverage-only mocks, a wall-clock bound), rest only helper extraction |
| MERGE | 5 | 185 | 85 moved out of sistic.test.ts, 16 moved and 26 deleted from source-parsers.test.ts, 34 kallang tests merged into one file (1 deleted) |
| REWRITE | 6 | 111 | about 22: inline-autofix 12, cached-negative 3, stb 3, jsonld-event-safe 2, mandai-price 1, extraction-report 1 |
| DELETE | 7 | 147 | 116: onepa-sessions 29, onepa-price 10, onepa 39 of 70, natgallery 13, esplanade 6, inline-rule-learning 9 + 10 |

Net effect if all of it is applied: about 150 fewer tests and no lost case. Every deletion is either dead code (rg proof in the TSV), a case-for-case duplicate, or an assertion that cannot fail.

## Patterns

**1. Tests outlive the code they cover.** knip shows no dead files here because tests count as importers. These are only reachable from tests:
- `src/lib/handlers/onepa-price.ts` and `onepa-sessions.ts`. Their only caller went in `8b4de9d9` (2026-05-20, "Detail-page enrichment ... gone"). 39 tests.
- `onepa.ts`: `parseOnePADate`, `parseOnePAEndDate`, `combineDateAndTime` and `parseRecurringWithMonthRange` are exported but nothing calls them (`tests/lib/handlers/onepa.test.ts:12-214,332-407`, `source-parsers.test.ts:138-203`). `handle` is live only through `date-handler.ts`, and the OnePA scraper no longer calls `extractDateTime`. Only `src/scripts/audit-rules.ts` reaches it.
- `natgallery.ts parseDateString` and `esplanade.ts parseDateString`: no importer outside tests.
- `src/lib/inline-rule-learning.ts`: no caller. It is kept on purpose (`inline-rule-learning.test.ts:197-203`). That leaves 19 tests guarding a parked helper.

**2. The handler tests cover the wrong module.** `handlers/sistic.test.ts:245-918` (85 tests) covers `date-utils` and `schedule-parser`, not SISTIC. I measured the overlap: 24 of 49 HTML inputs already appear verbatim in `schedule-parser.test.ts`, and 10 of 16 time inputs in `date-utils.test.ts`. `source-parsers.test.ts` is a grab-bag of four handlers, and 14 of its cases duplicate the per-handler files.

**3. Copied stub tests.** "`handle()` always returns null" ×3 appears in `esplanade.test.ts:23`, `stb.test.ts:84`, `natgallery.test.ts:84` and `sentosa.test.ts:105` (jscpd: sentosa↔stb, natgallery↔stb, esplanade↔natgallery). Same input, same output, four copies.

**4. Near-identical parsers, near-identical tests.** `gbtb.parseDateRange`, `nparks.parseDateRange` and `sportshub.parseDateString` (plus the dead onepa pair) each get their own copy of the same cases: plain range, en-dash, em-dash, cross-year, single date, unknown month, fallback. Examples: `gbtb.test.ts:19-59`, `nparks.test.ts:6-46`, `sportshub.test.ts:12-71`. The fallbacks really do differ (gbtb and nparks return today, sportshub returns `[null,null]`), so only a table-driven file keeps every case: one row per input, one expected column per handler. That file would lose nothing, and it is the characterization net a parser consolidation needs. The weekday-prefix and "to" separator cases differ between handlers today, so keep them as explicit rows.

**5. Coverage-chasing global mocks.** These swap a global to force a branch that real input cannot reach: `stb.test.ts:71` (`Date.UTC = () => NaN`), `sentosa.test.ts:79` (replaces `globalThis.Date`), and `onepa.test.ts:190-214`. No coverage threshold is enforced (`apps/scraper/vitest.config.ts` has no `thresholds`), so these buy nothing.

**6. Loose assertions.**
- In `sistic.test.ts`, `toBeDefined()` on `start`/`date` passes for `null`. There are 28 of them, for example :322, :340, :449, :585.
- `mandai-price.test.ts:108-109` uses `<=33` / `>=48`.
- `natgallery.test.ts:79` uses `toBeTruthy`.
- `email.test.ts:355-357`: `/Category/` matches the AT A GLANCE line.
- `stb.test.ts:25` asserts `not.toBeNull` under a title that says null.

**7. Real-clock time bombs and flakes.**
- `jsonld-event-safe.test.ts:13,19`: `2031-03-02T00:00` against the 365-day rule. These fail from about March 2030.
- `gbtb.test.ts:127-149` and `nparks.test.ts:49-71` compute "today" outside the call, so they race at UTC midnight.
- `map-with-concurrency.test.ts:63` asserts a wall-clock bound of under 180ms.

**8. Five JSON-LD readers, each with its own `@graph` / array / malformed tests:** `jsonld-extractor.test.ts:52-105`, `jsonld-event-safe.test.ts:98-216`, `_price-base.test.ts:100-191`, `sportshub.test.ts:168-326` and `esplanade-price.test.ts:15-55`. The tests are fine. If the refactor merges the readers, a shared contract table should come first.

## Shared helpers worth extracting

- **Digest send-and-capture**, roughly `sendDigest(digest) → {subject, text, html}` plus `baseDigest(overrides)`. The health-only half exists: `renderHealthDigest(health)` in `tests/lib/render-digest.ts`, used by `ended-rows.test.ts`, `fetch-failure-stats.test.ts` and `sources/sentosa.test.ts`. The rest is inlined or privately copied in `email.test.ts` (about 55 sites), `email-highlights.test.ts:37-90`, `email-health-summary.test.ts:32-54` and `email-warning-history.test.ts:29-49` (both clones of `renderHealthDigest`), `email-escalation-markers.test.ts:52-80`, `email-category-batch-detail.test.ts:43-83`, `email-learn-section.test.ts:34-79` (clone), `email-call-count-table.test.ts:12-55` and `email-call-reconciliation.test.ts:32-47,178-202`. With the helper, a move of `email.ts` edits one import, not about 170 dynamic `import("../../src/lib/digest/email.js")` calls.
- **DeepSeekStats builder**: `statsWith` in email-category-batch-detail:43 and email-learn-section:34, `stats()` in email-call-count-table:24, and inline in email-call-reconciliation:186.
- **Supabase chain mock**: `resetSupabaseMockToDefault` in `inline-autofix.test.ts:69`, the builder in `ended-rows.test.ts:29-64`, `mockChain` in `extraction-report.test.ts:3-15`, and `mockFrom` in `health-history.test.ts:3-8,442-501`.
- **Fixed SGT clock** (fake timers plus a `TODAY_UTC_MIDNIGHT` constant): gbtb.test.ts (its own `freezeClockAt` at :7 and two inline blocks), nparks.test.ts (3), source-parsers.test.ts:262 (inline fake timers), sentosa.test.ts:47 (`todaySgtMidnight`).
- **Fixture loaders**: `fx = (n) => loadFixture("kallang", ...)` is redefined in sportshub-price-table:26, sportshub-match-split:35, kallang-detail-bleed:35 and kallang-onsale-signature:47. Three files hand-roll `readFileSync` instead of using `tests/fixtures/_helpers/load.js`: sportshub-dates-panel:39, nparks-price:10, esplanade-next-data:10.
- **The 5 `vi.mock` blocks plus `GOOD_RULE`** are cloned between `inline-rule-learning.test.ts:13-40` and `-visibility.test.ts:23-54`. This goes away if both are deleted.
- **One table-driven stub test** for the null `handle()` handlers (pattern 3).

## Coverage gaps

- **`src/lib/digest/email.ts` (2,868 lines).**
  - Untested: the whole document. The 10 files only check substrings and regexes, about 190 of them.
  - Why it matters: a reshape that reorders sections, changes spacing or drops a line nobody grepped for still passes. This module is the likeliest refactor target in the slice.
  - Add: golden-file characterization of `text` and `html` for 3 digests: a quiet run, the 2026-12-15 health shape (`email-health-summary.test.ts:74` `TODAY`), and a heavy DeepSeek run (`email-highlights.test.ts:48`).
- **`src/lib/autofix/inline-autofix.ts` ↔ `src/lib/autofix/auto-fix.ts` contract.**
  - Untested: every `applyDateAutoFix` test in my slice mocks `auto-fix.js` and hand-writes its result shape (`resolved` / `answered` / `deepseekResponse`). If `processAutoFix` changes that shape, these tests stay green. I did not check whether files outside the slice drive the real chain.
  - Why it matters: `inline-autofix-cached-negative.test.ts` exists because that exact shape boundary nearly shrank the review queue.
  - Add: a contract test with only `callDeepSeek` (or fetch) stubbed, running date → review_status → buffer end to end.
- **`src/lib/dates/date-handler.ts` `sourceHandlers` dispatch.**
  - Untested: the mapping from source key to handler module ("national-gallery" → natgallery.ts, "stb", "esplanade", "sentosa", "onepa", "mandai"). `rg` for those keys in `tests/lib/date-handler.test.ts` finds nothing, and the stub tests call `handle` directly.
  - Why it matters: a file move or rename breaks the lazy `import()` paths at runtime, not at compile time.
  - Add: a contract test that runs `extractDateTime(text, key)` per key and asserts no throw plus the expected layer result.
- **`src/lib/handlers/natgallery-when.ts` `extractWhenBlock`.**
  - Untested: no direct test (`rg extractWhenBlock tests` finds nothing). `tests/sources/national-gallery.test.ts:292-364` covers only "Ongoing" and one parsable line. `<br>` → `" | "` session splitting, en/em-dash normalisation and entity decoding are unpinned.
  - Add: unit tests from real NatGallery When-block markup.
- **`src/lib/handlers/kallang-detail.ts` `dropEscapedDataLayer`.**
  - Untested directly: only through the `body()` pipeline in `kallang-onsale-signature.test.ts:47` plus one doubling check at :109.
  - Add: one unit test per input shape: an escaped blob, no blob, and an attribute-only form.
- **`src/lib/handlers/stb.ts` `parseDate`.**
  - Gap: month and day are not validated, and the test pins the rollover (`15-04-2026` → `2027-03-04`).
  - Fix it in a code change, with a failing test first (CLAUDE.md TDD).

## Refactor safety

These would fail on a pure internal reshape (moves, renames, helper merges) with the output unchanged. Rewrite them before the refactor touches their modules.

- `inline-autofix.test.ts`: it mocks `auto-fix.js`, `price-auto-fix.js`, `deepseek.js`, `deepseek-cache.js` and `supabase.js`, and about 12 tests assert `processAutoFixMock` / `processPriceAutoFixMock` call counts or args. Merging or renaming `processAutoFix` breaks them.
- `inline-autofix-cached-negative.test.ts`: mocks `autofix-buffer.js` and `scrape-session-dedup.js` and asserts `recordDateNeedsReview` args.
- `inline-rule-learning-visibility.test.ts` mocks `deepseek-stats.js recordLearnOutcome`. Moot if deleted.
- Supabase chain shapes: `health-history.test.ts:764` (`select().gte()`), `ended-rows.test.ts:31` (`select/eq/or/gte/range`), `extraction-report.test.ts:283` (exact select column string), and `inline-autofix.test.ts:69-92` (`select/eq/maybeSingle`, per table). Reordering builder calls or adding a `.order()` breaks them. The filter values are behaviour. The chain order is not.
- Identity and source-text pins:
  - `esplanade.test.ts:6` (`parseDateString toBe parseDateRangeString`).
  - `inline-rule-learning-text.test.ts:82-83` regexes `applyDateAutoFix(event, "sistic")` and `raw_date_text: ev.event_date` in `src/sources/sistic.ts`, so renaming the variable `event` breaks it.
  - `image-proxy-hosts.test.ts:27` regexes `const ALLOWED_HOSTS = new Set([` in the worker source.
  - The last two are deliberate guards. Keep them, but expect to update them in any rename.
- `email-highlights.test.ts` style-string regexes (`<h2 style="font:700 20px[^"]*color:#8250df`, `background:#f5f1fe;border-radius`, about 30 tests) survive only a byte-identical renderer. A template or renderer rewrite with the same visible result breaks them. A golden file plus a few semantic checks (headings, escaping, scope="col") would be sturdier.
- Path-coupled imports: about 170 dynamic `import("../../src/lib/digest/email.js")` calls in the email files (see the helper above).

## Not opened

None. All 58 files were opened. The partial reads of `email.test.ts`, `email-highlights.test.ts` and `inline-autofix.test.ts` are described at the top.
