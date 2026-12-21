# Web unit test audit: `apps/web/tests/**`

107 files, 1,269 tests (inventory counts; `it.each` counts once). All 107 opened. No test was run (0 of 10 runs used); every claim below comes from reading the test and its source.

## Summary

| Verdict | Files | Tests |
| --- | --- | --- |
| KEEP | 64 | 584 |
| KEEP-TIDY | 26 | 448 |
| REWRITE | 11 | 192 |
| MERGE | 6 | 45 |
| DELETE (whole file) | 0 | 0 |

Individual tests to delete inside kept files: 16 (json-ld 3, museum-hours 4, concert-badge 2, home-page 2, rail-header 2, concert-card 1, issue-categories 1, ssg-utils 1). Tests that prove nothing today and must be rewritten: about 40 (listed per row in the TSV).

The suite is mostly strong. Lib tests assert exact outputs, are named after real incidents, and seldom mock. The weak spots are a handful of source-text guards, tests that assert on a mock catalog instead of shipped copy, and a JSON-LD file that tests a copy of the code it claims to test.

## Patterns

**1. The test rebuilds the code under test.** `components/json-ld.test.ts:22` and `:35` define `buildWebsiteSchema` and `buildEventListSchema` in the test file. The 3 "WebsiteJsonLd schema" tests assert a local constant. The mirror says `@type: "ItemList"`; the real `EventListJsonLd` emits `CollectionPage` (`json-ld.test.ts:563`). The mirror drifted and every mirror test still passes.

**2. Copy assertions read the test's own translation table.** `about-page.test.tsx:18`, `privacy-page.test.tsx:31-34`, `components/hero-summary.test.tsx:35` mock `next-intl` with hand-typed catalogs. A wrong `messages/en.json` string passes. The about and hero catalogs still say "refreshed every 6 hours", which `content-accuracy.test.ts` forbids in real copy; the guard skips test files, so the stale copy lives on in mocks. 19 files mock `next-intl` this way. `exhibitions-breadcrumb.test.tsx:20` and `i18n/seo-metadata.test.ts:16` already use `createTranslator` over the real files; that is the pattern to copy.

**3. Loose matches that pass on unrelated page text.**
- `admin-rules-page.test.tsx:128` matches `/inactive/`, which the header `{n} inactive` always renders.
- `admin-category-keywords-page.test.tsx:120` and `admin-price-patterns-page.test.tsx:111` match `/pending review/`, which the always-present `<option>Inactive only (pending review)</option>` renders.
- `exhibition-rail.test.tsx:110` uses `toBeLessThanOrEqual(RAIL_MAX)`, which passes with zero cards.
- `lib/markdown/format.test.ts:258` wraps its only `expect` in `if (descIdx >= 0)`.
- `lib/museum-hours.test.ts:23-77`: every venue-matching case runs at Wed 14:00, where the matched venue and the default hours both return `open`. A matcher that always returns the default passes all 7.

**4. Source-text guards that pin code shape.** `admin-review-status-filter.test.tsx`, `admin-review-occurrences.test.ts` and `admin-no-native-confirm.test.ts` regex over page source. Their stated reason ("driving the page through RTL would test the harness") is contradicted by `admin-review-pagination.test.tsx`, which renders the same page with a supabase fake.

**5. Class-name assertions for state.** `home-page.test.tsx:1024,1034,1167,2453,2461` read the active pill from `bg-gradient`. `components/mobile-filters.test.tsx:64` counts `.rounded-full.bg-white`. `admin-runs-date-filter.test.tsx:107` finds day headers by `font-semibold`. Others: `concert-card.test.tsx:56`, `components/rail-header.test.tsx:59`, `event-card.test.tsx:220`, `components/date-range-picker.test.tsx:189`. A restyle with identical behavior fails them. `aria-pressed`, `aria-selected` or a `data-*` state attribute fixes each.

**6. Misplaced subjects.** `components/event-card.test.ts` tests `lib/event-utils` (formatTime, isNew), not the component. `components/time-section.test.ts:31` tests `getSingaporeHour` from `lib/event-utils`. `lib/scraper-schedule.test.ts` tests a re-export of `apps/scraper/src/lib/scraper-schedule.ts` and repeats the source list in `apps/scraper/tests/scraper-schedule.test.ts:232`. `home-page.test.tsx` (3,066 lines) holds ~10 components' tests that overlap `event-card.test.tsx` and `exhibition-rail.test.tsx`.

**7. Duplicate cases.** `lib/concert-badge.test.ts:242` repeats `:233` and `:99`. `:258` repeats `:170`'s input with a weaker assert. `lib/museum-hours.test.ts:176` (titled "open", asserts `closing_soon`) duplicates `:197`.

## Shared helpers worth extracting

