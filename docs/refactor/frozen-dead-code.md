# Frozen dead code

Code that nothing runs stays where it is until the last phase of the refactor ([issue #69](https://github.com/xfsnowind/sg-today/issues/69)). Some of it may be kept on purpose, so no refactor PR decides that question. This file is the list. If a path is here, leave it alone.

## Rules

| Rule | Detail |
| --- | --- |
| Do not delete | Removal happens only in the last phase, one item per commit, after the owner says delete or keep for that item. |
| Do not reshape | No dedup, no split, no rename, no move. Frozen code is not a refactor target, and its clones and long functions do not count against a PR. |
| One exception | A mechanical edit that the build needs is allowed: an import path after a live module moves, or a call site after a live signature changes. Nothing else changes in the same hunk. |
| Tests follow their subject | The 28 test files and the 15 groups of test cases under "Frozen test files" test frozen code. They are frozen with it and leave in the same commit as their subject. |
| Live code stays free | Code that frozen files import can still be refactored. Keep the frozen file compiling with the smallest edit. A path that a finding cites but "Paths" does not list is live. |
| Dead pieces stay put | A live refactor that rewrites the code around a dead piece leaves the piece where it is. Two cases today: PWD-01 removes `fetchAllRows` (WEB-06 is folded into PWD-01) from `apps/web/lib/fetch-all-rows.ts` and leaves the dead `ADMIN_PAGE_SIZE` export in the file. WEB-16 moves the FAQ lookup out of the locale files and leaves the dead `findFaqItem` in `faq-data.zh.tsx`. Both are WEB-22 pieces. |
| Kept items leave the list | When the owner keeps an item, it gets a header comment that says why and who uses it, and its row moves to "Kept on purpose". |

Dead test code is different. A test that cannot fail, repeats another test, or asserts on data it built itself is removed in the test work (step T1 in [the test plan](../test-plans/refactor-test-plan.md)). It does not wait.

## Whole files and call chains

Each row names a finding. A finding's `where:` also cites live code (the clone a dead file copies, callers, lines that change when the dead code goes), so the frozen paths are the ones under "Paths", not `where:`. Regenerate the file list for the scraper with `node scripts/refactor/unreachable.mjs apps/scraper`.

| Finding | What | Size | Question for the owner |
| --- | --- | --- | --- |
| OPS-01 | Delete the five per-slice price audits that `audit-prices.ts` replaced | 3,299 lines removed / 5 files |  |
| OPS-02 | Delete the five Phase 4 retry agents that `agent-retry-comprehensive.ts` subsumes | 4,709 lines removed, about 60 skill lines edited / 7 files | The event-audit skill says they are kept as reference implementations. |
| OPS-03 | Delete the two April launch-carousel generators | 1,968 lines removed / 3 files |  |
| OPS-05 | Delete four dead one-off audit and launch scripts | 1,439 lines removed / 4 files |  |
| OPS-09 | Delete `migrate-residual-flags.ts` and its test once prod has no residual rows | 428 lines removed / 2 files | Needs one read-only production query first. |
| OPS-10 | Retire `smoke-glm.ts` and `seed-tech-keywords.ts`, which keep dead `src` code alive | about 340 lines in scripts plus the `src/lib` file and test / 4 to 6 files | Both file headers record a deliberate choice to keep them. |
| PIPE-13 | Five unreferenced one-off scripts and an uncalled partition helper | ~830 lines removed / 9 files | `audit-rules.ts` holds real logic. Ask before deleting that one. |
| SOC-01 | Delete the `generate.ts` canvas path and the Anthropic SDK | ~1,370 source lines + 230 test lines removed / ~14 files (incl. package.json, pnpm-workspace.yaml, lockfile, 3 docs) |  |
| SOC-02 | Delete the 17 `LAYOUTS` chassis and their helpers | ~4,410 source lines + 182 test lines removed / ~26 files |  |
| SOC-03 | Delete the SVG reel harness (`reel-render`, `reel-chassis`, `reel-cover`) | 586 source lines + 154 test lines removed / 5 files |  |
| SOC-12 | 7,601 lines at the top level serve only the `-fixed` path | delete ~7,550 lines + ~3,500 test lines / ~40 files, or move 15 files | The `-fixed` skills are a documented fallback. Last local use 2026-09-30. |
| DATE-01 | Unreachable date handlers and helpers | about 860 source lines and about 700 test lines removed / 13 files (4 deleted, 4 edited, plus tests `tests/lib/handlers/onepa.test.ts`, `onepa-sessions.test.ts`, `esplanade.test.ts`, `natgallery.test.ts`, the OnePA block at `source-parsers.test.ts:138-205`, the stub cases in `stb.test.ts`, `sentosa.test.ts`, and the 14 `parseDateRangeString`/`parseDayMonthYear` cases in `date-utils.test.ts`) |  |
| DATE-03 | `safeParseEvent` has never had a production caller | about 180 source lines and about 200 test lines removed / 5 files (source, test, package.json, lockfile, sportshub.ts header) |  |
| DATE-04 | `learnRuleFromInlineCall` has no caller and its gates have drifted | 127 source lines and 392 test lines removed / 6 files, plus `docs/data-pipeline.md` and both `docs/scraper-workflow*.md` mentions | `docs/data-pipeline.md` records that it was kept on purpose. |
| PCD-07 | Dead code with no production caller | ~60 lines removed plus ~40 test lines / 6 files |  |
| WEB-01 | Delete the orphaned `/admin/review/[id]` route | ~320 lines removed / 1 file |  |
| WEB-09 | `twitter-image.tsx` is a copy of `opengraph-image.tsx` | ~140 lines removed / 1 file | Confirm X renders a card from `og:image` alone. |

## Dead pieces inside live files

These sit in files that the refactor will touch. Carry them through unchanged.

| Finding | What | Size | Question for the owner |
| --- | --- | --- | --- |
| WEB-21 | `revalidate` exports are inert and disagree | ~12 lines removed / 5 files |  |
| WEB-22 | Unused exports and one unused dependency | ~20 lines removed / 4 files plus the lockfile |  |
| PWD-07 | Dead shared exports and a dead table | about 25 lines removed / 2 files, plus an optional migration | The `categories` table part deletes data. |
| DATE-11 | `NO_TIME_SOURCES` in the occurrence classifier has no effect | 4 lines / 1 file |  |
| DATE-14 | The gbtb tuple wrapper `parseDateRange` has no production caller | 5 lines removed, about 21 test calls changed / 3 files | The tests that call it test live parsing. They are re-pointed, not deleted. |
| PIPE-18 | meetup strips a field `upsertEvents` already strips | ~6 lines removed / 1 file |  |
| SWC-16 | ReportModal: the `open` prop is always true | ~35 lines removed / 4 files |  |
| SWC-17 | SearchBar: a production-dead callback path and a URL rule buried in a hook | ~45 lines removed / 4 files |  |
| SWC-20 | `HeroSummary` requires an `events` prop it ignores | ~3 lines removed / 3 files |  |
| SWL-12 | Markdown branches on `occurrence_date`, which no producer sets | ~12 lines removed / 3 files |  |
| SSRC-04 | `formatErrorReason` in the SISTIC scraper has no production caller | ~21 lines removed / 1 file, plus its 4 tests |  |
| SRUN-09 | The `klook` branch in `tagAffiliateUrl` matches no source id | 1 line removed / 1 file, plus 1 test |  |
| SOC-06 | `resolveBestImagesForEvents` has no caller | ~11 lines removed / 1 file |  |
| SOC-08 | `pickCoverTemplate` and `assignCoverTemplates` are called only by tests | ~16 lines removed / 1 file, plus 2 tests |  |
| SOC-14 | The `ValueBias` copy in `query.ts` is exported but never imported | 1 keyword / 1 file |  |
| PCD-05 | The category cache re-checks a TTL it already checked | 3 lines removed / 1 file |  |
| SWC-15 | The `?? "..."` fallback after `t("errorBody")` in `ContactForm` never applies | 1 line removed / 1 file |  |
| SWC (Leave as is) | The `__sgTodayAnalyticsInitTimer` window stash in `AnalyticsInit` does nothing | ~7 lines removed / 1 file |  |
| SWL-13 | The SGT-midnight `sistic` branch in `formatTime` is unreachable | 1 line removed / 1 file |  |

## Paths

Verified on commit `8318bc97` (2026-12-22). The code under `apps`, `packages`, `workers` and `supabase` matches that commit and `main` at `d5e0f666`. How:

- Whole scraper files: `node scripts/refactor/unreachable.mjs apps/scraper`, then a rerun that drops the frozen scripts and the three `-fixed` package scripts from its entry points.
- Symbols, package entries and web paths: `rg` over `apps`, `packages`, `workers` and `scripts`, with tests left out.
- A path is listed only when nothing but tests and other frozen code reaches it. Anything a finding cites that fails this test is under "Cited in findings but not frozen".
- Four findings are frozen by decision, not by reachability. Next.js still serves or reads the WEB-01 route, `twitter-image.tsx` (WEB-09) and the WEB-21 exports. SOC-12 is reached only from the three `-fixed` package scripts, which the live skills tell you not to run.

A symbol entry freezes that symbol only. The rest of its file is live.

### Whole files and call chains

- **OPS-01** (`docs/refactor/findings/scripts-and-ci.md`)
  - `apps/scraper/scripts/audit-prices-api.ts`, `audit-prices-html-a.ts`, `audit-prices-html-b.ts`, `audit-prices-html-c.ts`, `audit-prices-html-d.ts` (whole files)
- **OPS-02** (`docs/refactor/findings/scripts-and-ci.md`)
  - `apps/scraper/scripts/agent-retry.ts`, `agent-retry-cdp.ts`, `agent-retry-cdp-deep.ts`, `agent-retry-cdp-natgallery-visitsg.ts`, `agent-sistic-recheck.ts` (whole files)
- **OPS-03** (`docs/refactor/findings/scripts-and-ci.md`)
  - `apps/scraper/scripts/generate-ig-final.ts`, `generate-rednote-carousel.ts` (whole files)
  - the `generate:carousel` and `generate:rednote` scripts in `apps/scraper/package.json`
- **OPS-05** (`docs/refactor/findings/scripts-and-ci.md`)
  - `apps/scraper/audit-sistic-verify.ts` (whole file)
  - `apps/scraper/scripts/audit-natgallery.ts`, `probe-sistic-wrong.ts`, `generate-exhibitions-launch.ts` (whole files)
- **OPS-09** (`docs/refactor/findings/scripts-and-ci.md`)
  - `apps/scraper/scripts/migrate-residual-flags.ts` (whole file). Its test is under "Frozen test files".
- **OPS-10** (`docs/refactor/findings/scripts-and-ci.md`)
  - `apps/scraper/scripts/smoke-glm.ts`, `seed-tech-keywords.ts` (whole files)
  - `apps/scraper/src/lib/seed-tech-keywords.ts` (whole file). Only the frozen script and its test import it.
  - the `seed:tech-keywords` script in `apps/scraper/package.json`
- **PIPE-13** (`docs/refactor/findings/scraper-pipeline.md`)
  - `apps/scraper/src/scripts/audit-dates.ts`, `audit-rules.ts`, `backfill-eventbrite-images.ts`, `export-events.ts`, `latest-run-audit.ts` (whole files)
  - `apps/scraper/src/lib/partition.ts` (whole file)
  - the `partitionSources` import and re-export in `apps/scraper/src/audit.ts`
- **SOC-01** (`docs/refactor/findings/scraper-social.md`)
  - `apps/scraper/src/social/generate.ts`, `text.ts`, `translate.ts`, `translation-loader.ts`, `templates/rednote.ts`, `templates/instagram.ts` (whole files)
  - every export of `apps/scraper/src/social/image.ts` except `downloadImage` (`hexToRgb`, `createGradientBuffer`, `ensureOutputDir`, `renderText`, `compositeOnBase`, `createCoverImage`, `createEventSlide`, `createCtaImage`), and the private helpers only they use
  - `GeneratedText`, `BRAND_ORANGE` and `BRAND_ORANGE_LIGHT` in `apps/scraper/src/social/types.ts`
  - the `@anthropic-ai/sdk` dependency in `apps/scraper/package.json`
- **SOC-02** (`docs/refactor/findings/scraper-social.md`)
  - `apps/scraper/src/social/layouts/index.ts`, `cta.ts`, `fit-image.ts`, `text-fit.ts` (whole files)
  - `apps/scraper/src/social/layouts/{overlay,block,whitespace,collage,card,polaroid,editorial,frame,tape,duotone,quote,magazine,stamp,notebook,ribbon,clipping,bubble}.ts` (17 whole files)
- **SOC-03** (`docs/refactor/findings/scraper-social.md`)
  - `apps/scraper/src/social/reel-render.ts`, `reel-chassis.ts`, `reel-cover.ts` (whole files)
- **SOC-12** (`docs/refactor/findings/scraper-social.md`)
  - `apps/scraper/src/social/legacy/**` (all files)
  - `apps/scraper/src/social/ps/contract.ts`, `ps/slide-data.ts`, `ps/type-helpers.ts` (whole files)
  - `apps/scraper/src/social/render-harness.ts`, `render-kit.ts`, `slide-lint.ts`, `placement.ts`, `text-metrics.ts`, `glyph-raster.ts`, `contrast.ts` (whole files)
  - `apps/scraper/src/social/layouts/types.ts`, `palettes.ts`, `auto-color.ts`, `register-fonts.ts` (whole files)
  - all of `apps/scraper/src/social/ps/covers.ts`: `CoverListing`, `CoverData`, `CoverTemplate`, the private drawing helpers, the six `c0N` templates, `COVERS` and `renderCover`. `cover-signals.test.ts` keeps the keys of `COVERS` equal to the live `COVER_TEMPLATES`. `pickCoverTemplate` and `assignCoverTemplates`, at the end of the file, are frozen under SOC-08.
  - the `social:check-combos`, `social:render-ps` and `social:verify-docs` scripts in `apps/scraper/package.json`
  - No live code imports `ps/covers.ts`: SOC-08 moved the selector to `cover-signals.ts`. The files above are reached only through `legacy/` or through other frozen files.
- **DATE-01** (`docs/refactor/findings/scraper-dates-and-rules.md`)
  - `apps/scraper/src/lib/handlers/onepa-sessions.ts`, `onepa.ts`, `esplanade.ts`, `natgallery.ts` (whole files)
  - `parseDayMonthYear` and `parseDateRangeString` in `apps/scraper/src/lib/dates/date-utils.ts`
  - the stub `handle` export in `apps/scraper/src/lib/handlers/stb.ts`, `sentosa.ts` and `mandai.ts`
  - the six dead entries of `sourceHandlers` in `apps/scraper/src/lib/dates/date-handler.ts`: `onepa`, `mandai`, `sentosa`, `esplanade`, `national-gallery`, `stb`. `extractDateTime` is called only with the four live keys.
- **DATE-03** (`docs/refactor/findings/scraper-dates-and-rules.md`)
  - in `apps/scraper/src/lib/jsonld/jsonld-event-safe.ts`: `SupportedEventType`, `AnyEvent`, `PlaceholderFlags`, `ParsedOffers`, `ParsedEvent`, `SUPPORTED_TYPES`, `pickSupportedType`, `parseOffers`, `parseNode`, `safeParseEvent`, and the `schema-dts` type import
  - the `schema-dts` dependency in `apps/scraper/package.json`
- **DATE-04** (`docs/refactor/findings/scraper-dates-and-rules.md`)
  - `learnRuleFromInlineCall` in `apps/scraper/src/lib/inline-rule-learning.ts` (whole file)
- **PCD-07** (`docs/refactor/findings/scraper-price-category-deepseek.md`)
  - `apps/scraper/src/lib/handlers/onepa-price.ts` (whole file)
  - `fetchDeepSeekJson` in `apps/scraper/src/lib/deepseek/deepseek.ts`
  - `invalidateCachedDeepSeekCategory` in `apps/scraper/src/lib/deepseek/deepseek-category-cache.ts`
  - no longer: the `export` keyword on `UPCOMING_RELEASES_HEADING` in `apps/scraper/src/lib/digest/upcoming-releases.ts`. `render-html.ts` imports it since #157.
- **WEB-01** (`docs/refactor/findings/web.md`)
  - `apps/web/app/admin/review/[id]/page.tsx` (whole file). Its Test Rule runs the body through `runRuleInSandbox` (#74), and a failed event read shows as an alert through `readErrorMessage` (#256), and a failed or refused Save shows as an alert and stays on the page (#286), like the live editor in `admin/review/event-detail.tsx`.
- **WEB-09** (`docs/refactor/findings/web.md`)
  - `apps/web/app/twitter-image.tsx` (whole file)

### Dead pieces inside live files

- **WEB-21** (`docs/refactor/findings/web.md`)
  - `export const revalidate` in `apps/web/app/[locale]/page.tsx`, `[locale]/events/[date]/page.tsx`, `[locale]/events/[date]/[category]/page.tsx`, `[locale]/concerts/page.tsx` and `[locale]/exhibitions/page.tsx`, with their comments
- **WEB-22** (`docs/refactor/findings/web.md`)
  - `getInboundAttribution` in `apps/web/lib/attribution.ts`
  - the `@supabase/ssr` dependency in `apps/web/package.json`
  - the `export` keyword on `hasRange` in `apps/web/app/admin/date-range-filter.tsx`. The function is live inside its file.
  - the `export` keyword on `ADMIN_PAGE_SIZE` in `apps/web/lib/fetch-all-rows.ts`. PWD-01 removed the rest of the file, so the file goes with this constant.
  - `findFaqItem` in `apps/web/app/[locale]/faq/faq-data.zh.tsx`. It goes with WEB-16 (rule "Host code replaced").
- **PWD-07** (`docs/refactor/findings/packages-workers-database.md`)
  - `Category` and `VenueInsert` in `packages/types/src/event.ts`
  - `GLM_API_URL`, `GLM_MODEL` and their comment in `packages/types/src/llm-config.ts`. Only the frozen `smoke-glm.ts` imports them.
  - the database table `categories` and its seed rows. No code reads it.
- **DATE-11** (`docs/refactor/findings/scraper-dates-and-rules.md`)
  - in `apps/scraper/src/lib/occurrences/occurrence-classifier.ts`: `NO_TIME_SOURCES`, the branch of `shouldGenerateOccurrences` that reads it, and the `isSGTMidnight` import that only that branch uses
- **DATE-14** (`docs/refactor/findings/scraper-dates-and-rules.md`)
  - `parseDateRange` in `apps/scraper/src/lib/handlers/gbtb.ts` (the tuple wrapper around `parseDateRangeDetailed`). The `parseDateRange` in `apps/scraper/src/sources/nparks.ts` is a different function and is live.
- **PIPE-18** (`docs/refactor/findings/scraper-pipeline.md`)
  - the loop in `scrapeMeetup` (`apps/scraper/src/sources/meetup.ts`) that deletes `_meetupOnline`, with its comment
- **SWC-16** (`docs/refactor/findings/structure-web-components.md`)
  - in `ReportModal` (`apps/web/components/report-modal.tsx`): the `open` prop (type and destructure), the reset effect keyed on `open`, the `if (!open) return;` guards and `open` in those effects' dependency arrays, the `open` argument of `useFocusTrap` (it was the fourth guard), and `if (!open) return null`
- **SWC-17** (`docs/refactor/findings/structure-web-components.md`)
  - in `Nav` (`apps/web/components/nav.tsx`): the `onSearch` and `initialSearch` props, their comment, and their pass-through to `SearchBar`
  - in `SearchBar` (`apps/web/components/search-bar.tsx`): the `onSearch` and `initialValue` props, the two `initialValue ??` fallbacks, the `if (onSearch) return;` guard and `onSearch` dependency of the URL-sync effect, and the `onSearch ??` choice in `emit`
- **SWC-20** (`docs/refactor/findings/structure-web-components.md`)
  - the `events` prop of `HeroSummary` (`apps/web/components/hero-summary.tsx`): its type and its `_events` destructure
- **SWL-12** (`docs/refactor/findings/structure-web-lib-packages.md`)
  - in `apps/web/lib/markdown/format.ts`: the `occurrence_date` branch of `formatWhenLine`, and the `& { occurrence_date?: string }` parameter type of `formatWhenLine` and `formatEventCard`
  - in `apps/web/lib/markdown/events.ts`: the `occurrence_date` line of `eventDateKey`, and the same intersection type in the props type, `eventDateKey` and the bucket map
- **SSRC-04** (`docs/refactor/findings/structure-scraper-sources.md`)
  - `formatErrorReason` in `apps/scraper/src/sources/sistic.ts`. Only `tests/sources/sistic.test.ts` calls it.
- **SRUN-09** (`docs/refactor/findings/structure-scraper-run.md`)
  - the `klook` branch of `tagAffiliateUrl` in `apps/scraper/src/lib/store/affiliate.ts`. No source has the id `klook`.
- **SOC-06** (`docs/refactor/findings/scraper-social.md`)
  - `resolveBestImagesForEvents` in `apps/scraper/src/social/image-enricher.ts`. `query.ts` writes the same `Promise.all` inline. `resolveBestImage` is live.
- **SOC-08** (`docs/refactor/findings/scraper-social.md`)
  - `pickCoverTemplate` and `assignCoverTemplates` in `apps/scraper/src/social/ps/covers.ts`. Only tests call them. `CoverSignals` and `rankCoverTemplates` are live, in `cover-signals.ts`.
- **SOC-14** (`docs/refactor/findings/scraper-social.md`)
  - the `export` keyword on the `ValueBias` copy in `apps/scraper/src/social/query.ts`. Nothing imports it from there. Since SSOC-04 moved the scoring to `score.ts`, nothing in the file uses the type either.
- **PCD-05** (`docs/refactor/findings/scraper-price-category-deepseek.md`)
  - in `getCachedDeepSeekCategory` (`apps/scraper/src/lib/deepseek/deepseek-category-cache.ts`): the second TTL check (`createdAt`, `ageMs`, `if (ageMs > ttlMs) return null`). The check above it already returned for an expired row.
- **SWC-15** (`docs/refactor/findings/structure-web-components.md`)
  - the `?? "Something didn't go through. ..."` fallback after `t("errorBody")` in `ContactForm` (`apps/web/app/[locale]/contact/contact-form.tsx`). `t` always returns a string.
- **SWC, "Leave as is"** (`docs/refactor/findings/structure-web-components.md`)
  - the `__sgTodayAnalyticsInitTimer` window stash and its comment in `AnalyticsInit` (`apps/web/components/analytics-init.tsx`). Nothing reads it.
- **SWL-13** (`docs/refactor/findings/structure-web-lib-packages.md`)
  - `if (isSGTMidnight(startStr) && source === "sistic") return null;` in `formatTime` (`apps/web/lib/events/display.ts`). `isAllDayEvent` already returns true for an SGT-midnight sistic row, so `formatTime` returns before it.

### Cited in findings but not frozen

These sites are live, or they change only when the dead code goes. Refactor them freely.

| Finding | Site | Why it is not frozen |
| --- | --- | --- |
| OPS-02 | the five `.gitignore` negations, the event-audit `SKILL.md` lines, the five agents in the `files` list of `apps/scraper/tsconfig.scripts.json` (left there, `tsc -p` fails with TS6053) | Edited when the agents go |
| SOC-01 | `downloadImage` in `image.ts` | Live: `scripts/social-fb-photos.ts` calls it. It requests the photo through `fetchPhoto` (SOC-06) |
| SOC-01 | the `zod@4` override in `pnpm-workspace.yaml`, the lockfile, the docs | Edited when the SDK goes |
| SOC-08, SOC-12 | `CoverSignals` and `rankCoverTemplates`, now in `cover-signals.ts` | Live: Phase A and `social:select` call the ranker |
| SOC-06 | `resolveBestImage` in `image-enricher.ts` | Live |
| SOC-01 | the `toSelectedEvent` re-export in `query.ts` | Goes with `generate.ts`, its only importer |
| SWL-13 | the rest of `formatTime` and `isAllDayEvent` | Live |
| DATE-01 | the `sistic`, `sportshub`, `gbtb`, `nparks` keys and the rest of `date-handler.ts` | Live: `extractDateTime` |
| DATE-01 | the OnePA section of both `docs/scraper-workflow*.md` | Edited when the handlers go |
| DATE-03 | `looksLikePlaceholderInstant`; the header comments of `jsonld-event-safe.ts` and `handlers/sportshub.ts` | Live code and live comments |
| DATE-04 | the gate chain of `learnDateRule` and `LEARN_CONFIDENCE` in `rules/date-rule-learning.ts`; `APPLY_CONFIDENCE` in `occurrence-backstop.ts`; `cacheFloor` in `deepseek/date-answer.ts` | Live: every date backstop runs `processAutoFix` |
| PIPE-13 | the comment that names `audit-rules.ts` in `lib/deepseek/deepseek.ts` | Edited when the script goes |
| PIPE-18 | `toEventInsert` in `upsert-plan.ts` | Live: it is why the meetup loop does nothing |
| PCD-07 | the `fetchDeepSeekJson` keys in six `vi.mock` factories | Test code edited when the function goes |
| PWD-07 | `supabase/migrations/20260403000000_initial_schema.sql` | Applied history. A drop is a new migration. |
| WEB-01 | `EventDetail` in `apps/web/app/admin/review/event-detail.tsx` | Live: the editor that replaced the dead route |
| WEB-09 | `apps/web/app/opengraph-image.tsx` | Live: the original that `twitter-image.tsx` copies |
| SWC-16 | the `ReportModal` mount in `event-card.tsx`, the rest of the modal's effects, the `<style>` keyframes | Live. The mount's `open` argument goes with the prop. |
| SWC-17 | route search, debounce, collapse and shortcut code in `search-bar.tsx` | Live |
| SWC-20 | the `events={events}` argument in `home-client.tsx` | Goes with the prop. tsc keeps it while the prop is required. |

## Frozen test files

Found by resolving every import and `vi.mock` target of every test file in `apps/scraper` and `apps/web`, and by `rg` for each frozen symbol. A test counts once per `it(` or `test(` in the source.

**Whole files: 28 files, 459 tests.**

| Test file | Tests | Subject |
| --- | --- | --- |
| `apps/scraper/tests/lib/handlers/onepa.test.ts` | 70 | DATE-01 |
| `apps/scraper/tests/lib/handlers/onepa-sessions.test.ts` | 29 | DATE-01 |
| `apps/scraper/tests/lib/handlers/natgallery.test.ts` | 13 | DATE-01 |
| `apps/scraper/tests/lib/handlers/esplanade.test.ts` | 6 | DATE-01 |
| `apps/scraper/tests/lib/handlers/onepa-price.test.ts` | 10 | PCD-07 |
| `apps/scraper/tests/lib/inline-rule-learning.test.ts`, `inline-rule-learning-visibility.test.ts` | 19 | DATE-04 |
| `apps/scraper/tests/scripts/migrate-residual-flags.test.ts` | 10 | OPS-09 |
| `apps/scraper/tests/lib/seed-tech-keywords.test.ts` | 9 | OPS-10 |
| `apps/scraper/src/social/__tests__/text.test.ts`, `translate.test.ts` | 21 | SOC-01 |
| `apps/scraper/src/social/__tests__/layouts.test.ts`, `fit-image.test.ts` | 7 | SOC-02 |
| `apps/scraper/src/social/__tests__/reel-chassis.test.ts`, `reel-cover.test.ts` | 8 | SOC-03 |
| `apps/scraper/src/social/__tests__/contrast.test.ts`, `placement.test.ts`, `render-harness.test.ts`, `render-kit.test.ts`, `slide-lint.test.ts`, `text-metrics.test.ts` | 169 | SOC-12 |
| `apps/scraper/src/social/legacy/__tests__/` (6 files: `combo-check`, `ps`, `ps-fixes`, `ps-styles`, `render-plan`, `render-ps-args`) | 78 | SOC-12 |
| `apps/scraper/src/social/__tests__/covers.test.ts` | 10 | SOC-12 (9 template tests), SOC-08 (1 `pickCoverTemplate` test) |

`onepa.test.ts` is frozen whole. Every export it tests lives in `handlers/onepa.ts`, which DATE-01 freezes whole, so it has no live half. `inline-rule-learning-text.test.ts` stays live: it reads `src/sources` text and does not import the module.

**Groups inside live test files: 15 groups, 61 tests.** The rest of each file is live.

| Test file | Group | Tests | Subject |
| --- | --- | --- | --- |
| `apps/scraper/tests/lib/handlers/source-parsers.test.ts` | `describe("OnePA parsers")` and its import | 11 | DATE-01 |
| `apps/scraper/tests/lib/date-utils.test.ts` | `describe("parseDayMonthYear")`, `describe("parseDateRangeString")` | 14 | DATE-01 |
| `apps/scraper/tests/lib/handlers/stb.test.ts` | `describe("handle")` | 3 | DATE-01 |
| `apps/scraper/tests/lib/handlers/sentosa.test.ts` | `describe("handle")` | 3 | DATE-01 |
| `apps/scraper/tests/lib/jsonld-event-safe.test.ts` | `describe("safeParseEvent")` | 12 | DATE-03 |
| `apps/scraper/tests/lib/deepseek-category-cache.test.ts` | `describe("invalidateCachedDeepSeekCategory")` | 2 | PCD-07 |
| `apps/scraper/tests/audit.test.ts` | `describe("partitionSources")` | 3 | PIPE-13 |
| `apps/scraper/src/social/__tests__/image.test.ts` | `describe("hexToRgb")`, `describe("createGradientBuffer")` | 3 | SOC-01 |
| `apps/scraper/src/social/__tests__/types.test.ts` | `it("brand color is defined")` | 1 | SOC-01 |
| `apps/scraper/src/social/__tests__/cover-signals.test.ts` | `it("no two consecutive themes share a template")` | 1 | SOC-08 |
| `apps/scraper/tests/sources/sistic.test.ts` | `describe("formatErrorReason")` | 4 | SSRC-04 |
| `apps/scraper/tests/lib/affiliate.test.ts` | `it("adds aid param to klook URLs")` | 1 | SRUN-09 |
| `apps/web/tests/home-page.test.tsx` | `it("calls onSearch with debounced value")` in `describe("Nav")` | 1 | SWC-17 |
| `apps/web/tests/lib/markdown/format.test.ts` | `it("uses occurrence_date when provided (recurring event)")` | 1 | SWL-12 |
| `apps/web/tests/admin-review-load-error.test.tsx` | `it("shows the error on /admin/review/[id] instead of Loading... forever")` and the `EventReviewDetail` import | 1 | WEB-01 |

`apps/web/tests/admin-review-test-rule.test.tsx` runs its two tests over both review pages through `describe.each`. The `/admin/review/[id]` entry of its `pages` table and the `EventReviewDetail` import go with WEB-01. The two tests stay, so the entry adds no test to the count.

Total: 43 test files, 520 tests. The other new dead pieces (SOC-06, SOC-14, PCD-05, SWC-15, the analytics timer, SWL-13) have no test of their own.

## Unreachable by decision, not frozen as dead

These files have no production caller because a source is switched off on purpose. They are not dead code. Each is a "Kept on purpose" candidate for the owner, and its tests stay live.

| Path | Reason | Tests |
| --- | --- | --- |
| `apps/scraper/src/sources/heritage.ts`, `apps/scraper/src/lib/handlers/heritage-fest-date.ts` | heritage.sg CloudFront 403s datacenter IPs. `heritage-museum` and `heritage-fest` are `group: "disabled"` in `lib/run/scraper-schedule.ts`, which says to keep the source and its tests until an SG egress path exists. | `tests/sources/heritage.test.ts`, `tests/sources/heritage-fest-fixture.test.ts`, `tests/lib/handlers/heritage-fest-date.test.ts`, `tests/handlers/heritage-fest-date.test.ts` (45 tests) |
| `apps/scraper/src/sources/reddit.ts` | `reddit` is `group: "disabled"` in `lib/run/scraper-schedule.ts` ("Temporarily disabled, low content quality"), and its line in `lib/run/orchestrator.ts` is commented out. | `tests/sources/reddit.test.ts` (8 tests) |

## Kept on purpose

None yet. The owner fills this in during the last phase.
