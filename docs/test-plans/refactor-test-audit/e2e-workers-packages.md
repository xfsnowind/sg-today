# Test audit: e2e, workers, packages, root scripts

Static audit. Every file in the slice was opened and read in full except `packages/supabase-client/tests/events.test.ts`, read fully to line 760 and 1360-1470, the rest by test titles (uniform pattern). No test was run.

## Summary
- 41 test files. KEEP 27, KEEP-TIDY 9, REWRITE 5, MERGE 0, DELETE 0.
- Runtime test counts: e2e 81 spec tests + 1 prewarm (inventory undercounts test5 and test14 because they loop: 7 and 13, not 1 and 3). Worker tests 245 (ig-publisher 136, scraper-trigger 54, image-proxy 55). supabase-client 80. Root scripts 23.
- REWRITE touches 9 e2e tests (test1, test2, test3 x2, test4-mobile, test13 x4). The fix is at step level, not whole files.
- Step-level deletions, all inside KEEP-TIDY or REWRITE files: test8 step "search stays on /exhibitions" (dup of test8:433), test3:108-109 (`Array.isArray`), test13 "badges come from the known vocabulary" (tautology).
- CLAUDE.md says "55 Playwright tests across 16 specs". The real count is 81 across 20 specs, plus prewarm.

## Patterns
1. **Vacuous pass on an empty page.** The home audits return early from a step when data is missing, and the step then counts as passed, not skipped. An empty DB still turns the whole home audit green.
   - test1:115, :133, :141, :185, :200. test2:41, :46, :66, :76. test3:253, :261. test4-mobile:88, :115, :120, :137.
   - test13 Group 1 starts 10 of 13 steps with `if (empty) return` (lines 83-236).
2. **Assertions that cannot fail.**
   - test2:59 `if (endedCount > 0) expect(endedCount).toBeGreaterThan(0)`.
   - test3:109 `expect(Array.isArray(weekHeaders)).toBe(true)`. test3:97 polls for "Today", which the pill row always renders. test3:229 `>= before`.
   - test13:256 repeats line 253. test13:720-727 matches with the vocabulary regex, then asserts membership in the same vocabulary.
   - test4-mobile:110-125 is a step with no `expect`.
3. **Actions with no check of their result.** test3 report modal presses Escape and clicks the backdrop (lines 280, 292) but never asserts the modal closed. It never submits. test4-mobile types into the search overlay and asserts nothing.
4. **Styling classes used as state oracles.** `from-\[var\(--color-orange\)\]` (test1:72, test3:45/115/151), `bg-gradient` (test12:118/144/186), `opacity-100`/`opacity-0` (test1:202/206, test2:119, test4-mobile:140), `div.hidden.sm\:block` (test1, test2, test3), `.sticky.top-14` (test1, test2, test4-mobile, test4-mobile-exhibitions, test8, test12, test12-mobile), `div.sticky.top-0 .hidden.sm\:flex` (test13:282), `.h-1.w-10` (test4-mobile-exhibitions:132), DOM walk `..`/`..` (test2:51). Most of these have an aria equivalent (`aria-pressed`, `aria-selected`, role) that the newer specs (test8, test12, test13) already use.
5. **Hardcoded host.** test10-i18n:87 sets the cookie for `http://localhost:3000`. Under `PLAYWRIGHT_BASE_URL` or `PLAYWRIGHT_PORT` the cookie is not sent, and the "no auto-redirect with cookie" test passes without testing anything.
6. **Spy-string contract in supabase-client.** `createQueryMock` (events.test.ts:112) returns every row whatever the filters. Window and filter correctness is asserted only by reading builder call arguments, e.g. `eventsQuery.lt.mock.calls.find(c => c[0]==="start_time")` (:714), `.or` substring checks (:719-722), `occurrencesQuery.select.mock.calls[0][1].head` (:643). 58 such sites. They catch a wrong date bound. They cannot catch PostgREST grammar or embed-alias mistakes.
7. **Stale docs that the tests have moved past.** `docs/e2e-test-spec.md` still describes h1 "What's on today (Thu, 24 Apr)", "No events found", search bypassing category (now ANDs, test3:160), 7 report chips (test asserts >= 5), and calls 2026-04-24 a Thursday (it is a Friday). `apps/web/e2e/README.md` section 7 names test9 as the canonical `setDateInput` site, which no longer exists. Section 10 says the mobile projects route on `/test4-mobile/`. The config uses `/test\d+-mobile/`.

