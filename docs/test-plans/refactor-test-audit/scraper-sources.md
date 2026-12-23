# Scraper sources, top-level, handlers, scripts, fixtures: test audit

Goal: decide which tests stay, go, or are missing before the refactor. No code or tests were changed. I ran one vitest command over 3 files (dedup, handlers/heritage-fest-date, sistic-fixture): 60/60 passed.

## Summary

48 test files (934 tests), plus 3 rows for fixtures and the loader.

| Verdict | Files | Tests |
| --- | ---: | ---: |
| KEEP | 23 | 306 |
| KEEP-TIDY | 11 | 207 |
| REWRITE | 11 | 400 |
| MERGE | 3 | 21 |
| DELETE (file) | 0 | 0 |

- Fixture rows: `fixtures/mandai-keeper-talks-2026-05-01.html` is DELETE (no test references it). `fixtures/mandai-events-2026-05-01.html` is KEEP-TIDY (move it under `fixtures/mandai/`). `_helpers/load.ts` is KEEP.
- Single tests to delete: `activesg.test.ts` 'returns the correct shape', `gbtb.test.ts:403` (same case as `gbtb-fixture.test.ts:116`), `meetup.test.ts:290` and `:272` (same as `:465`, `:444`), and `sistic-fixture.test.ts:54` and `:83`, which assert on the fixture JSON and run no code.
- Merges: `handlers/heritage-fest-date.test.ts` into `tests/lib/handlers/heritage-fest-date.test.ts`. `nparks-fixture.test.ts` into `nparks.test.ts`. `stb-price-fallback.test.ts` into `mandai-price-fallback.test.ts` as one `it.each`.
- REWRITE in this slice almost always means a whole scrape test is wired to fakes, not that the cases are wrong. The regression cases named after real events stay. The harness under them changes.

## Patterns

1. **Mocks that reimplement the code under test.** The scrape tests then check the stub, not the parser.
   - `sources/stb.test.ts:13-21` replaces `handlers/stb.parseDate` with a regex.
   - `sources/sentosa.test.ts:44-55` replaces `parseSentosaDate` with `new Date(raw + "+08:00")`.
   - `sources/mandai.test.ts:23-36` replaces `parseMandaiDateLabels`. `nlb.test.ts:10`, `stb.test.ts:10` and `sentosa.test.ts:41` replace `html-utils.stripHtmlTags`.
   - `sources/nparks.test.ts:7-10` and `sports-hub.test.ts:47-50` make `extractDateTime` always null. `sistic.test.ts:40-43` defaults it to null.
2. **Mock in, same value asserted out.** Every "occurrence integration" block mocks `shouldGenerateOccurrences`, `parseOccurrenceText` and `generateOccurrences`, then asserts the mock's own output: `eventbrite.test.ts:1570`, `gbtb.test.ts:546`, `meetup.test.ts:315`, `sports-hub.test.ts:1331`. The same mocks are set for the whole file, so no scrape test in these 5 files runs the real occurrence path. `sistic.test.ts:2553` shows the right shape: real modules, asserted dates.
3. **Vacuous or contradictory assertions.**
   - `dedup.test.ts:124`, `:689` and `:728` assert `updateMock).toHaveBeenCalled()`, not which id is hidden. The fix is to read the `.in` ids, as `runPair` at `:830` already does, or to move them onto the `eventsTable` fake (`:42`) and read `statuses()`.
   - `dedup.test.ts:350` is titled "does NOT cross-source dedupe" but asserts one row is marked.
   - `sistic-fixture.test.ts:54` and `:83` assert on loaded JSON.
   - `mandai-fixture.test.ts:140` has a conditional expect that passes when the result is null.
   - `sistic.test.ts:317` uses `toBeGreaterThanOrEqual(1)` and `if (ev2) {…}`.
   - `eventbrite.test.ts:384` asserts only `found`.