- **Event fixture.** 17 files define a full ~40-line `Event` literal (`rg -l "deepseek_response: null" apps/web/tests`). Examples: `api-md.test.ts:27`, `lib/calendar-utils.test.ts:5`, `event-card.test.tsx:40`, `home-page.test.tsx:450`. A field added to `Event` touches all 17. Put `makeEvent(overrides)` in `tests/helpers/event.ts`.
- **Real-message translator.** Replace the 19 hand catalogs with one helper over `messages/en.json`/`zh.json`, as in `exhibitions-breadcrumb.test.tsx:20`. jscpd: faq-page/privacy-page 79 lines, about/privacy 64.
- **Chainable supabase builder.** Copied into 7 admin page tests (`admin-category-keywords-page.test.tsx:52`, `-pagination:47`, `-paging:58`, `admin-rules-page:54`, `-pagination:44`, `admin-price-patterns-page:45`, `admin-review-pagination:54`), plus `renderLoaded`/`nav`. One `fakeTable(rows, {clamp, record})` covers all of them and the status-filter rewrite.
- **Runs fixtures.** `DAYS`, `makeRow`, `rowsForDay`, `dayShown` are copied between `admin-runs-date-filter.test.tsx:39-109` and `admin-runs-pagination.test.tsx:39-114`.
- **Resend route setup.** Env + fetch stub + `__resetRateLimit` are copied in `api-contact.test.ts:7`, `api-feedback.test.ts:7`, `api-report-event.test.ts:7`.
- **`@/i18n/navigation` Link mock** is copied in 16 files, `next/navigation` in 12.

## Coverage gaps

Checked with `rg` over `apps/web/tests` for each source module path.

**CLAUDE.md "web `lib/` 100%" does not hold (inferred, high confidence).** No test imports these lib files: `email-validation.ts`, `extract-logic.ts`, `fetch-home-concerts.ts`, `require-env.ts`, `admin-fetch.ts`, `attribution.ts` (plus `supabase*.ts`, which `vitest.config.ts` excludes from coverage). `attribution.ts` is mocked at its only import site (`analytics-init.test.tsx:19`), so its code never runs. `fetchHomeConcerts` and `normalizeExtractLogic` are referenced by no test. `email-validation`, `require-env`, `rate-limit` and `admin-fetch` run only through route and page tests.

| Source | What is untested | Why it matters for a refactor | Test to add |
| --- | --- | --- | --- |
| `app/admin/api/ai-fix/route.ts` (117 lines), `session-audit/route.ts` (250), `trigger/route.ts` (54) | What each sends is tested: the DeepSeek body and the rows written (`admin-ai-fix-unavailable`, `admin-session-audit-unavailable`, `admin-deepseek-ceiling`) and the GitHub calls (`api-admin-trigger`). Not the 401 path or input validation: every one of these tests mocks `requireAdmin` to pass | A reshape of auth is invisible | Contract tests like `api-rule-mutation.test.ts`: 401 before any outbound call, 400s |
| `requireAdmin` at route level | Every route test mocks `requireAdmin` to reject; only `require-admin.test.ts` tests fail-closed (ADMIN_EMAILS unset) | Moving the check out of a route would still pass its test if the mock is wired | One table test: each route with real `requireAdmin`, unset ADMIN_EMAILS, assert 401 and no DB call |
| `/admin/rules`, `/admin/price-patterns` paging | Only `/admin/category-keywords` has a >1000-row walk test; the other two mocks return all rows in one `.range()` | The 1000-row clamp is a CLAUDE.md rule for all three pages | Copy `admin-category-keywords-paging.test.tsx` for each |
| `app/admin/review/[id]/page.tsx` (302), `admin/login/page.tsx` | Only the review page's Test Rule button (`admin-review-test-rule.test.tsx`); its save path and the login page have no test | The review editor saves rules through `normalizeExtractLogic` | Render test of save payload; unit test of `lib/extract-logic.ts` (4 wrapper shapes) |
| `middleware.ts` | No unit test; only e2e test10/test11 | `/zh/admin*` 308, markdown rewrite, `Vary: Accept` on every response | Unit test calling `middleware(new NextRequest(...))` |
| `components/report-modal.tsx` (401) | Only the extracted `computeTrapTarget` | Submit flow to `/api/report-event` and issue types untested | Render + submit test |
| `app/feed.xml/route.ts`, `app/data-sources.txt/route.ts` | No test (escapeXml is unit-tested separately) | Crawler surfaces; `DatasetJsonLd` points at both | Golden-body tests like `robots-txt.test.ts` |
| `app/[locale]/feedback/feedback-form.tsx` | Only the attachment size limit (`feedback-form.test.tsx`); the submit is untested | Posts multipart to `/api/feedback` | Render + submit test like `contact-form.test.tsx` |
| `lib/escape-html.ts` `escapeHtml`, `httpUrlOrNull` | Only via route tests | Shared by three email routes and calendar export | Add to the merged `tests/lib/escape-html.test.ts` |
| `app/[locale]/concerts/concerts-client.tsx` | Only URL writes (`concerts-client-url.test.tsx`) | Stadium/rest split and chip counts are tested in lib only, not wired | Render test of sections and chip counts |
| `scripts/check-link-imports.sh` | Runs nowhere: not in `package.json`, CI or the precommit skill (`rg check-link` finds only docs) | CLAUDE.md says the `next/link` rule is "enforced" by it; it is not | Wire it into `pnpm lint`, or a vitest guard like `self-hosted-fonts.test.ts:29` |

