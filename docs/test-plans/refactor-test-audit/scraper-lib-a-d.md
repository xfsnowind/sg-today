# Test audit: apps/scraper/tests/lib/[a-d]*.test.ts (top level)

67 files, 744 tests (static `it(` count from the inventory; autofix-parallelism expands to 16 at runtime). All 67 opened and read in full. No vitest runs used. One `tsx` probe of the pure `categorizeEvent` was run to confirm two proposed assertions hold on current code.

A file verdict names the file's dominant action. Single-test deletes and rewrites inside a KEEP-TIDY or MERGE file are listed in that row's `action`.

## Summary

| verdict | files | tests |
| --- | --- | --- |
| KEEP | 18 | 164 |
| KEEP-TIDY | 16 | 375 |
| MERGE | 21 | 122 |
| REWRITE | 12 | 83 |
| DELETE | 0 | 0 |

- No whole file is dead. knip lists no dead source file among the subjects. `rg` shows every subject has a live caller (`audit-db` via `src/audit.ts`, `backfill-category` via `scripts/backfill-category.ts`).
- 38 single tests can be deleted outright: they are exact duplicates or prove nothing. 3 more go once their replacement lands (`category-cache-title-wiring`).
- 21 files merge into 9 targets. The suite drops from 67 files to about 46 and loses no case.

Family splits:

| family | split by | verdict |
| --- | --- | --- |
| `auto-fix*` + `deepseek-negative-answer-cache` (6 files, one subject `processAutoFix`) | history (one file per feature date), same 5-module mock block copied 6 times | merge into `auto-fix.test.ts` |
| `categorize*` (4) | behaviour (keyword table / Step 0 DB matching / usage collector / tech tier) | keep; move the DB-aware describe into `categorize-db-keyword-matching` |
| `category-fix` pure helpers (`category-fix`, `-anchor-learning`, `-keyword-guard`, `-keyword-hyphen`, `-lane-partition`) | mostly behaviour per function; `keyword-hyphen` is history | keep, merge hyphen into `category-fix.test.ts` |
| `processBatch` files (`-fix-cache`, `-cache-confirmed`, `-output-ceiling`, `-thinking-disabled`, `-fix-stats`, `-batch-records-titles`, `-anchor-persist`, second half of `-fix-buffer`) | history; one 30-45 line mock harness copied 5 times | merge into 3 files (cache, request-shape, stats) |
| `category-fix-buffer` + `category-buffer-lanes` | history (lanes added then removed 2026-11-14) | merge |
| `deepseek-category-cache` + `category-cache-ttl` + `-title-fallback` | history | merge |
| `category-keyword-cache` + `-pagination` + `-usage-writeback` | history | merge |
| `date-utils` + `date-utils-iso-milliseconds` | history | merge; `date-handler` stays separate (behaviour) |
| `deepseek-cache` + `-clock-reset` + `-ttl-value` | history | merge |
| `deepseek-stats` + `-call-kind-buckets` + `-onsale-stats` + `-reasoning-aggregates` | history | merge |
| `deepseek.ts` transport (`deepseek`, `-throttle`, `-timeout-policy`, `-extraction-deadline`, `-retry-accounting`) | partly behaviour, partly history | merge `extraction-deadline` into `timeout-policy`; keep the rest |
| `deepseek.ts` truncation (`-failure-kinds`, `-truncation-escalation`, `-date-ceiling-calibration`) | history, identical inputs repeated | merge into one |

## Patterns

**Pattern 1. Asserting a spy on the stats recorder instead of reading `getStats()`.** Ten files mock `deepseek-stats.js` with a hand-listed export set and assert `recordCallDetail` / `recordLearnOutcome` / `recordDateCall` arguments. The real module is pure and in-process, so this buys nothing and has already hidden a bug. `deepseek-reasoning-tokens.test.ts:18-24` says so itself: the spy saw `usage.reasoning` while the aggregation dropped it. The hand-listed mock is also the stale-mock trap that `auto-fix-two-phase.test.ts:40-44` describes. Examples:
- `deepseek-retry-accounting.test.ts:23`
- `deepseek-learn-accounting.test.ts:41`, `:186` (`recordDateCall("sistic","learn")`)
- `auto-fix-learn-outcome.test.ts:60`
- `category-batch-records-titles.test.ts:16`

`deepseek.test.ts:445-637` and `category-fix-stats.test.ts` show the working alternative: `resetStats()` then `getStats().calls`.

**Pattern 2. Files split by date, with a copied harness and repeated cases.**
- `category-fix-cache.test.ts:144` and `:119` repeat `category-fix-cache-confirmed.test.ts:71`, `:97` and `:198` (jscpd: 29 + 21 cloned lines).
- `category-fix-output-ceiling.test.ts:107` and `:135` repeat `category-fix-thinking-disabled.test.ts:118` and `:146` (41-line clone).
- `deepseek-extraction-deadline.test.ts:56` repeats `deepseek-timeout-policy.test.ts:65`.
- `deepseek-failure-kinds.test.ts:126` and `deepseek-truncation-escalation.test.ts:136` send the same 403 "Blocked" input.

