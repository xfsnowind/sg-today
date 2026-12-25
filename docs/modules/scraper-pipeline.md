# Scraper pipeline

The scraper pipeline is how one daily run turns upstream listings into rows in `events`. Each source file fetches a listing, maps items to `ScraperEvent`, and returns them to `defineSource`, which writes them through `upsertEvents()`. The orchestrator runs every source in parallel, records a `scraper_runs` row per source, then purges Eventbrite rows, flushes the category buffer and sends one digest email. Cross-source dedup runs after the scrape in the same process, even when the scrape throws. Date, price, category and DeepSeek logic live in other modules. This page covers only the run plumbing, the sources, storage and health reporting.

## Entry points

| How it starts | Command | Code |
| --- | --- | --- |
| Production, daily 03:00 SGT | Cloudflare worker `workers/scraper-trigger` dispatches `.github/workflows/scraper.yml`, which runs `pnpm --filter @sg-today/scraper start -- --mode <mode>` | `apps/scraper/src/index.ts` |
| Backup Actions schedule | `scraper.yml` cron `41 19 * * *` UTC, skipped by `scripts/scraper-run-guard.mjs` when the worker's run exists | same |
| One source, local | `pnpm --filter @sg-today/scraper start:local -- --source <name>[,<name>]` | `index.ts` single-source branch: `runSources` with `report: null` and `inTurn`. No digest, no store emptied, no dedup |
| Long-running scheduler | `start:local -- --cron` | `index.ts` cron branch, `startDailyCron` (`lib/run/run-daily.ts`) with `node-cron` on `SCHEDULE_GROUPS.daily`. A tick skips while the previous run is going and exits 1 once that run passes 23 hours |
| Local shadow audit | `pnpm --filter @sg-today/scraper audit:local [-- --source a,b]` | `apps/scraper/src/audit.ts`: `runSources` with `report: null`, then dedup and its own checks |
| Reset the DB | the `sg-today-reset-db` skill runs `tsx src/scripts/delete-all-events.ts` | `src/scripts/delete-all-events.ts` |

`--mode` accepts `all`, `scrape` and `dedup` (`lib/run/parse-step-mode.ts`, `fast` and `slow` are deprecated aliases). The cadence, worker and backup cron are described in `docs/deployment-and-ops.md` §1 and `docs/scraper-workflow.md` §1.4.

## How it works

```mermaid
flowchart TD
  A[index.ts --mode all] --> B[runScrapeThenDedup]
  B --> C[runScrapers]
  C --> D[runScraper x15, Promise.allSettled]
  D --> E[defineSource: the source's collect, upsertEvents, persistPendingOccurrences, reportAbandonedRows]
  C --> F[purge + prune Eventbrite, flushCategoryBuffer]
  F --> G[buildScrapeDigest, trackHealthHistory, sendScrapeDigest]
  B --> H[dedup]
```