4. **Zero-on-failure tests that a fetch-failure block now repeats.** Each of these asserts `{found:0}` on HTTP 500, a 403 or a network error and nothing else. The source records the failure (#71, PR #111; mandai's 403/429), and a "listing fetch failures must reach the digest" block feeds the same input and also asserts `drainFetchFailures`, so they can go:
   - `gbtb.test.ts:241` and `:253` (block at `:720`), `nlb.test.ts:201` and `:213` (`:433`), `nparks.test.ts:136` and `:149` (`:830`), `stb.test.ts:176` and `:188` (`:826`), `sentosa.test.ts:612` and `:628` (`:1058`).
   - `mandai.test.ts:245` asserts a 403 as an empty listing; `:260` asserts the recorded failure for the same input.
   - `meetup.test.ts:696` is still titled "silently skips events that 403". The pass records the 403 (#126), and `detail-page-fetch-failures.test.ts` asserts that; the title is wrong, the test is not.
5. **Fetch stubs that depend on call order.** `mockResolvedValueOnce` and `callCount` counts: sports-hub 64, sentosa 55, onepa 48, stb 40, meetup 18, nlb 21, mandai 17. `sports-hub.test.ts:110-121` documents how this broke on the AEM migration, but the file still has 33 `callCount === 1` / `callCount <=` checks.
6. **"Golden fixture" files that never run a scraper.** `sistic-fixture`, `natgallery-fixture`, `nparks-fixture`, `visitsg-fixture`, `sports-hub-fixture` and `mandai-fixture` call pure parsers only. Most of those parsers already have 10-40 cases in `tests/lib/handlers/*`. Most `*-2026-06-21` fixtures are hand-written snippets under 3 KB padded with `x`, not captures. `docs/scraper-fixture-coverage.md` also has a stale line: heritage-fest "date-range BAIL" is now parsed natively.
7. **Tests of the wrong path.** `esplanade.test.ts` drives the legacy JSON-LD fallback (`esplanade.ts:244`), not the live `__NEXT_DATA__` path. `sports-hub.test.ts` drives the Drupal fallback (`sports-hub.ts:429-441`), not AEM. `mandai.test.ts` and `mandai.integration.test.ts` use the data-props template mandai dropped in 2026-07.

## Shared helpers worth extracting

- **Supabase fake that records writes.** Sites: `dedup.test.ts` (20 copies of the select→neq→order→range / update→eq|in chain, beside its own `eventsTable` fake at `:42`), `runner.test.ts:3-18` (read back by `mock.results[1]`), `sentosa.test.ts:8-34`, `gbtb.test.ts:5-35`, `migrate-residual-flags.test.ts:8-23`. The same `from→select→eq→eq→single` stub is copied in esplanade, eventbrite, luma, mandai, meetup, national-gallery, onepa and sports-hub.
- **Fetch stub routed by URL.** Seeds already exist: `luma.test.ts:139` (`defaultRoute`) and `sports-hub.test.ts:119` (`isListingUrl`). It would replace about 300 order-based stubs, plus 44 inline routers in eventbrite and 56 in sistic.
- **`upsertedRows()` accessor.** `(upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0]` appears 181 times in `sources/`.
- **One shared mock for the occurrence modules (classifier, text parser, generator).** It is copied in eventbrite, gbtb, luma, meetup and sports-hub; jscpd measures 46 lines between gbtb and meetup. Better to delete these mocks than to share them.
- **The deepseek-cache and deepseek-stats mock blocks** are the same in `eventbrite.test.ts:31-48` and `sistic.test.ts:21-39`.
- **Sitemap and JSON-LD page builders.** `esplanade.test.ts:43-58`, `national-gallery.test.ts:35-55` (42-line clone) and `meetup.test.ts:597`.
- **The r2 tmp-root setup (`seed`/`touch` + `makeClient`)** is in all 3 `scripts/social-r2-*.test.ts`.
- **Freezing the clock** with `vi.useFakeTimers({toFake:["Date"]})` appears in sistic, sistic-pagination-cap, match-split and esplanade.

## Coverage gaps

**Sources with no recorded-page-in, `ScraperEvent[]`-out test (the main list).** I checked by `rg` for each `scrape*` function across `tests/` and read every match.

| Source | Best existing test | What is missing |
| --- | --- | --- |
| eventbrite | hand-built search/detail JSON (`eventbrite.test.ts`) | a recorded search response (with and without `ticket_availability`) plus one event detail |
| sistic | hand-built list/detail JSON; `sistic-fixture` is parser-only | a recorded list page plus detail JSON through `scrapeSistic` (the open "start_date ≠ first show" issue has no failing test) |
| onepa | hand-built token/page JSON | a recorded events page |
| luma | synthetic `__NEXT_DATA__` envelopes | a trimmed real popular page plus one category page |
| visitsg (stb) | stubbed `parseDate`; fixture is parser-only | the listing fixture and a venue detail page through `scrapeVisitSG` |
| natgallery | synthetic JSON-LD; fixture is parser-only | a recorded sitemap excerpt plus the 3 detail fixtures through `scrapeNatGallery` |
| sentosa | stubbed `parseSentosaDate` | a recorded API month plus a JSS fallback page |
| nparks | `extractDateTime` mocked to null | the listing plus detail fixtures through `scrapeNParks` with the real date pipeline |
| esplanade | legacy JSON-LD path only | `detail-next-data-2026-08-24.html` plus a sitemap excerpt through `scrapeEsplanade` |
| nlb | hand-built API JSON | a recorded API page |
| meetup | hand-built GraphQL nodes | a recorded GraphQL response; the open AEST/AUD group-timezone issue has no test |
| mandai | `mandai.integration` on the retired template | the same test over `listing-li-cards-2026-11-07.html` |
| heritage-fest (disabled) | parsers only; `scrapeHeritageFest` has no test at all | fixture through `scrapeHeritageFest`, before re-enabling |
| heritage-museum (disabled) | inline HTML, `found > 0` | a recorded sub-site page |
| reddit (disabled) | synthetic JSON | none needed while disabled |

Covered end to end: sportshub (`sports-hub-aem.test.ts`, `sports-hub-match-split.test.ts`) and gbtb (`gbtb-fixture.test.ts`, on hand-trimmed JSON). activesg is a stub.

**Other gaps:**
- **A failure-signal contract test across all sources.** For every entry in `ALL_SOURCES`, a 500 and a thrown error on the first fetch must either throw or `recordFetchFailure`. Each live source does one or the other today (gbtb, nlb, sentosa, stb, nparks and mandai call `recordFetchFailure`; eventbrite and meetup throw; grep of `src/sources`), but no one test walks `ALL_SOURCES`, so a new source is not held to it. Type: contract.
- **`reportAbandonedRows`.** Seven sources call it, and `abandoned-rows-coverage.test.ts` pins six of them (gbtb, nparks, sistic, visitsg, natgallery, mandai) for complete and partial listings; sportshub is pinned in its own tests. Nothing ties the list to `ALL_SOURCES`. Type: contract over `ALL_SOURCES`.
- **`src/index.ts`.** `--source`, `--cron` and step-mode dispatch have no test (`parse-step-mode` is tested in `tests/lib`). Type: unit on an extracted `main(argv)`.
- **Scripts that write to prod.** `scripts/retire-non-sg-eventbrite.ts` and the `scripts/retire-abandoned-rows.ts` wiring have no test (the lib half is in `tests/lib/abandoned-rows-retire.test.ts`). Type: unit with a recording supabase fake.
- **Real date and occurrence paths through each scraper.** No source test runs `extractDateTime` or the occurrence generator for eventbrite, gbtb, luma, meetup, nparks or sports-hub. The characterization tests above should run them, with only DeepSeek and supabase faked.

## Refactor safety

These break on an internal reshape with behaviour unchanged. Fix them first.

- **Module mocks keyed by path.** Renaming or moving a mocked module makes `vi.mock` silently stop applying, so the test starts running real code or another stub. Sites:
  - `lib/dates/date-handler.js`: nparks, sports-hub, sports-hub-aem, match-split, sistic.
  - `lib/handlers/{stb,sentosa,mandai}.js` and `lib/fetch/html-utils.js`: stb, sentosa, mandai, nlb.
  - The 3 `lib/occurrences/occurrence-*` modules: eventbrite, gbtb, luma, meetup, sports-hub.
  - `lib/price/price-runner.js` and `lib/price/price-prose.js`: both `*-price-fallback` files.
  - `lib/onsale/onsale-extract.js`, `lib/store/abandoned-rows.js`, `lib/occurrences/persist-occurrences.js`: the sportshub and sistic files.
  - `lib/deepseek/deepseek-cache.js` and `lib/deepseek/deepseek-stats.js`: eventbrite, sistic.
- **Hand-built PostgREST chains.** `dedup.test.ts` and `dedup-pagination.test.ts` (select→neq→order→range), `runner.test.ts` (positional `from()` results), `sentosa.test.ts:821-920` (method-name list) and `migrate-residual-flags.test.ts`. Any query reshape in `dedup.ts` (this branch is `refactor/dedup-consolidation`) turns the dedup tests on hand-built chains red: 20 in `dedup.test.ts` and the 5 in `dedup-pagination.test.ts`. The 14 tests on `dedup.test.ts`'s `eventsTable` fake (`:42`) read the statuses left behind; that fake is the one to move the rest onto.
- **Order-based fetch stubs** (pattern 5): adding, reordering or parallelising a fetch breaks them with no change in behaviour.
- **Private helpers exported only for tests**, which a helper merge would orphan:
  - sentosa `stripHtml`, onepa `stripOnepaHtml`, stb `decodeEntities`: three private HTML strippers.
  - eventbrite `toISOTimestamp`, `isMidnightUTC`, `fetchImageUrl`, `fetchEventbriteDescription`.
  - nlb `toSGT`, `getMonthRange`.
  - sistic `normalizeOverflowTime`, `formatErrorReason`, `isScheduleText`.
  - mandai `slugify`, `extractImageUrl`; gbtb and esplanade `slugFromUrl`.
  - These test real behaviour, so move each test with its helper. `toISOTimestamp` uses raw `new Date` and `Intl`, which breaks the `lib/dates/sgt-time.ts` rule. Its 13 tests are the safety net for moving it onto `sgt-time`.
- **The two price-fallback tests** mock the same internals of two cloned functions (`mandai.ts:33`, `stb.ts:284`). Merging those functions into one in `lib/` breaks both files. Rewrite as one `it.each` that asserts only price fields and `applyPriceAutoFix`.
- **Naming-only blockers.** `audit.test.ts` (subject is `lib/partition.ts`) and `handlers/heritage-fest-date.test.ts` (a second copy of a `tests/lib/handlers` file) will mislead whoever moves those modules.

## Not opened

None. Every file in the slice was opened. These were read in full for the first 150 lines, then skimmed through the test outline and selected sections, because the pattern was uniform: `eventbrite.test.ts`, `sistic.test.ts`, `sports-hub.test.ts`, `sentosa.test.ts`, `national-gallery.test.ts`, `nparks.test.ts`, `stb.test.ts`, `meetup.test.ts`, `luma.test.ts`, `onepa.test.ts`, `dedup.test.ts`. Fixture files were checked for size, references and a content sample, not read line by line.
