# Test audit and test plan for the refactor

The refactor ([issue #69](https://github.com/xfsnowind/sg-today/issues/69)) reshapes methods, components, utilities and module boundaries without changing behavior. Merging duplicated logic is one part of it, and dead code is removed only in its last phase. The test suite is the only thing that can prove "without changing behavior". This document records what the suite can and cannot prove today, and the work that makes it a safety net. The work has two aims: every test asserts behavior, not implementation, and the E2E suite covers every user-visible flow.

The audit ran on 2026-12-20 at commit `72e81256`. Every one of the 428 test files was opened and given a verdict. It was brought up to date on 2026-12-21 at commit `52680dfa`, after main's defect fixes were merged in: the 26 test files those fixes added were judged the same way, and the 56 files they changed were rechecked. It was brought up to date again on 2026-12-22 at commit `8318bc97`, after the fixes for #236 to #244, #253 and #256: the 6 test files and the test helper they added were judged the same way, and the 15 test files they changed were rechecked. The TSV holds 460 test files, plus five rows for two fixtures, two test helpers and the E2E prewarm setup.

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
| KEEP | 226 | 2,622 |
| KEEP-TIDY | 111 | 2,089 |
| MERGE | 54 | 507 |
| REWRITE | 56 | 1,212 |
| DELETE | 13 | 183 |
| Total | 460 | 6,613 |

The test counts are static counts per file. A REWRITE verdict does not condemn the whole file. The `action` column names the tests in it that need a change.

| Area | Files | Tests | KEEP | KEEP-TIDY | MERGE | REWRITE | DELETE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Scraper `lib` | 146 | 2,007 | 51 | 34 | 33 | 26 | 2 |
| Scraper `lib/handlers` | 30 | 772 | 16 | 5 | 2 | 2 | 5 |
| Scraper sources | 36 | 855 | 15 | 9 | 2 | 10 | 0 |
| Scraper run, dedup, scripts, CI wiring | 19 | 206 | 14 | 3 | 1 | 1 | 0 |
| Social | 64 | 1,011 | 28 | 19 | 10 | 1 | 6 |
| Workers | 18 | 245 | 17 | 1 | 0 | 0 | 0 |
| Web unit | 123 | 1,349 | 74 | 32 | 6 | 11 | 0 |
| Web e2e | 20 | 65 | 8 | 7 | 0 | 5 | 0 |
| Packages | 1 | 80 | 0 | 1 | 0 | 0 | 0 |
| Root scripts | 3 | 23 | 3 | 0 | 0 | 0 | 0 |

The e2e figures are static counts. test5 and test14 loop, so Playwright lists 82 tests in 21 files, prewarm included.

Seven out of ten files (337 of 460) are KEEP or KEEP-TIDY. The suite is mostly sound. Its weak points are concentrated, and the sections below name them.

## What can be removed

**The test files listed in frozen-dead-code.md test code that nothing runs.** They are not removed now. The dead code is frozen until the last phase of the refactor, because some of it may be kept on purpose, and these tests stay with it ([frozen-dead-code.md](../refactor/frozen-dead-code.md)). They leave in the same commit as their subject, or stay if the owner keeps the subject. The table below is the audit's list. frozen-dead-code.md holds the current one.

| Test file | Tests | Dead subject |
| --- | --- | --- |
| `tests/lib/handlers/onepa.test.ts`, `onepa-sessions.test.ts`, `onepa-price.test.ts` | 109 | OnePA handlers with no caller since `8b4de9d9` (2026-05-20). `onepa.test.ts` is frozen whole: the `handle` and `parseAmPm` it tests also live in `handlers/onepa.ts`, which DATE-01 freezes whole, and `extractDateTime` is never called with the `onepa` key |
| `tests/lib/handlers/natgallery.test.ts`, `esplanade.test.ts` | 19 | `parseDateString` exports that only tests call |
| `tests/lib/inline-rule-learning.test.ts`, `inline-rule-learning-visibility.test.ts` | 19 | `learnRuleFromInlineCall`, no caller. The owner kept it on purpose, so this deletion needs the owner's yes |
| `src/social/__tests__/layouts.test.ts`, `fit-image.test.ts`, `reel-chassis.test.ts`, `reel-cover.test.ts`, `text.test.ts`, `translate.test.ts` | 36 | The canvas, layout, and SVG reel generators that direct design replaced |

**Dead test code, removed in step T1.** `tests/fixtures/mandai-keeper-talks-2026-05-01.html` (179 KB) is referenced by no test.

About 120 single tests inside files that stay are dead or broken. Each is listed in the `action` column of the TSV. They fall into three groups: copies of a test in the same or another file, tests that assert on data the test built itself, and tests whose assertion cannot fail. Examples:

- `tests/lib/category-fix.test.ts`: nine tests check a copy of the predicate written inside the test file, not the real code.
- `apps/web/tests/components/json-ld.test.ts:22` and `:35`: the test rebuilds the schema and asserts on its own copy. The copy says `ItemList`. The component emits `CollectionPage`.
- `tests/lib/schedule-parser.test.ts`: 18 weak tests, 14 of which assert `toBeDefined()` on a value that may be null.
- `tests/sources/sistic-fixture.test.ts:54` and `:83`: both assert on the fixture JSON and run no code.
- `tests/sources/gbtb.test.ts:241` and `:253`, and the same pair in nlb, nparks, stb and sentosa, plus `mandai.test.ts:245`: each asserts only `{found: 0}` on an HTTP 500, a 403 or a network error. A "listing fetch failures must reach the digest" block in the same file feeds the same input and also asserts the recorded failure.

## Problems that recur

**Tests tied to the implementation.** These fail on a pure reshape, so they block the refactor and must change first.

- Hand-built Supabase query chains. The auditors found a hand-made mock of the `from().select().eq()` chain in about 30 scraper `lib` test files, in `tests/dedup.test.ts` (20 of its 50 tests; 14 more run on its in-memory `eventsTable` fake), and in the web admin page tests. The mock breaks when the order of builder calls changes.
- Module mocks by path. `tests/lib/orchestrator.test.ts` mocks 26 modules by path. A file move breaks all of them, some silently.
- Spies on `deepseek-stats`. Fourteen files spy on the record functions instead of reading `getStats()`.
- Source-text checks. Four scraper `lib` test files and six web test files read a production file as text and match it with a regex. Two guard a real constraint and stay (`check-prerender`, `self-hosted-fonts`). The rest become behavior tests.
- Mocks that re-implement the subject. Source tests stub `parseDate`, `parseSentosaDate`, and `extractDateTime`, so the real date path never runs through a scraper.

**Zero-on-failure tests that a newer test repeats.** The source tests for gbtb, nlb, nparks, visitsg (`stb.ts`), sentosa and mandai still have cases that assert only `{found: 0}` on an HTTP 500, a 403 or a network error. Each of these sources records the failure (#71, PR #111; mandai records its 403 and 429), and a "listing fetch failures must reach the digest" block in the same file feeds the same input and also asserts the recorded failure. T1 deletes the old cases. `tests/lib/cleanup-eventbrite.test.ts` and `tests/dedup.test.ts` assert the loud failure (#115, #78).

**History-split files.** Fifty-four files exist because a fix landed in a new file: six `availability-2026-*.test.ts` files, `*-fix.test.ts`, `*-regression.test.ts`. Each merges into an existing file that the TSV names, with no case lost.

**Copied fixtures.** Eighteen web test files each carry a full `Event` literal. Twenty web test files hand-write a translation table, so a wrong string in `messages/en.json` passes. `packages/supabase-client/tests/events.test.ts` pastes one event literal about 40 times.

**Tests that expire.** `tests/lib/validator.test.ts` uses the real clock with "future" dates in 2027-06 and 2028-06. `tests/lib/jsonld-event-safe.test.ts` does the same with 2031.

**E2e tests that skip without a signal.** Seventeen e2e tests call `test.skip` when data is missing, and many steps return early on an empty list and count as passed. No global setup checks that the database has events, and CI does not read the skip count.

## Plan

The steps run in this order. Steps T1 to T6 finish for a module before its production code is reshaped. Each step is a small series of commits, and each commit keeps `pnpm test` green.

| Step | Aim | Size |
| --- | --- | --- |
| T1 | Remove dead test code | 1 fixture, and the single tests the TSV marks as copies or as unable to fail |
| T2 | Repair tests that cannot fail or will expire | the rest of the about 120 single tests, 3 files that need a pinned clock |
| T3 | Build the shared test kit | 4 helpers |
| T4 | Rewrite tests tied to the implementation as behavior tests | 56 REWRITE files, 1,212 tests |
| T5 | Add characterization tests before a reshape | 12 sources and 6 other subjects |
| T6 | Complete the E2E suite | see [e2e-completion-plan.md](e2e-completion-plan.md) |
| T7 | Cover code that deletes data, spends money, or publishes | 6 groups |
| T8 | Merge history-split files and settle test locations | 54 MERGE files, 36 moved files |
| T9 | Add the gates | 5 gates |
| T10 | Remove the tests of frozen dead code with their subject | the test files listed in frozen-dead-code.md, in the last phase of the refactor |

### T1. Remove dead test code

Dead test code does not wait for the dead production code. A test is dead when no outcome of the code under test can make it fail, or when another test already makes the same assertion on the same input.

- [ ] Delete `tests/fixtures/mandai-keeper-talks-2026-05-01.html`.
- [ ] Delete the single tests that the TSV `action` column marks as an exact copy of a test in another file.
- [ ] Delete the single tests that run no production code (for example `tests/sources/sistic-fixture.test.ts:54` and `:83`).
- [ ] Delete the zero-on-failure source tests that a fetch-failure test in the same file repeats: `gbtb.test.ts:241` `:253`, `nlb.test.ts:201` `:213`, `nparks.test.ts:136` `:149`, `stb.test.ts:176` `:188`, `sentosa.test.ts:612` `:628`, `mandai.test.ts:245`.
- [ ] Do not delete the test files listed in frozen-dead-code.md. See T10.
- [ ] Done when the test count drops by exactly the number of tests removed and coverage of live code does not fall.

### T2. Repair tests that cannot fail or will expire

- [ ] Fix the single tests whose assertion cannot fail but whose subject matters (the TSV `action` column names each one).
- [ ] Pin the clock in `validator.test.ts`, `jsonld-event-safe.test.ts`, and `schedule-parser.test.ts`.
- [ ] Done when each repaired test fails after its subject is broken by hand once. Record the mutation in the commit message.

### T3. Build the shared test kit

- [ ] An in-memory PostgREST fake for the scraper that stores rows and answers `select`, `eq`, `in`, `range`, `upsert`, `update`, and `delete`. Build it from the local fakes the defect fixes wrote: `eventsTable` in `tests/dedup.test.ts:42` (filters, paging, failed reads and writes, an `updated_at` trigger), the `price_patterns` table in `tests/lib/price-runner-save-dedup.test.ts` (unique-key errors 23505 and 42P10), and the clamping fakes in `tests/lib/zero-streaks-pagination.test.ts` (tie order that changes per request) and `tests/audit-validation-paging.test.ts`. `apps/web/tests/sitemap-lastmod-paging.test.ts` holds the same shape for web. The fake also needs a read that rejects instead of returning `{ error }`, which the read queues in `tests/lib/category-keyword-cache-read-failure.test.ts` and `tests/lib/price-runner-read-failure.test.ts` serve.
- [ ] `Event` and `ScraperEvent` builders, one per app, replacing the pasted literals.
- [ ] A translation helper for web tests that reads the real `messages/en.json`. `apps/web/tests/exhibition-card-zh.test.tsx` already serves the real `zh.json` through its `next-intl` mock, which is the shape to share.
- [ ] A way to read DeepSeek accounting through `getStats()`. `deepseek-price-ceiling.test.ts`, `onsale-extract-skip-deepseek.test.ts` and `category-fix-output-ceiling.test.ts` read it directly after `resetStats()`.
- [ ] Done when one existing test file per helper runs on it and stays green.

The digest helper exists: `renderHealthDigest` in `tests/lib/render-digest.ts` sends a health-only digest through the real Resend path and returns the email. `ended-rows.test.ts`, `fetch-failure-stats.test.ts` and `sources/sentosa.test.ts` use it. `email-health-summary.test.ts` and `email-warning-history.test.ts` still carry their own copy, which the TSV `action` column replaces.

### T4. Rewrite tests tied to the implementation as behavior tests

This is the main test work. The 56 REWRITE files test behavior that matters, in a way that breaks when the internals change. Each is rewritten to assert what a user of the code can observe: a return value, a thrown error, the rows written, the request sent, the email produced. The TSV names the files and the reason for each.

Of the 56, 45 were done by 2026-12-24 ([#139](https://github.com/xfsnowind/sg-today/issues/139)): their TSV rows now say KEEP with today's reason, and the rows of the three files that were merged into others are gone. Eleven rows stay REWRITE, because an open PR changes the file or its rewrite waits for one. The tables under Result keep the counts of 2026-12-22.

| Pattern today | Where | Rewrite to |
| --- | --- | --- |
| A hand-built mock of the `from().select().eq()` chain | about 30 scraper `lib` test files, `tests/dedup.test.ts` (20 of 50 tests), the web admin page tests | Run against the T3 fake and assert on the rows it holds afterwards |
| `vi.mock` of many modules by path | `tests/lib/orchestrator.test.ts` (26 modules, KEEP in the TSV) | Not rewritten in T4: most of its tests assert the digest, and the call-order tests pin lifecycle invariants that change the email. SRUN-10's move script rewrites its mock paths with the import paths. The TSV action adds an `occurrenceFallbackHits` assertion and moves the four hand-built `supabase.from` chains to the T3 fake |
| A spy on `deepseek-stats` record functions | 14 files | Read `getStats()` after the call |
| A production file read as text and matched with a regex | 4 scraper `lib` test files, 6 web test files | A test that calls the code. `check-prerender` and `self-hosted-fonts` guard a real constraint and stay |
| A mock that re-implements the subject (`parseDate`, `parseSentosaDate`, `extractDateTime` stubbed in source tests) | source tests | Let the real date path run on a recorded page (joins T5) |
| An assertion that is too loose (`toBeDefined`, `toContain` on a large string) | named per file in the TSV | The full expected value |

- [ ] Rewrite one file per commit. The rewritten test must fail when the behavior is broken by hand, and must stay green when a private helper is renamed or two internal calls swap order. Record both checks in the commit message.
- [ ] A regression test named for a real incident keeps its input and its expected output. Only the way it reaches the code changes.
- [ ] Done when the TSV has no REWRITE row left for the module about to be reshaped.

### T5. Add characterization tests before a reshape

These tests record what the code does today. They are the proof that a reshape changed nothing.

- [ ] One recorded-page test per source: a saved listing and detail response in, `ScraperEvent[]` out, with the real date and price path. Today sports-hub and gbtb have one (gbtb's uses hand-trimmed JSON). Missing: eventbrite, sistic, onepa, luma, visitsg, natgallery, sentosa, nparks, esplanade, nlb, meetup, and mandai on its current template. The per-source table is in [refactor-test-audit/scraper-sources.md](refactor-test-audit/scraper-sources.md).
- [x] Golden files for the digest email: `tests/lib/email-golden.test.ts`, with the runs in `tests/lib/digest-runs.ts`. 14 runs pin the subject, the text and the HTML with `toMatchFileSnapshot`, one more file pins the headline for each cause, and 5 runs send nothing. They reached 892 of the 909 branches of the old `lib/digest/email.ts` before #157 split it.
- [ ] A golden table for `categorizeEvent`: full output per title, not `toContain`.
- [ ] `date-handler.ts`: one test per pair of layers that can both parse a text, asserting which wins, and one test that every key in the source-handler table loads.
- [ ] `getEvents()`: category filter on both query paths, and the thrown error when Supabase fails.
- [ ] A contract test over `ALL_SOURCES`: a 500 or a thrown error on the first fetch must throw or call `recordFetchFailure`. By the code, each live source does one of the two today (#71, PR #111), so the test should start green. It holds the rule for a reshaped or a new source.
- [ ] Home filters: a test that drives each filter control and asserts the URL and the rendered list together (finding SWC-01). The empty-state recovery chips have one (`apps/web/tests/home-page.test.tsx:3072`, #98): it asserts the URL and the filters of the read that follows.
- [ ] Every structure finding (`docs/refactor/findings/structure-*.md`) has a `pinned by` line that names the tests that hold the behavior today and the test to add first. Add that test in the commit before the reshape.
- [ ] Done when every module that a refactor phase touches has a test that fails on a changed output.

### T6. Complete the E2E suite

The flow map, the gaps, and the numbered cases to add are in [e2e-completion-plan.md](e2e-completion-plan.md).

- [ ] Make the suite fail, not skip, when the database returns no events (the gate, E2E-01; T9 adds the skip-count check).
- [ ] Fix or remove the E2E tests that pass without asserting anything: 25 rows, X-01 to X-28 in [e2e-completion-plan.md](e2e-completion-plan.md) except X-23, X-25 and X-28.
- [ ] Add the Tier 1 cases before the web code they protect is reshaped.
- [ ] Add the Tier 2 cases so every user-visible flow has one E2E test.
- [ ] Bring `docs/e2e-test-spec.md` and the specs back in step.

### T7. Cover code that deletes data, spends money, or publishes

- [ ] `purgePastEventbriteEvents` (hard `DELETE` on `events`): the filter it deletes by (`source = eventbrite`, `end_time < now`). Its count and its failed delete are tested (`tests/lib/cleanup-eventbrite.test.ts:314`). `sumReasoning`: a direct test of undefined plus undefined and number plus undefined, the cases that keep "not reported" apart from 0. `savePricePattern` and `getZeroStreaks` have tests (`price-runner-save-dedup.test.ts`, `zero-streaks-pagination.test.ts`).
- [ ] The sistic detail-budget structure warning reaching the digest.
- [ ] Admin routes `ai-fix`, `session-audit`, and `trigger`: the 401 path. What each sends is tested (`admin-ai-fix-unavailable`, `admin-session-audit-unavailable`, `admin-deepseek-ceiling`, `api-admin-trigger`), and so is the answer of `ai-fix` and `session-audit` to a failed run read (`admin-run-read-error`).
- [ ] `requireAdmin` unmocked in one test per admin route.
- [ ] `workers/ig-publisher/src/index.ts`: a publish that succeeds, pending to published through the Graph API. The interrupted and stuck paths are tested (`workers/ig-publisher/tests/stuck-publishing.test.ts`). Also `packages/analytics` `sanitizeParams` and `apps/web/middleware.ts`.
- [ ] `scripts/social-fb-publish.ts`: the publish step that writes `_published.json`. Arming is tested through `armSchedule` (`fb-history.test.ts`) and the due decisions through `stateOf` and `dueTarget` (`fb-schedule.test.ts`). Also `scripts/social-render-html.ts` measurement, and the selection that `social-phase-a.ts` and `social-select.ts` share.

### T8. Merge history-split files and settle test locations

- [ ] Merge the 54 MERGE files into their targets, one subject per commit. The test count before and after each merge is equal, minus the duplicates the TSV names. A merged file has no row in the TSV any more, and the row of its target has the new count. Left: 5 files in `apps/scraper/tests/lib`, whose subjects other open work changes: `deepseek-cache-clock-reset`, `deepseek-cache-ttl-value`, `onsale-extract-skip-deepseek`, `handlers/sistic` and `handlers/source-parsers`.
- [x] Move `apps/scraper/src/social/__tests__/` to `apps/scraper/tests/social/` in one move-only commit. The 13 frozen whole files in that folder (see "Frozen test files" in [frozen-dead-code.md](../refactor/frozen-dead-code.md)) stay where they are until T10.

### T9. Add the gates

- [ ] E2e: the no-data gate is E2E-01 in #141 and is built there. This step only adds a CI check on the skip count.
- [ ] Type-check `apps/scraper/scripts` and the three workers in CI (finding OPS-06 in [scripts-and-ci.md](../refactor/findings/scripts-and-ci.md)).
- [ ] Run `apps/web/scripts/check-link-imports.sh` in CI, or delete the claim from `CLAUDE.md`.
- [ ] A guard test that `lib/handlers/` imports no I/O module. It holds today, so it can be turned on at once.
- [ ] Correct the coverage and test-count line in `CLAUDE.md` from a measured run.

### T10. Remove the tests of frozen dead code with their subject

- [ ] In the last phase of the refactor, for each item the owner says to delete, remove the code and its tests in one commit. The list is in [frozen-dead-code.md](../refactor/frozen-dead-code.md).
- [ ] For each item the owner keeps, the tests stay and get the same review as any other test.

## What this plan does not do

It does not raise coverage for its own sake. A file with no test and no planned change stays as it is. It does not rewrite the 337 KEEP and KEEP-TIDY files beyond removing copied setup when T3 lands.