## Structure guards (tests that read source or build output as text)

| Test | Reads | Constraint | Verdict |
| --- | --- | --- | --- |
| `check-prerender.test.ts` | Runs `scripts/check-prerender.mjs` over fake HTML | Real CLAUDE.md rule (prerendered pages, `build:cf` gate). Route list comes from the script, so page moves don't break it | KEEP |
| `self-hosted-fonts.test.ts` | Scans `app/ components/ lib/ i18n/` for `next/font/google`; reads `app/fonts.ts`, `app/fonts/OFL-*.txt` | Real deploy failure (2026-12-03) | KEEP; moving `app/fonts.ts` or `app/fonts/` must update it |
| `content-accuracy.test.ts` | Scans `app/ components/ messages/`; reads `components/json-ld.tsx` | Copy rule from a marketing audit, not CLAUDE.md | KEEP; moving `json-ld.tsx` breaks test 3 |
| `prime-vercel-project.test.ts` | Runs `scripts/prime-vercel-project.mjs` | Deploy stub | KEEP |
| `admin-no-native-confirm.test.ts` | 3 admin page sources | Pins code shape (no `confirm(`, mentions `ConfirmDialog`) | REWRITE to render tests |
| `admin-review-status-filter.test.tsx` | `app/admin/review/page.tsx` | Pins query-chain text | REWRITE |
| `admin-review-occurrences.test.ts` | `app/admin/review/page.tsx` | Pins helper names and `const formatSGT` absence | REWRITE |

No unit test asserts `export const dynamic = "force-static"` or the absence of `next/link`. The first is covered by the build gate above; the second by nothing that runs.

## Component tests: rendered output or internals?

Mostly rendered output and user-visible behavior: roles, accessible names, text, hrefs, URL writes, analytics payloads. Exceptions are pattern 5 (class names, ~20 asserts in 9 files) and `components/hero-summary.test.tsx:23`, which mocks the module under test and renders its internal `HeroSummaryInner`. `home-page.test.tsx` does the same at `:252`.

## Refactor safety

These break on a pure internal reshape and should be rewritten before the refactor:

- **Source-path guards:** `admin-review-status-filter.test.tsx`, `admin-review-occurrences.test.ts`, `admin-no-native-confirm.test.ts` (rename or move a page, or restyle a query chain). `content-accuracy.test.ts:41` and `self-hosted-fonts.test.ts:39` break on a file move (update paths).
- **Test-only exports:** `lib/sitemap-cells.test.ts` imports `_dateKeyForStartForTest`/`_categoryKeyForTest`; `report-modal-trap.test.ts` imports `computeTrapTarget`; `rule-result-preview.test.ts` imports `evaluate`; `components/time-section.test.ts` imports `isSectionEnded`/`getRangeStartDateKey`. Inlining or renaming any of them fails the test with behavior unchanged.
- **Self-mocking:** `components/hero-summary.test.tsx:23` and `home-page.test.tsx:252` depend on `HeroSummaryInner` existing with its current props.
- **Class names:** pattern 5 list.
- **Module-path mocks:** 10 files `vi.mock("@/lib/supabase")`, 2 mock `@/lib/admin-fetch`, `home-page.test.tsx:383` mocks `@/lib/museum-hours`, `concert-rail.test.tsx:44` mocks `@/components/concert-card`. Moving those modules makes the mock miss silently, and the real module (or a network client) loads instead.
- **Vestigial mock:** `home-page.test.tsx:335` mocks `next/link`, which no web source outside admin imports.
- **Not refactor-blocking but fragile:** `lib/image-variants.test.ts` and `lib/legacy-redirects.test.ts` import `next/dist/...` internals (break on a Next upgrade). `sanitize-untrusted.test.ts:41,54` use wall-clock limits. `lib/concert-seo-surfaces.test.ts:23` calls `sitemap()` with supabase-server unmocked.

## Not opened

None. Skimmed after the first 150-200 lines because the pattern was uniform: `lib/museum-hours.test.ts` (lines 150-362, titles and asserts only), `components/date-range-picker.test.tsx` (lines 200-638, titles and asserts only). `home-page.test.tsx` was read in full.