1. `index.ts` parses `--mode` and calls `runScrapeThenDedup({ scrape: runScrapers, dedup })` from `lib/run/run-daily.ts`. It exits 1 when either step threw or any source failed.
2. `runScrapers` (`lib/run/orchestrator.ts`) hands `ALL_SOURCES` to `runSources` (`lib/run/run-sources.ts`), which holds the run from start to end and decides when each store is emptied. It starts by clearing the session DeepSeek dedup map (`lib/run/scrape-session-dedup.ts`), the occurrence-fallback counter, and the caches of the three learned-rule tables (`clearRuleCache`, `clearPricePatternCache`, `clearCategoryKeywordCache`), so each run of a `--cron` process reads `date_format_rules`, `price_patterns` and `category_keywords` afresh. It then runs `runScraper(source, fn)` for each source.
3. `runScraper` (`runner.ts`) inserts a `scraper_runs` row with `status: "running"`, calls the source, builds an `ExtractionReport` (`lib/health/extraction-report.ts`), and updates the row to `success` or `failed`. An `UpsertEventsError` keeps the fetched count, and the created and updated counts of the batches that landed, on a failed row. It never throws. When a write to that row fails, the summary says so (`notRecorded`), and the digest has one Watch line for all such sources.
4. A source (`sources/<name>.ts`) fetches with `fetchTextRecorded` or `fetchJsonRecorded` (`lib/fetch/fetch-recorded.ts`), which record a failed request and call `politeFetch` (`lib/fetch/fetch.ts`: identifying User-Agent, 15 s default timeout), maps items to `ScraperEvent`, calls date, price and category helpers from other modules, then returns its events. `defineSource` (`lib/run/source-run.ts`) ends the run of every source: it calls `upsertEvents` with `persistPendingOccurrences` as the `afterWrite` callback, then `reportAbandonedRows` for the eight sources that declare `listing: "complete"` (gbtb, mandai, natgallery, nparks, sentosa, sistic, sportshub, visitsg), then the source's own last step (sentosa's stale-row sweep). All eight but mandai return a `ListingCoverage`. When the run read only part of the listing, or (sportshub) could not read the listing's blob, the check is skipped with a structure warning that names what was read.
5. `upsertEvents` (`lib/store/upsert.ts`) reads and writes; what it writes is decided in `lib/store/upsert-plan.ts`, without I/O. `keepFirstPerSourceId` dedups the batch by `source_id`. `selectBackstopTargets` names the recurring rows without sessions, and the shell runs the occurrence backstop for those that are not confirmed. Only then, so that no wait for DeepSeek lies between the read and the write (#401), it reads the stored rows for the no-clobber fallbacks (`image_url`, `on_sale_at`, sold-out state, the time of a `confirmed` row, and the stored fee, or the stored "free", of a row marked `_feeUnread`) in chunks of 50 ids and throws on a read error. `planUpsert` then strips `_`-prefixed fields, makes strings well-formed UTF-16 (`lib/store/well-formed-text.ts`), recomputes `is_free` and `category` (categorizing `${_categoryHint} ${title}` when the source passes a label, and writing explicit null prices on free rows), tags URLs (`lib/store/affiliate.ts`), and groups the rows into one request per key set. For a stored `confirmed` row, `keepConfirmed` (`lib/store/confirmed-row.ts`) keeps the time and names the event for the digest when this run read another (#401). The shell upserts on `(source, source_id)`, puts an event that was confirmed since the read back under `needs_review`, stamps the learned keywords that fired, and hands the written rows to `routeSuspiciousCategories` (`lib/category/route-suspicious.ts`). An optional `afterWrite` callback gets the rows that landed, except confirmed ones whose stored sessions stay. When a batch fails, the others are still written and it throws an `UpsertEventsError` that carries the written counts.
6. Sources report trouble into process-wide buffers. `recordFetchFailure` (`lib/health/fetch-failure-stats.ts`) is for a refused fetch, and `fetch-recorded.ts` calls it for the source. A listing request passes `record: recordListingFailure` (`lib/health/listing-failure.ts`), which files a 404 as a missing listing: as a fetch failure it would read as a withdrawn event page. A detail-page or URL sweep reports through `recordSweepFailures`, which escalates the run when any request got a 403 or more than 10% were refused, and otherwise files the failures as `scattered` (a Watch line, listed in the digest details under its own heading, apart from the block heading). `recordStructureWarning` (`lib/health/structure-warnings.ts`) is for missing markup, a truncated listing (meetup's online-timezone pages past `ONLINE_TZ_FETCH_LIMIT` are a `budget` truncation; esplanade, gbtb, luma, meetup, nlb, nparks, onepa, sentosa, sportshub and visitsg file theirs through `lib/health/budget-cap.ts`, and so does sistic for its detail pages), a field that events of a listing came without (nlb, onepa, gbtb and sentosa count it through `lib/health/missing-fields.ts`), a check the run skipped (`skippedCheck`), or a Supabase step that failed after the page parsed (`kind: "database"`: sentosa's stale-row sweep, the `ended-rows.ts` and `on-sale-state.ts` reads), which the digest files under its own heading with a check-Supabase fix.
7. After every source settles, `runSources` calls `runPostScrape` (`lib/run/post-scrape.ts`), which runs `purgePastEventbriteEvents` and then `pruneCancelledEventbriteEvents` (`lib/store/cleanup-eventbrite.ts`), and flushes the category buffer. The two cleanup steps return an `EventbriteCleanup`: counts, with `null` for a step whose DB call failed and did nothing, and one failure per failed step (`purge`, `sweep-read`, `cancel`). The 404 sweep's refused HEADs go through `recordSweepFailures`. It then empties the failure and autofix stores into one `RunSignals` value, passes that to the digest, and resets the DeepSeek stats once the digest is sent. A run that throws leaves what was not emptied for the next digest of the process.
8. `buildScrapeDigest` makes the digest from the signals. `buildHealth` splits zero-found sources against `KNOWN_EMPTY_SOURCES`, adds dry-day streaks from `getZeroStreaks` (`lib/health/zero-streaks.ts`, which returns `{ streaks, readError }`; a failed `scraper_runs` read becomes `zeroStreaksReadFailure`, and no dry source is then called a quiet day), and passes fetch failures, structure warnings, learned rules that threw (`drainRuleFailures`), failed reads of the three learned-rule tables (`drainRuleReadFailures`, by `kind` date, price or category), the failed `scraper_runs` read and Eventbrite cleanup failures through `trackHealthHistory` (`lib/health/health-history.ts`), which reads and writes `scrape_health_snapshots`. A signal from a check or cleanup step this run skipped is carried forward from the last snapshot, so it neither clears nor restarts at day 1. `sendScrapeDigest` (`lib/digest/send.ts`) hands the result to `buildDigestReport` (`lib/digest/report.ts`), which makes every sum, sort and decision of the email once and returns null for a run with nothing to say. Its health part comes from `classifyHealth` (`lib/digest/health-summary.ts`): the tier of each signal, the headline and the subject's ACTION REQUIRED are one result. `renderText` and `renderHtml` print that report, and the email goes to Resend.
9. `dedup()` (`dedup.ts`) pages through every `active` and `duplicate` event, counts a row that came on two pages once (#769), reads the descriptions of the sources in `DESCRIBED` and the last 100 rows of `scraper_runs`, and throws on a read error. What it hides is decided in `lib/dedup/plan.ts`, without I/O, in four passes. Before them, `ticketsBesideCards` hides a ticket of ArtScience Museum whose exhibitions all have a card, and the museum in front of the titles is taken off (#849). `planDedup` first takes the rows of several sources that link to one page (canonical URL), on any day, and keeps the source with the highest rank in `SOURCE_PRIORITY`. Second, it takes one source's own rows on one UTC day that name one place in two ways or are one event published twice (one start, similar titles that name no other language, `isOtherLanguage`, #837), unless two places or two communities hold them (`isElsewhere`, #852), and keeps the row that a reader can go to (not cancelled, not for the residents of one estate), else the one that the source listed last, else the one that is already `active`. Two rows with one full title and two starts both stay when the source has listed them in one run and still lists them (`areBothListed`, #789). Third, it takes one source's rows on one SGT day that are one event under different titles, such as the sign-up pages that several communities have for one festival (`lib/dedup/one-event.ts`, #742). Fourth, it takes two sources' rows with one title on one SGT day, or with titles that `one-event.ts` joins, unless they name different places or one is a community event with its own start (`areDuplicates`, `whyApart` in `lib/dedup/dedup-utils.ts`). Every pass but the first skips a row that it has hidden itself (#768), the third also what the second hid, and the fourth what any other hid. The job prints one line per decision and writes the difference: newly hidden rows become `duplicate`, and only when every hide succeeded do rows no longer picked return to `active`. Each write is guarded by the status it expects. A failed batch does not stop the others, and the run throws one combined error.

## File map

Line counts: `git ls-files apps/scraper/src/{index,runner,dedup,audit}.ts apps/scraper/src/sources apps/scraper/src/scripts | xargs wc -l`, plus the listed `lib/` files.

### Run plumbing

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `src/index.ts` | CLI entry, `--mode`, `--source`, `--cron` branches | none (top-level script) | 153 |
| `src/runner.ts` | One source run with its `scraper_runs` row | `runScraper`, `ScraperFn`, `ScraperRunSummary` | 104 |
| `src/lib/run/run-daily.ts` | Scrape then dedup, dedup survives a scrape failure. Overlap and hang guard for `--cron` | `runScrapeThenDedup`, `startDailyCron` | 115 |
| `src/lib/run/orchestrator.ts` | Source inventory, digest assembly | `ALL_SOURCES`, `runScrapers` | 309 |
| `src/lib/run/run-sources.ts` | A run from start to end, and when each store that it writes to is emptied | `runSources`, `RunSignals`, `RunOptions` | 113 |
| `src/lib/run/source-run.ts` | How the run of every source ends: upsert, sessions, abandoned-row report | `defineSource`, `SourceSpec`, `Collected`, `Source` | 116 |
| `src/lib/run/post-scrape.ts` | Eventbrite purge and 404 sweep after every source, as one result for the digest | `runPostScrape` | 26 |
| `src/lib/run/scraper-schedule.ts` | Cron strings and the `/admin/scrapers` inventory | `SCHEDULE_GROUPS`, `getScraperSchedules` | 158 |
| `src/lib/run/scrape-session-dedup.ts` | Share in-flight DeepSeek promises within one run | `dedupedDeepSeekCall`, `clearScrapeSessionDedup` | 60 |
| `src/lib/fetch/map-with-concurrency.ts` | Bounded-parallel map that returns errors: detail pages, the 404 sweep, inline DeepSeek | `mapWithConcurrency`, `DEEPSEEK_CONCURRENCY` | 68 |

### Storage

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `src/lib/store/supabase.ts` | Service-role client, throws at import without env | `supabase` | 13 |
| `src/lib/store/upsert.ts` | Batch upsert of events and occurrences: the requests, their order and their failures | `upsertEvents`, `upsertOccurrences` | 419 |
| `src/lib/store/upsert-plan.ts` | What a batch writes, decided from the scraped events and the stored rows, without I/O | `planUpsert`, `keepFirstPerSourceId`, `selectBackstopTargets`, `countWritten`, `StoredRow` | 416 |
| `src/lib/store/confirmed-row.ts` | What a write keeps of an event the operator confirmed, and how this run's reading differs from it | `keepConfirmed`, `agreesWithConfirmed`, `StoredSchedule`, `ConfirmedDrift` | 179 |
| `src/lib/store/upsert-error.ts` | Error that carries the fetched and written counts | `UpsertEventsError` | 24 |
| `src/lib/store/well-formed-text.ts` | Lone-surrogate repair, safe truncation, and a short one-line form for a message | `toWellFormedText`, `truncateWellFormed`, `oneLine` | 25 |
| `src/lib/store/affiliate.ts` | UTM and affiliate params on outbound URLs | `tagAffiliateUrl` | 22 |
| `src/lib/store/cleanup-eventbrite.ts` | ToS purge of past rows, with or without an end, 404 soft-cancel (500 rows a run, a rotating window past that), per-step failures for the digest | `purgePastEventbriteEvents`, `pruneCancelledEventbriteEvents`, `EventbriteCleanup` | 372 |
| `src/lib/store/ended-rows.ts` | Ended rows a detail-page scraper may skip, and the stored rows an ended entry still shows as live | `loadEndedRowIds`, `loadUnendedRowIds`, `notOverFilter`, `RECHECK_DAYS` | 218 |
| `src/lib/store/ended-grace.ts` | The grace period of an ended event, tested on an event in memory | `hasEndedPastGrace`, `ENDED_GRACE_DAYS` | 25 |

### Health reporting

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `src/lib/health/fetch-failure-stats.ts` | Aggregate refused fetches per run, block-or-scattered rule for sweeps | `recordFetchFailure`, `recordSweepFailures`, `isRefusal`, `drainFetchFailures` | 208 |
| `src/lib/health/listing-failure.ts` | A rejected listing request: its 404 is a missing listing, anything else a fetch failure | `recordListingFailure` | 22 |
| `src/lib/health/budget-cap.ts` | What a run says when it left something unread, and how far it read: a cap of ours on its requests (`budget` truncation), a limit we chose (`chosen`), a page that failed (Watch), or one that leads nowhere | `withinBudget`, `reportBudgetCap`, `reportPageCap`, `reportChosenLimit`, `withinChosenLimit`, `CHOSEN_LIMITS`, `reportPageFailed`, `reportDeadEnd`, `reportCutShort` | 140 |
| `src/lib/health/missing-fields.ts` | The events of a listing without an id, a title or a start: one structure warning per field, which escalates past half of them | `reportMissingFields` | 83 |
| `src/lib/health/structure-warnings.ts` | Aggregate markup breaks, truncations, skipped checks and failed database steps per run | `recordStructureWarning`, `drainStructureWarnings`, `EVENTBRITE_SWEEP_BUDGET_SELECTOR` | 151 |
| `src/lib/health/zero-streaks.ts` | Consecutive dry SGT days from a paged read of `scraper_runs`, or the read's error | `getZeroStreaks`, `computeStreaksFromRows`, `KNOWN_EMPTY_SOURCES` | 139 |
| `src/lib/health/health-history.ts` | Days running, new and cleared signals, carried signals for skipped checks, `scrape_health_snapshots` | `trackHealthHistory`, `computeSignalHistory`, `ruleFailureSignal`, `ruleReadFailureSignal`, `cleanupFailureSignal`, `carriedSignals` | 542 |
| `src/lib/store/abandoned-rows.ts` | Active rows, not over yet, that the listing stopped naming, skipped on a partial read | `reportAbandonedRows`, `findAbandonedRows`, `retireAbandonedRows`, `pairAbandonedRows`, `ListingCoverage` | 437 |
| `src/lib/health/extraction-report.ts` | Per-run midnight (`isSGTMidnight`) and needs-review counts over every row the run wrote, read in pages. Null, and a line in the digest, when a page cannot be read (#699) | `buildExtractionReport` | 92 |
| `src/lib/digest/report.ts` | What a run hands over (`ScrapeDigest`) and the report the email is rendered from (`DigestReport`), or null with nothing to say. Every sum and sort of its lists is here | `buildDigestReport`, `ScrapeDigest`, `DigestReport`, `unaccountedPaidCalls` | 439 |
| `src/lib/digest/health-summary.ts` | Health signals, classified once: tier (Needs action, Watch, No action needed) and wording of each line, headline, escalation of the subject | `classifyHealth`, `ScrapeHealth`, `HealthReport`, `hasEscalatedHealth`, `ZERO_STREAK_ALERT_DAYS` | 873 |
| `src/lib/digest/render-text.ts` | Subject and text part of the email, from the report | `renderSubject`, `renderText` | 744 |
| `src/lib/digest/render-html.ts` | HTML part, from the report: tiles, tables, and the counters the text part prints | `renderHtml`, `renderDigestTime` | 869 |
| `src/lib/digest/send.ts` | Read the mail settings from the environment, post to Resend | `sendScrapeDigest` | 77 |

### Fetch and text helpers

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `src/lib/fetch/fetch.ts` | `fetch` with User-Agent, Accept presets, timeout. Only heritage, luma's listing and visitsg's venue pages send their own User-Agent: they use the injected `fetch` | `politeFetch`, `SGTODAY_UA` | 68 |
| `src/lib/fetch/fetch-recorded.ts` | Ask for a page and record its failure, unless its url holds a secret | `fetchTextRecorded`, `fetchJsonRecorded`, `fetchRecorded` | 107 |
| `src/lib/fetch/page-pause.ts` | The pause between two pages of a long walk: half a second, or what the source asks for | `pauseBetweenPages` | 11 |
| `src/lib/fetch/cursor-check.ts` | Why a page of a listing read by cursor leads nowhere although the listing goes on (meetup, eventbrite) | `cursorCheck` | 29 |
| `src/lib/fetch/html-utils.ts` | Tag strip, entity decode, URL resolve, slug | `stripHtmlTags`, `decodeEntities`, `htmlToText`, `resolveUrl`, `slugFromUrl` | 110 |
| `src/lib/fetch/sitemap-parser.ts` | `<loc>` extraction, NatGallery URL filter | `parseSitemapXml`, `filterNatGalleryEventUrls` | 52 |

### Dedup and audit

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `src/dedup.ts` | Read the events and the last runs, print and write what the plan decides, status-guarded | `dedup` | 182 |
| `src/lib/dedup/plan.ts` | Which rows are duplicates, why, and whose status changes, without I/O | `planDedup`, `ticketsOfConferences`, `DedupRow`, `SourceRun` | 529 |
| `src/lib/dedup/one-event.ts` | Rules for one event under different titles, each for the sources it was checked on (#742) | `whyOneEvent`, `isElsewhere`, `isSignUpFor`, `isOnLaterDay`, `isForSome`, `isOtherLanguage`, `exhibitionsOf`, `withoutMuseum`, `conferenceOf`, `isTicketOfConference`, `DESCRIBED` | 449 |
| `src/lib/dedup/dedup-utils.ts` | Title comparison (Latin letters, then the others), canonical URL, reasons why two sources' rows are two events | `areDuplicates`, `whyApart`, `canonicalUrl`, `stripVenueSuffix` | 233 |
| `src/audit.ts` | Local shadow audit: scrape, dedup, validate (reads every page before it writes), SQLite export | `runValidationAndAutoFix` | 346 |
| `src/lib/audit/audit-db.ts` | SQLite schema and access for the audit | `initAuditDb`, `importEvents`, `getAllSources` | 187 |
| `src/lib/audit/audit-sweeps.ts` | The audit's category and price sweeps over the stored events | `runCategoryFix`, `runPriceFix` | 248 |
| `src/lib/audit/validator.ts` | Placeholder start (SGT or UTC midnight that `raw_date_text` contradicts), inverted-end and ended-before-stored checks (audit only); an event that ended after it was stored is not an issue (#277) | `validateExtraction`, `namedClockTimes` | 100 |
| `src/lib/audit/price-verify.ts` | What a live page says about the price, per source, and the verdict on a row. The audit agents import it | `observeEventbriteApi`, `observeGenericHtml`, `HTML_OBSERVERS`, `findJsonLdOffers`, `classifyPrice` | 529 |
| `src/lib/audit/price-verify-io.ts` | Fetches the page or the Eventbrite answer that `price-verify.ts` reads | `observeEvent` | 69 |
| `src/lib/audit/price-report.ts` | Markdown and terminal report of `scripts/audit-prices.ts` | `buildPriceReport` | 208 |
| `src/lib/audit/audit-retry.ts` | Phase 4 of the event audit: does a page confirm the stored date, its price, and the verdict, which never turns to `wrong_*` | `dateEvidence`, `pricesFrom`, `classifyRetry`, `skippedResult`, `RetryReason`, `RetryResult` | 430 |

### Sources

Each file exports `scrape<Name>`, made by `defineSource` from the source's key, its `listing` and its `collect` function. "Listing failure" says what happens when the listing fetch is refused. "Records" means `recordFetchFailure`, "throws" means `runScraper` marks the run failed, "swallows" means a console line and a zero. "Parsing in file" is logic that `CLAUDE.md` places in `lib/`.

| File | Source key | Listing | Listing failure | Parsing in file | Lines |
| --- | --- | --- | --- | --- | --- |
| `sources/activesg.ts` | activesg | none, deliberate stub | n/a | none | 21 |
| `sources/eventbrite.ts` | eventbrite | REST search, place and keyword, continuation cursor, at most 5 pages each | throws | ~240-line DeepSeek description block, the rest is in `handlers/eventbrite.ts` | 837 |
| `sources/sistic.ts` | sistic | REST offset pages, detail API | records | DeepSeek detail-time block | 1055 |
| `sources/onepa.ts` | onepa | token then REST pages | records | small helpers only | 406 |
| `sources/luma.ts` | luma | `__NEXT_DATA__` of popular and category pages | throws (popular), records (category) | geo filter | 476 |
| `sources/stb.ts` | visitsg | one HTML page with embedded card JSON | records, throws on 0 cards | none, see `handlers/visitsg-cards.ts` and `handlers/visitsg-venue.ts`. It reads the stored ids and the venue pages, and reports unreadable dates | 242 |
| `sources/gardens-by-the-bay.ts` | gbtb | JSON API pages | records | none, see `handlers/gbtb-listing.ts` and `handlers/gbtb.ts`. It reads the stored starts of the "Until" events in one request, and the event pages for a price | 278 |
| `sources/national-gallery.ts` | natgallery | sitemap, JSON-LD per page | asks again after a refusal, then records; throws on sitemap and on no event | free detection, placeholder start and end, "When:" prose | 649 |
| `sources/sentosa.ts` | sentosa | sitemap, `__JSS_STATE__` per event page; APIM POST per month, then the events page, when no event page gives an event | records, APIM `success: false` included; throws when the stored rows cannot be read | Finds each page's stored row by address, or by title and start day when the page moved, and compares the pages with the number the events page lists. Stale-row sweep after an APIM scrape (a failed UPDATE is a database structure warning). An event page becomes a row in `lib/handlers/sentosa-page.ts`, the listings in `lib/handlers/sentosa-listing.ts` | 748 |
| `sources/nparks.ts` | nparks | form POST pages, detail pages of cards with no amount | records (listing and detail) | none, see `handlers/nparks-listing.ts` | 308 |
| `sources/sports-hub.ts` | sportshub | AEM JSON blob, every detail page | records (listing and detail), structure warning on a 200 with nothing parsed or a broken blob | on-sale extraction; the pages are read in `lib/handlers/sportshub-*.ts`. A run without the blob writes nothing: it compares the cards of the page, or of the old listing, with the stored rows and names the shows that have none | 384 |
| `sources/esplanade.ts` | esplanade | sitemap, `__NEXT_DATA__` or JSON-LD per page | records | fetch-budget URL selection, price and free merge | 367 |
| `sources/nlb.ts` | nlb | POST REST, this month and next | records | none | 281 |
| `sources/mandai.ts` | mandai | one HTML page | throws, 403 and 429 recorded with a zero | `data-props` decoder, HTML card parser | 392 |
| `sources/meetup.ts` | meetup | GraphQL cursor, at most 5 pages | throws on the first page, keeps what was read on a later one | price-prose fallback | 339 |
| `sources/heritage.ts` | heritage-museum, heritage-fest | HTML pages (disabled, 403 from CI) | records | two card parsers | 323 |
| `sources/reddit.ts` | reddit | JSON search (disabled) | swallows | none | 43 |

### Scripts

| File | Responsibility | Lines |
| --- | --- | --- |
| `src/scripts/delete-all-events.ts` | Delete every event and occurrence (reset-db skill) | 58 |
| `src/scripts/audit-rules.ts` | Re-run the rule chain, DeepSeek on misses, write mismatches (nothing runs it, kept on purpose, #705) | 459 |

## Data shapes

- `ScraperEvent` and `EventInsert` (`packages/types/src/event.ts`). A source builds `ScraperEvent`, without a `category`: `upsertEvents` computes it. Any key starting with `_` is transient and never reaches the DB (`toEventInsert` in `lib/store/upsert-plan.ts`). `_pendingOccurrences` is the main one. `_categoryHint` carries the source's own label into categorization.
- `OccurrenceInsert` (`packages/types/src/event.ts`). Written by `upsertOccurrences` through the `replace_event_occurrences` RPC, with a non-atomic fallback that the digest counts.
- `events`. Read and written by `upsertEvents`, `dedup`, `cleanup-eventbrite.ts`, `abandoned-rows.ts`, `ended-rows.ts`, `extraction-report.ts`, and sentosa's stale-row sweep. Unique on `(source, source_id)`. `updated_at` is set by the `events_updated_at` trigger, not by scraper code.
- `event_occurrences`. Written per event by `persistPendingOccurrences` (other module) and `upsertOccurrences`.
- `scraper_runs`. One row per source per run: `started_at`, `finished_at`, `status`, `events_found`, `events_created`, `events_updated`, `error_message`, `extraction_report`. Read by `zero-streaks.ts`, `dedup.ts` and `/admin/runs`.
- `scrape_health_snapshots`. One row per run: `created_at` and a `signals` JSON array of `HealthSignal`. Read and written by `health-history.ts`.
- In-process buffers, drained once per run: `FetchFailure[]`, `StructureWarning[]`, and from other modules the autofix buffer, DeepSeek stats, and the learned-rule failures and rule-read failures of `lib/rules/learned-rules.ts`. They feed `ScrapeDigest` (`lib/digest/report.ts`).
- `ExtractionReport` (`packages/types/src/scraper-run.ts`), built by `lib/health/extraction-report.ts`. Stored as JSON on the `scraper_runs` row.
- `AuditEvent` (`lib/audit/audit-db.ts`). The SQLite row the local audit exports.

## Invariants and traps

- A zero from a real page body is a defect, a fetch failure must be recorded, a warning carries its duration, and a row can go stale while the source looks healthy. The four rules and their history are in `CLAUDE.md` ("Scraper failures must never be silent") and `docs/data-pipeline.md` §5. Every enabled source records or throws on a refused listing fetch. Only the disabled reddit stub swallows one.
- `KNOWN_EMPTY_SOURCES` holds `activesg` only, and a guard test keeps broken sources out. A source that cannot be fetched at all leaves `ALL_SOURCES` and gets `group: "disabled"` in `SCHEDULES`. See `lib/run/scraper-schedule.ts:110-123`.
- `ALL_SOURCES` and `SCHEDULES` must name the same enabled sources, and `SCHEDULE_GROUPS` must match the worker's `wrangler.toml` and `scraper.yml`. `apps/scraper/tests/scraper-schedule.test.ts` and `apps/scraper/tests/scraper-trigger/config-parity.test.ts` pin both.
- `upsertEvents` must strip by `_` prefix, not by name. An unknown column fails the whole batch. A request writes the union of its rows' keys and NULL where a row lacks one, so rows go out one request per key set. See the comments on `toEventInsert` and `groupByColumns` in `lib/store/upsert-plan.ts`.
- `source_id` is a permanent identity. Changing how a source derives it (any `slugFromUrl`, `toSourceId`, `slugify`) creates new rows and orphans the old ones. See `docs/data-pipeline.md` §5.
- Every Supabase read that can exceed 1000 rows must go through `fetchAllPages` from `@sg-today/supabase-client`, which pages by rows received and stops on the exact count. A read that names its ids goes through `inChunks`. See the comments in `packages/supabase-client/src/paging.ts` and `docs/web-architecture.md` (admin pagination).
- dedup must run after every source and must run when the scrape throws. Do not move it into `runScrapers`. See the header of `lib/run/orchestrator.ts` and `docs/scraper-workflow.md` §2.9.
- Cadence stays once a day because of meetup's ToS posture. See `docs/scraper-workflow.md` §1.4.
- Timestamps go through `lib/dates/sgt-time.ts`. Several sources still build `+08:00` strings by hand, and some sentinels depend on that exact shape (`mergeDateWithTime` in `lib/handlers/sportshub-detail.ts`). Read `docs/data-pipeline.md` §2 before changing a date path.
- Changing scraper rules, regexes, allow-lists or handlers needs the four-step audit in `CLAUDE.md` ("ADD-only by default").
- Never run a scraper with `DEEPSEEK_API_KEY` set without asking first. eventbrite and sistic call DeepSeek from inside the source.

## Overlap and duplication

- The recurring-occurrence block is shared by five sources (`lib/occurrences/pending-occurrences.ts`). gbtb and sistic have a variant. PIPE-02.
- Each source re-implements the tail (upsert, occurrences, abandoned rows). Seven report abandoned rows, six of them with a listing-coverage gate. PIPE-03.
- Five paged reads keep a loop of their own (`dedup.ts`, two in `audit.ts`, `zero-streaks.ts`, `audit-sweeps.ts`): without a count they stop after one page, or they stop at the first short page, unlike `fetchAllPages`. PIPE-05.
- luma and meetup share the loop over event pages (`lib/jsonld/detail-override.ts`). stb's loop over venue pages stays its own: each venue is another site, so it neither waits between two pages nor stops at a refusal. PIPE-07.
- eventbrite and sistic each own a DeepSeek cache-call-apply flow that `lib/autofix/date-backstop.ts` also implements. PIPE-09.
- HTML strip and entity decode variants, each with another output than `lib/fetch/html-utils.ts` for some text. PIPE-10 replaced the four that had none.
- Hand-built `+08:00` strings in some sources and handlers beside `lib/dates/sgt-time.ts`. PIPE-11.
- Six copies of 12-hour clock conversion in sources. PIPE-12.
- eventbrite holds most of its parsing. PIPE-14.
- Five ways to retire a row the listing stopped showing. PIPE-15.
- `audit.ts` asks DeepSeek about the stored events in three passes after its scrape (dates that fail `validateExtraction`, categories, prices). The daily scrape has none of them: it asks inline. They stay (PIPE-16).
- Chunked `.in()` reads and writes by id are written three times, each with its own chunk constant. PIPE-20.
- The Eventbrite cleanup sweep is a fourth hand-written "collect failures, then `recordSweepFailures`", eventbrite's detail requests (#289) a fifth, nparks' detail pages (#346) a sixth, and sistic's 404s (#601) a seventh. PIPE-21.