**Pattern 3. Source-text guards.** These tests regex the TEXT of production files.
- `autofix-parallelism.test.ts:33-95`: file paths, helper names, and `throttleChain = slot.catch`.
- `category-cache-title-wiring.test.ts:15-36`.
- `auto-fix-rule-feasible-gate.test.ts:168-190`: anchors on `function buildUserPrompt` and the string "TASK 3: If reusable, generate".
- `deepseek-split-rule-learning.test.ts:121-129`.

All but the per-site parallelism guards have a behavioural equivalent nearby: rendered prompt in the fetch body, `callDeepSeek.mock.calls[1][2].learnRule`, the cache-write title argument.

**Pattern 4. Tests that prove nothing.**
- `category-fix.test.ts:17-73` tests a copy of the predicate written inside the test.
- `categorize.test.ts:974` calls the same function twice without `dbKeywords`.
- `category-title-key.test.ts:8-10` compares two identical literals.
- `category-sticky-loop.test.ts:108-129` asserts the category the bleed would also produce.
- `abandoned-rows.test.ts:119-127` feeds no rows, and its mock ignores the filter it claims to test.

**Pattern 5. Loose assertions.**
- `date-handler.test.ts:43` and `:52` (`toBeDefined` passes on `null`).
- `date-utils.test.ts:123`.
- `category-anchor-learning.test.ts:62` (`/null/`) and `:67-68` (`/date/i`, `/venue/i`), which any JSON schema satisfies.
- `deepseek-category-cache.test.ts:149`: the delete test never checks which rows it targets.

**Pattern 6. Wall-clock timing.** `deepseek.test.ts:57` and `:70`, `deepseek-throttle.test.ts:83` and `:118`, `deepseek-timeout-policy.test.ts:166`. `deepseek.test.ts:61-65` records that one of these already failed on CI at 116 ms.

**Pattern 7. A test that pins a rule violation.** `cleanup-eventbrite.test.ts:96` "silently skips network errors" pins `catch {}` at `src/lib/cleanup-eventbrite.ts:70`. CLAUDE.md scraper rule 2 forbids that ("Never swallow a fetch failure ... route through `recordFetchFailure`"). The owner decides which one changes.

## Shared helpers worth extracting

1. **In-memory Supabase fake.** It would record each query (table, filters, selected columns, payload) and answer from rows. It would replace about 15 hand-built chains:
   - `deepseek-cache.test.ts:43`, `:105`, `:130`, `:233`
   - `deepseek-category-cache.test.ts:22`, `:71`, `:93`
   - `category-cache-title-fallback.test.ts:21`, `:168`
   - `category-cache-ttl.test.ts:17`
   - `deepseek-onsale-cache.test.ts:41`
   - `deepseek-cache-clock-reset.test.ts:76`, `:113`, `:141`
   - `abandoned-rows.test.ts:33`, `abandoned-rows-retire.test.ts:15`
   - `cleanup-eventbrite.test.ts:14`
   - `category-keyword-cache*.test.ts`, `active-rules.test.ts:17`

   A fake that returns only the selected columns would have caught the `hit_count` select bug that `deepseek-cache.test.ts:218-275` now pins by hand.
2. **DeepSeek HTTP response builders.** `response(status, body)`, `okResponse`, `abortError()`, `truncatedBody`, `reply(usage)` are re-declared in 13 files:
   - `deepseek-retry-accounting:41-53`, `-failure-kinds:35-60`, `-truncation-escalation:41-71`, `-timeout-policy:35-50`
   - `-extraction-deadline:25-29`, `-reasoning-tokens:38-52`, `-date-ceiling-calibration:46-63`, `-split-rule-learning:33-61`
   - `-learn-accounting:56-65`, `-throttle:27-50`, `-date-thinking-routing:204-221`
   - `deepseek.test.ts:462-470`, `category-anchor-persist:67-79`

   Move them to `tests/helpers/deepseek-http.ts`.
3. **DeepSeek env setup.** `DEEPSEEK_API_KEY`, `DEEPSEEK_MIN_INTERVAL_MS=0`, `DEEPSEEK_RETRY_BASE_MS=1`, `delete SKIP_DEEPSEEK`, `_resetDeepSeekThrottle()`: the same 5-8 lines in 10 files.
4. **Two module-mock harnesses.** The processBatch harness (`category-fix-cache.test.ts:16-53`, repeated in 4 files) and the processAutoFix harness (`auto-fix.test.ts:3-26`, repeated in 5 files). `vi.mock` must sit in the test file, so these are best removed by merging the files, not by importing a helper.
5. **processBatch event fixtures.** `makeBatch(n)` exists 3 times (`category-fix-output-ceiling:77`, `-thinking-disabled:75`, `-stats:50`). A `makeEvent` variant lives in `category-fix-buffer:38`.
6. **`sanitizeUntrusted`.** It lives in both `apps/scraper/src/lib/deepseek.ts` and the web app, with cloned tests (`deepseek.test.ts:54-96` and `apps/web/tests/sanitize-untrusted.test.ts:38-80`). One shared implementation means one test file.

## Coverage gaps