## Shared helpers worth extracting
- **Date-range popover open + await animations:** test9:56, test12:36, test12-mobile:28, test4-mobile-exhibitions:13. Put it in `apps/web/e2e/helpers/date-range.ts`.
- **SGT calendar helpers** `todaySgtIso`/`aheadIso`/`dayLabel`/`monthHeading`: test9:70-116, test13:437-467 (jscpd clone 10 lines). Same module.
- **srcset URL collection:** test8:147-159 and test13:147-159 (jscpd clone 13 lines). Also test8:85-93 and test13:129-131.
- **`isEmptyState`:** test13:26 and test13-mobile:19.
- **Desktop pill locator** with the `· N` suffix regex: test1:71, test3:36, test3:120, test3:150, test12:144/186.
- **Home `gotoHome(mockDate)`:** test12:31 and test12-mobile:23.
- **Fetch-queue + Map edge-cache fake:** workers/image-proxy/tests/helpers.ts:30-54 and known-images.test.ts:29-49.
- **Resend sender, in source and tests:** workers/ig-publisher/src/alert.ts and workers/scraper-trigger/src/alert.ts both implement `sendAlert` with different signatures (`(alert, env)` on global fetch vs `(alert, {fetch,...})`). Their test blocks (ig alert.test.ts:112-155, trigger alert.test.ts:132-177) assert the same four behaviours.
- **SGT slot math, duplicated in source:** `scripts/scraper-run-guard.mjs` slotStart vs `workers/scraper-trigger/src/plan.ts` slotStart. config-parity.test.ts:58 pins them equal, so a merge is safe.
- **supabase-client event literal:** pasted about 40 times (`id/title/start_time/end_time/status/is_recurring/venue`). The local `evt(i)` at :1420 shows the shape a file-wide builder should take.

