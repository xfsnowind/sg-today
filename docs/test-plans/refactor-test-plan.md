# Test audit and test plan for the refactor

The refactor ([issue #69](https://github.com/xfsnowind/sg-today/issues/69)) removes dead code and merges duplicated logic without changing behavior. The test suite is the only thing that can prove "without changing behavior". This document records what the suite can and cannot prove today, and the work that makes it a safety net.

The audit ran on 2026-12-20 at commit `72e81256`. Every one of the 428 test files was opened and given a verdict.

## Where the detail is

| File | Holds |
| --- | --- |
| [refactor-test-audit.tsv](refactor-test-audit.tsv) | One row per test file: test count, verdict, confidence, reason, action |
| [refactor-test-audit/](refactor-test-audit/) | Seven notes, one per slice: patterns with `path:line` examples, shared helpers, coverage gaps, tests that block a reshape |
| `scripts/refactor/test-inventory.mjs` | The static inventory that ranked the files. Rerun it to refresh the counts |

## How a test was judged

A test is a claim about what a user of the code can observe: a return value, an error, a row written, a request sent, an email. Each test was held against two imagined edits.

1. Break the behavior. If the test still passes, the test proves nothing.
2. Change the internals and keep every observable result. If the test fails, the test is tied to the implementation.

A test that catches the first edit and survives the second stays. One project rule overrides the rest: a regression test named after a real event that broke a parser stays, even when it looks narrow, unless another test has the same input and output.

| Verdict | Meaning |
| --- | --- |
| KEEP | Good as it is |
| KEEP-TIDY | The tests are sound. The file carries copied setup, a local helper that exists elsewhere, or a fixture pasted inline |
| MERGE | One subject split across files by history, for example dated files. The merge loses no case |
| REWRITE | The behavior matters, but the test is tied to the implementation or asserts too loosely |
| DELETE | Proves nothing, repeats another test case for case, or tests code that nothing runs |

## Result

| Verdict | Files | Tests |
| --- | --- | --- |
| KEEP | 202 | 2,382 |
| KEEP-TIDY | 104 | 2,020 |
| MERGE | 53 | 502 |
| REWRITE | 56 | 1,082 |
| DELETE | 13 | 183 |
| Total | 428 | 6,169 |

The test counts are static counts per file. A REWRITE verdict does not condemn the whole file. The `action` column names the tests in it that need a change.

| Area | Files | Tests | KEEP | KEEP-TIDY | MERGE | REWRITE | DELETE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Scraper `lib` | 139 | 1,804 | 45 | 34 | 32 | 26 | 2 |
| Scraper `lib/handlers` | 30 | 776 | 16 | 5 | 2 | 2 | 5 |
| Scraper sources | 32 | 750 | 12 | 8 | 2 | 10 | 0 |
| Scraper run, dedup, scripts, CI wiring | 16 | 184 | 11 | 3 | 1 | 1 | 0 |
| Social | 64 | 990 | 28 | 19 | 10 | 1 | 6 |
| Workers | 17 | 234 | 16 | 1 | 0 | 0 | 0 |
| Web unit | 107 | 1,269 | 64 | 26 | 6 | 11 | 0 |
| Web e2e | 19 | 60 | 7 | 7 | 0 | 5 | 0 |
| Packages | 1 | 79 | 0 | 1 | 0 | 0 | 0 |
| Root scripts | 3 | 23 | 3 | 0 | 0 | 0 | 0 |

Seven out of ten files (306 of 428) are KEEP or KEEP-TIDY. The suite is mostly sound. Its weak points are concentrated, and the sections below name them.

## What can be removed

**Thirteen test files, 183 tests, all of them tests of code that nothing runs.** They go in the same commit as the code they test.

| Test file | Tests | Dead subject |
| --- | --- | --- |
| `tests/lib/handlers/onepa.test.ts` (39 of 70 tests), `onepa-sessions.test.ts`, `onepa-price.test.ts` | 78 | OnePA handlers with no caller since `8b4de9d9` (2026-05-20) |
| `tests/lib/handlers/natgallery.test.ts`, `esplanade.test.ts` | 19 | `parseDateString` exports that only tests call |
| `tests/lib/inline-rule-learning.test.ts`, `inline-rule-learning-visibility.test.ts` | 19 | `learnRuleFromInlineCall`, no caller. The owner kept it on purpose, so this deletion needs the owner's yes |
| `src/social/__tests__/layouts.test.ts`, `fit-image.test.ts`, `reel-chassis.test.ts`, `reel-cover.test.ts`, `text.test.ts`, `translate.test.ts` | 36 | The canvas, layout, and SVG reel generators that direct design replaced |

`tests/fixtures/mandai-keeper-talks-2026-05-01.html` (179 KB) is referenced by no test and goes too.

**About 110 single tests inside files that stay.** Each is listed in the `action` column of the TSV. They fall into three groups: exact copies of a test in another file, tests that assert on data the test built itself, and tests whose assertion cannot fail. Examples:

- `tests/lib/category-fix.test.ts`: nine tests check a copy of the predicate written inside the test file, not the real code.
- `apps/web/tests/components/json-ld.test.ts:22` and `:35`: the test rebuilds the schema and asserts on its own copy. The copy says `ItemList`. The component emits `CollectionPage`.
- `tests/lib/schedule-parser.test.ts`: 18 weak tests, 14 of which assert `toBeDefined()` on a value that may be null.
- `tests/sources/sistic-fixture.test.ts:54` and `:83`: both assert on the fixture JSON and run no code.

## Problems that recur

**Tests tied to the implementation.** These fail on a pure reshape, so they block the refactor and must change first.

- Hand-built Supabase query chains. The auditors found a hand-made mock of the `from().select().eq()` chain in about 27 scraper `lib` test files, in `tests/dedup.test.ts` (about 28 of its 41 tests), and in the web admin page tests. The mock breaks when the order of builder calls changes.
- Module mocks by path. `tests/lib/orchestrator.test.ts` mocks 25 modules by path. A file move breaks all of them, some silently.
- Spies on `deepseek-stats`. Fourteen files spy on the record functions instead of reading `getStats()`.
- Source-text checks. Four scraper `lib` test files and six web test files read a production file as text and match it with a regex. Two guard a real constraint and stay (`check-prerender`, `self-hosted-fonts`). The rest become behavior tests.
- Mocks that re-implement the subject. Source tests stub `parseDate`, `parseSentosaDate`, and `extractDateTime`, so the real date path never runs through a scraper.

**Tests that hold a forbidden behavior in place.** Source tests for gbtb, nlb, nparks, visitsg (`stb.ts`), and sentosa assert that an HTTP 500 returns `{found: 0}`. `CLAUDE.md` forbids that silent zero. `tests/lib/cleanup-eventbrite.test.ts:96` asserts a swallowed fetch failure. `tests/dedup.test.ts:669` asserts that `dedup()` returns quietly after a failed read. The code changes first, then the test.

**History-split files.** Fifty-three files exist because a fix landed in a new file: six `availability-2026-*.test.ts` files, `*-fix.test.ts`, `*-regression.test.ts`. Each merges into an existing file that the TSV names, with no case lost.

**Copied fixtures.** Seventeen web test files each carry a full `Event` literal. Nineteen web test files hand-write a translation table, so a wrong string in `messages/en.json` passes. `packages/supabase-client/tests/events.test.ts` pastes one event literal about 40 times.

**Tests that expire.** `tests/lib/validator.test.ts` uses the real clock with "future" dates in 2027-06 and 2028-06. `tests/lib/jsonld-event-safe.test.ts` does the same with 2031.

**E2e tests that skip without a signal.** Seventeen e2e tests call `test.skip` when data is missing, and many steps return early on an empty list and count as passed. No global setup checks that the database has events, and CI does not read the skip count.

## Plan

The steps run in this order. Steps T1 to T4 finish before any production code is reshaped. Each step is a small series of commits, and each commit keeps `pnpm test` green.

### T1. Delete tests of dead code with the code

- [ ] Delete the 13 files and the fixture above in the commits that delete their subjects (issue Phase 1).
- [ ] Done when `scripts/refactor/unreachable.mjs` no longer lists the subjects and `pnpm test` passes.

### T2. Repair tests that cannot fail or will expire

- [ ] Delete or fix the single tests listed in the TSV `action` column (about 110).
- [ ] Pin the clock in `validator.test.ts`, `jsonld-event-safe.test.ts`, and `schedule-parser.test.ts`.
- [ ] Done when each repaired test fails after its subject is broken by hand once. Record the mutation in the commit message.

### T3. Build the shared test kit

- [ ] An in-memory PostgREST fake for the scraper that stores rows and answers `select`, `eq`, `in`, `range`, `upsert`, `update`, and `delete`. Move `dedup`, `upsert`, and the paging tests onto it.
- [ ] `Event` and `ScraperEvent` builders, one per app, replacing the pasted literals.
- [ ] A translation helper for web tests that reads the real `messages/en.json`.
- [ ] Read DeepSeek accounting through `getStats()` in the 14 files that spy on it.
- [ ] Done when the `dedup`, `upsert`, and paging tests run against the fake, and they stay green after the order of two query-builder calls in `dedup.ts` is swapped by hand.

### T4. Add characterization tests before reshaping

These tests record what the code does today. They are the proof that a reshape changed nothing.

- [ ] One recorded-page test per source: a saved listing and detail response in, `ScraperEvent[]` out, with the real date and price path. Today only sports-hub has one. Missing: eventbrite, sistic, onepa, luma, visitsg, natgallery, sentosa, nparks, esplanade, nlb, meetup, and mandai on its current template. The per-source table is in [refactor-test-audit/scraper-sources.md](refactor-test-audit/scraper-sources.md).
- [ ] Golden files for the digest email: three runs (healthy, zero streak, fetch failures) through `lib/email.ts`, text and HTML. The file is 2,494 lines and is tested only with substring checks.
- [ ] A golden table for `categorizeEvent`: full output per title, not `toContain`.
- [ ] `date-handler.ts`: one test per pair of layers that can both parse a text, asserting which wins, and one test that every key in the source-handler table loads.
- [ ] `getEvents()`: category filter on both query paths, and the thrown error when Supabase fails.
- [ ] A contract test over `ALL_SOURCES`: a 500 or a thrown error on the first fetch must throw or call `recordFetchFailure`. This test starts red for five sources (gbtb, nlb, nparks, visitsg, sentosa). It turns green with issue item PIPE-01.
- [ ] Home filters: a test that drives each filter control and each recovery chip and asserts the URL and the rendered list together (finding SWC-01).
- [ ] Every structure finding (`docs/refactor/findings/structure-*.md`) has a `pinned by` line that names the tests that hold the behavior today and the test to add first. Add that test in the commit before the reshape.
- [ ] Done when every module that the issue's method and component phases touch has a test that fails on a changed output.

### T5. Cover code that deletes data, spends money, or publishes

- [ ] `purgePastEventbriteEvents` (hard `DELETE` on `events`), `savePricePattern`, `getZeroStreaks`, `sumReasoning`.
- [ ] The sistic detail-budget structure warning reaching the digest.
- [ ] Admin routes `ai-fix`, `session-audit`, and `trigger`: the 401 path and the request each sends.
- [ ] `requireAdmin` unmocked in one test per admin route.
- [ ] `workers/ig-publisher/src/index.ts` alarm loop, `packages/analytics` `sanitizeParams`, `apps/web/middleware.ts`.
- [ ] `scripts/social-fb-publish.ts` arm and publish state, `scripts/social-render-html.ts` measurement, and the selection that `social-phase-a.ts` and `social-select.ts` share.

### T6. Merge history-split files and settle test locations

- [ ] Merge the 53 MERGE files into their targets, one subject per commit. The test count before and after each merge is equal, minus the duplicates the TSV names.
- [ ] Move `apps/scraper/src/social/__tests__/` to `apps/scraper/tests/social/` in one move-only commit.

### T7. Add the gates

- [ ] E2e: a global setup that fails the run when the database returns no events, and a CI check on the skip count.
- [ ] Type-check `apps/scraper/scripts` and the three workers in CI (issue item OPS-06).
- [ ] Run `apps/web/scripts/check-link-imports.sh` in CI, or delete the claim from `CLAUDE.md`.
- [ ] Correct the coverage and test-count line in `CLAUDE.md` from a measured run.

## What this plan does not do

It does not raise coverage for its own sake. A file with no test and no planned change stays as it is. It does not rewrite the 306 KEEP and KEEP-TIDY files beyond removing copied setup when T3 lands.