Each gap was checked with `rg` over `apps/scraper/tests`.

1. **`src/lib/cleanup-eventbrite.ts` `purgePastEventbriteEvents`.** This is the ToS purge, and it runs a hard `DELETE` on `events`. No unit test covers it; `orchestrator.test.ts:100` only mocks it.
   - Untested: the filter (`source=eventbrite`, `end_time < now`), rows with a null `end_time`, and the error path that returns `{deleted:0}`.
   - Why it matters: a refactor that changes the filter deletes live rows, and nothing fails.
   - Add: a unit test against the Supabase fake that asserts the exact filters. (`pruneCancelledEventbriteEvents` also has no test for its `PRUNE_LIMIT` cap or batch concurrency.)
2. **`src/lib/category-fix.ts:531` `runCategoryFix`.** No test calls it. It is reached from `src/audit.ts:259` (`pnpm audit`). It queries active events, filters with `isSuspiciousCategory`, chunks, and calls `processBatch`, and a query error silently returns `{0,0}`. Add a characterization test with the fake and a stubbed `fetchDeepSeekJsonWithUsage`.
3. **`categorizeEvent` full output.** About 180 tests use `toContain` / `not.toContain`, so a refactor that ADDS a stray category passes everything; categorize-tech exists because that happened once. Before reshaping `categorize.ts` (557 lines), add a golden-file test over a few hundred real titles that asserts exact arrays.
4. **`date-handler.ts` layer precedence.** No test feeds text that two layers both parse and asserts which one wins:
   - DB rule vs shared parser (`date-handler.test.ts:101` uses text only the rule matches);
   - handler vs shared parser.

   Precedence is the contract of `extractDateTime`. Add a golden-file test over cached `raw_date_text` samples that records the result and the winning layer.
5. **`upsert.ts` passes the title to `getCachedDeepSeekCategory`.** Only the source-text guard `category-cache-title-wiring.test.ts:15` checks it. `upsert.test.ts:72` mocks the function but never asserts its arguments. Add a contract test in `upsert.test.ts`.
6. **Small unchecked arguments.** The `is_active` filter in `active-rules.ts` (`active-rules.test.ts:25`), and the delete target in `invalidateCachedDeepSeekCategory` (`deepseek-category-cache.test.ts:149`). Add unit assertions on both.
7. **`fetchDeepSeekJson` is a dead export.** knip lists it under unused exports in `deepseek.ts`, yet 6 category test mocks still supply it and adapt it into `fetchDeepSeekJsonWithUsage`. Delete it together with those mock lines.

## Refactor safety

These break on a pure internal reshape. Rewrite them before the refactor starts.

1. **Renaming or merging the `deepseek-stats` record functions** (`recordCallDetail`, `recordDateCall`, `recordLearnOutcome`) breaks:
   - `deepseek-timeout-policy`, `-retry-accounting`, `-failure-kinds`, `-truncation-escalation`
   - `-reasoning-tokens`, `-split-rule-learning`, `-learn-accounting`, `-date-ceiling-calibration`
   - `category-batch-records-titles`, `category-anchor-persist`
   - the four `auto-fix-*` files

   Each one throws "No export defined on the mock", or asserts a spy that no longer fires. Fix: pattern 1, use the real module.
2. **Reordering `.eq()` calls, merging the exact and fallback lookups, or changing selected columns** breaks every hand-built chain in Shared helper 1. `category-cache-title-fallback.test.ts:21-44` even counts `select()` calls to tell the two lookups apart. Fix: the fake.
3. **Renaming or moving files and helpers** breaks the source-text guards in pattern 3:
   - `sources/*.ts` paths and `applyDateAutoFix` / `applyPriceAutoFix` / `applyOccurrenceAutoFix` names;
   - `buildUserPrompt`, `cacheAnswer`, `throttleChain`.

   Only the `autofix-parallelism` per-site guards lack a cheap behavioural replacement. Update them in the same commit as any rename.
4. **Changing which `deepseek.ts` entry point a caller uses** breaks the adapter mocks:
   - `auto-fix*.test.ts` mock both `callDeepSeek` and `callDeepSeekWithFailure` and read `callDeepSeek.mock.calls[1][2].learnRule` by argument position;
   - the category tests mock `fetchDeepSeekJson`, `callDeepSeek` and `callDeepSeekPrice`, none of which `category-fix.ts` uses.
5. **Turning `categorizeEvent`'s 8 positional parameters into an options object** breaks about 200 call sites across 6 test files: `categorize*.test.ts`, `category-sticky-loop`, `backfill-category`. Put a test-local adapter in place first so the signature change touches one line per file.
6. **Moving `processBatch` or the autofix-buffer wiring** breaks `category-fix-buffer.test.ts:153-335`. It depends on `vi.resetModules` and `vi.doUnmock`, and its Supabase mock throws on any table other than `events` and `category_keywords`, so a new query in the path fails or is silently caught.
7. **Moving `parseDayMonthYear` to Luxon** breaks `date-utils.test.ts:43`, which monkeypatches `Date.UTC`.

## Not opened

None. Every file in the slice was opened and read in full.