## Coverage gaps
Each gap was checked with `rg` across `apps/*/tests`, `packages/*/tests`, `workers/*/tests` and `apps/web/e2e`.
- **`workers/ig-publisher/src/index.ts` (446 lines).** `workers/ig-publisher/tests/stuck-publishing.test.ts` (#106) drives the real `IgScheduler` over a fake `DurableObjectState.storage` with fetch stubbed: an interrupted publish, `publishingSince`, the re-armed alarm, `/sweep-stuck` and `/run-due`. Still untested: a publish that succeeds (pending→published through the Graph API), `/schedule` auth and validation wiring, the attempts counter and token-refresh wiring. The 2026-08-31 miss was an orchestration fault (nextAlarmAt plus a retry re-arm). Extend that file's fake to the success path. IG is paused, so if the owner retires the worker, all 9 test files (136 tests) go with it.
- **`workers/scraper-trigger/src/index.ts` (58 lines).** The `scheduled()` handler, its cron→tickKind mapping with env and the throw-on-failed-tick are untested. Add a small contract test: an unknown cron, a missing token, a failed tick that throws.
- **`packages/analytics/src/tracker.ts` `sanitizeParams`.** PII redaction of emails and 8+ digit numbers in `search_term`, plus the 100-char cap, has no test. Every importer mocks `@sg-today/analytics` (`rg redacted` finds nothing). It is a privacy guarantee. Add a unit test with a fake provider. `ga4.ts` is also untested.
- **`packages/types/src/time.ts` `isEventOver`.** This is the shared definition of "Ended" and has no direct unit test. It is covered only through getEvents (events.test.ts:358, :1204) and event-card.test.tsx. `isSGTMidnight` is tested via the re-export in apps/web/tests/lib/event-utils.test.ts. Add a table test in packages/types.
- **`packages/rule-safety`.** It has no test dir, but it is covered from apps/scraper/tests/lib/rule-safety.test.ts, which imports `isRegexPatternSafe` from the package and `isRuleBodySafe` via the scraper's re-export, plus 4 other scraper tests. Not a gap.
- **`packages/types`, `analytics`, `rule-safety` CI.** None of the three has a `test` script, so turbo runs nothing for them. That is fine only while their tests live elsewhere.
- **`packages/supabase-client/src/events.ts` (dual path).** One file covers assembly, merge and pagination well, but not these:
  - No category-filter test on the normal path. `q1.contains("category",[c])` (:311) and Query 2 `contains("event.category",[c])` (:366) are never asserted. The only `category:` cases are concertsOnly (:1624, :1633).
  - No Query-2 search test. `or(..., {referencedTable:"events"})` (:368) uses the table name while the embed alias is `event` and `.eq("event.status")` uses the alias. That may be a live bug (guess, needs a check against PostgREST).
  - No error-path test. `if (r1.error) throw` (:327, :431) and the occurrence count error (:389, :395) are never exercised. A thrown getEvents is exactly how pages went silently empty on 2026-09-05.
  - The `select()` join strings are never verified.
  - Kind of test to add: a contract test of the query predicates against the local shadow Supabase (docs/deployment-and-ops.md), or a fake that interprets `gte/lt/or/contains`.
- **E2E journeys with no coverage** (from the `goto` inventory):
  - `/zh` home with filters: only hydration (test14) and hreflang are covered. `/zh/events/...` is never visited.
  - `/events/[date]` (date-only page): only hydration.
  - Category pages: `/events/[date]/[category]` loads are covered (test5). BreadcrumbList JSON-LD and the Related Events links from spec Test 5 are not. Unit-only in apps/web/tests/lib/ssg-utils.test.ts and components/json-ld.test.ts.
  - Card click-out to the source, and the Add to Calendar menu (Google link, .ics): only apps/web/tests/home-page.test.tsx.
  - Report modal submit → /api/report-event success state.
  - Home loading overlay. Home time-section order and card anatomy. Sold-out sort order.
  - `/feedback` page and `/privacy` page HTML. Legacy 308 redirects (unit only: tests/lib/legacy-redirects.test.ts). 404 page.
  - Admin login and review: only the `/zh/admin/login` → `/admin/login` redirect. Admin is unit-tested (16 admin-*.test.tsx, require-admin.test.ts), but there is no browser test of auth gating.
  - There is no event detail page; cards link out with target=_blank.
- **Spec cases with no test** (docs/e2e-test-spec.md):
  - T1: inactive pill/tab styling, emoji icons, section grouping/count/order, card anatomy and price badge, Free pill, closed-card opacity, glassmorphism on home, flex-wrap.
  - T2: section opacity and DOM order, After Dark first, evening times, closed-card opacity, sold-out grayscale and sort, sticky-bar interaction.
  - T3: weekend/week day icons and Today/Tomorrow labels, exhibitions absent on weekend/week, Past h1 muted, arts tags on cards, loading overlay, search results ANDed (only the tab state is checked), report submit/success/Done and close assertions, calendar button.
  - T4: glassmorphism, h1 scrolled away, single-column grid, search overlay behaviour.
  - T5: active date pill, JSON-LD, related links.
  - T9: resize re-anchor (only scroll). T12: hover band preview.
  - docs/test-plans/e2e-mock-date-test-plan.md 7.4/7.5 (Friday extended hours, Science Centre Monday) and 10.1-10.4 (year boundary, midnight) have no e2e. 11.1 (mockDate ignored in production) has no automated test anywhere.
- **Tests with no spec case:** test10-i18n, test10-mobile-i18n, test10-link-headers, test11, test13, test13-mobile and test14 (the summary table stops at 12m). Also these steps: test1 logo/H1 alignment, no horizontal scroll and stat baseline; test3 mid-typing race; test8/test13 cf-image srcset; test13 server-HTML headliners.

## Silent skips and the guard
- **Tests that can `test.skip`:** 17 tests across 5 files.
  - test8: 5 tests (lines 22, 221, 260, 270, 412, 420, 437).
  - test9: all 3. test4-mobile-exhibitions: all 3. test13: all 4. test13-mobile: 2 (lines 34, 118, 127).
- **Steps that pass when the data is missing** are not counted as skips, so they are invisible (Pattern 1).
- **Today's guard is only a cause fix.** `apps/web/lib/root-env.ts` (loaded by next.config.ts) fills env from the repo-root `.env`, and root-env.test.ts pins it. Nothing checks the symptom:
  - No `globalSetup`, no data-sentinel test, no skip budget in playwright.config.ts.
  - CI does not read skip counts.
  - A PR from a fork gets no secrets, so CI would rerun the 2026-09-05 shape.
  - A Supabase outage or an emptied prod table would do the same, since e2e runs against live prod data (test3:64).
- **Recommended guard:** a first project (beside prewarm) that fails when `NEXT_PUBLIC_SUPABASE_URL` is unset or when the server HTML of `/` and `/exhibitions` is the empty state. Then turn the early returns in test1/2/3/4-mobile into failures.

## CI mapping
- `pnpm test` = `turbo test`, which runs each package's `test` script:
  - apps/scraper vitest (default include) picks up the two parity tests, tests/ig-publisher/repost-slots and tests/scraper-trigger/config-parity.
  - apps/web vitest (excludes e2e/**).
  - one vitest per worker: image-proxy, ig-publisher and scraper-trigger (the last two since SWL-16, #145).
  - packages/supabase-client vitest.
- The E2E step runs Playwright with secrets.
- "Test CI scripts" runs `node --test scripts/*.test.mjs`. apps/scraper/tests/ci-deploy-scope.test.ts:28-35 pins that this step exists.
- No group in this slice runs in no job.
- **Why two workers' tests lived in apps/scraper until SWL-16:** workers/ig-publisher/README.md:124-131 said their logic is runtime-free and runs "under the scraper's vitest". Neither worker had vitest or a `test` script, and config-parity/repost-slots import apps/scraper/src as well.
- **Side effect: worker code is never type-checked in CI.** CI runs tsc only for web and scraper. apps/scraper/tsconfig.json includes only `src`, so neither its tests nor the worker files they import are checked, and the workers' own `typecheck` scripts are never called. Since then `pnpm typecheck` in CI checks all of them (OPS-06, #146).
- **Workers do not deploy from CI.** A green run does not ship them.

## Refactor safety
These break on an internal reshape with behaviour unchanged. Rewrite first if the refactor touches the code under them.
- **packages/supabase-client/tests/events.test.ts.** 58 builder-call assertions break on any equivalent rewrite of the query: bounds folded into `.or`, a switch to `.filter`/RPC, a different call order. The paged mock (:1391) hard-codes the builder method list, so adding `.lte`/`.in` throws.
- **Relative cross-package imports.**
  - `../../../../workers/...` in the two parity tests, config-parity and repost-slots.
  - `../../../../scripts/scraper-run-guard.mjs` in config-parity.
  - `../lib/concert-filters` in test13/test13-mobile.
  - Moving the workers, the tests or scripts/ breaks these mechanically.
- **Source-text pins.** cf-image.test.ts:182-191 regex-reads `CARD_IMAGE_WIDTHS = [` / `CARD_IMAGE_QUALITY = ` from apps/web/lib/image-variants.ts. config-parity reads `crons = [` and `GITHUB_REPO =` from wrangler.toml. A rename or move breaks them. They are deliberate contracts, so update them in the same change.
- **E2E class/DOM selectors** (Pattern 4). This is relevant only if components are reshaped. Files: test1, test2, test3, test4-mobile, test4-mobile-exhibitions, test8, test12, test12-mobile, test13. A pure backend/scraper refactor does not touch them.
- **Consolidating the two `sendAlert` implementations** changes at least one signature, which breaks the sendAlert describes in both alert test files.
- **photon.test.ts** asserts the mock WASM call log (`resizeCalls`, `freed`). Swapping photon calls breaks it with the same output.

## Not opened
None. Partially read: packages/supabase-client/tests/events.test.ts lines 760-1360 and 1470-1790 were reviewed by title only.
