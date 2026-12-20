# Scraper pipeline

The scraper pipeline is how one daily run turns upstream listings into rows in `events`. Each source file fetches a listing, maps items to `ScraperEvent`, and writes them through `upsertEvents()`. The orchestrator runs every source in parallel, records a `scraper_runs` row per source, then purges Eventbrite rows, flushes the category buffer and sends one digest email. Cross-source dedup runs after the scrape in the same process, even when the scrape throws. Date, price, category and DeepSeek logic live in other modules. This page covers only the run plumbing, the sources, storage and health reporting.

## Entry points

| How it starts | Command | Code |
| --- | --- | --- |
| Production, daily 03:00 SGT | Cloudflare worker `workers/scraper-trigger` dispatches `.github/workflows/scraper.yml`, which runs `pnpm --filter @sg-today/scraper start -- --mode <mode>` | `apps/scraper/src/index.ts` |
| Backup Actions schedule | `scraper.yml` cron `41 19 * * *` UTC, skipped by `scripts/scraper-run-guard.mjs` when the worker's run exists | same |
| One source, local | `pnpm --filter @sg-today/scraper start:local -- --source <name>[,<name>]` | `index.ts` single-source branch, no digest, no dedup |
| Long-running scheduler | `start:local -- --cron` | `index.ts` cron branch, `node-cron` on `SCHEDULE_GROUPS.daily` |
| Local shadow audit | `pnpm --filter @sg-today/scraper audit:local [-- --source a,b]` | `apps/scraper/src/audit.ts` |
| Reset the DB | the `sg-today-reset-db` skill runs `tsx src/scripts/delete-all-events.ts` | `src/scripts/delete-all-events.ts` |

`--mode` accepts `all`, `scrape` and `dedup` (`lib/parse-step-mode.ts`, `fast` and `slow` are deprecated aliases). The cadence, worker and backup cron are described in `docs/deployment-and-ops.md` §1 and `docs/scraper-workflow.md` §1.4.

## How it works

```mermaid
flowchart TD
  A[index.ts --mode all] --> B[runScrapeThenDedup]
  B --> C[runScrapers]
  C --> D[runScraper x15, Promise.allSettled]
  D --> E[source fn: fetch, map, upsertEvents, persistPendingOccurrences]
  C --> F[purge + prune Eventbrite, flushCategoryBuffer]
  F --> G[buildScrapeDigest, trackHealthHistory, sendScrapeDigest]
  B --> H[dedup]
```

1. `index.ts` parses `--mode` and calls `runScrapeThenDedup({ scrape: runScrapers, dedup })` from `lib/run-daily.ts`. It exits 1 when either step threw or any source failed.
2. `runScrapers` (`lib/orchestrator.ts`) clears the session DeepSeek dedup map (`lib/scrape-session-dedup.ts`) and the occurrence-fallback counter, then runs `runScraper(source, fn)` for each entry in `ALL_SOURCES`.
3. `runScraper` (`runner.ts`) inserts a `scraper_runs` row with `status: "running"`, calls the source, builds an `ExtractionReport` (`lib/extraction-report.ts`), and updates the row to `success` or `failed`. An `UpsertEventsError` keeps the fetched count on a failed row. It never throws.
4. A source (`sources/<name>.ts`) fetches with `politeFetch` (`lib/fetch.ts`: identifying User-Agent, 15 s default timeout), maps items to `ScraperEvent`, calls date, price and category helpers from other modules, then calls `upsertEvents`. Sources with recurring events also call `persistPendingOccurrences`. sportshub alone calls `reportAbandonedRows`.
5. `upsertEvents` (`lib/upsert.ts`) dedups by `source_id`, reads stored rows for no-clobber fallbacks (`image_url`, `on_sale_at`, sold-out state), strips `_`-prefixed fields, makes strings well-formed UTF-16 (`lib/well-formed-text.ts`), recomputes `is_free` and `category`, tags URLs (`lib/affiliate.ts`), runs the occurrence backstop for recurring rows, upserts on `(source, source_id)`, and queues suspicious categories for DeepSeek.
6. Sources report trouble into process-wide buffers. `recordFetchFailure` (`lib/fetch-failure-stats.ts`) is for a refused fetch. `recordStructureWarning` (`lib/structure-warnings.ts`) is for missing markup or a truncated listing.
7. After every source settles, `runScrapers` calls `purgePastEventbriteEvents` and `pruneCancelledEventbriteEvents` (`lib/cleanup-eventbrite.ts`) and flushes the category buffer.
8. `buildScrapeDigest` drains the autofix buffer and DeepSeek stats. `buildHealth` splits zero-found sources against `KNOWN_EMPTY_SOURCES`, adds dry-day streaks from `getZeroStreaks` (`lib/zero-streaks.ts`), and passes fetch failures and structure warnings through `trackHealthHistory` (`lib/health-history.ts`), which reads and writes `scrape_health_snapshots`. `sendScrapeDigest` (`lib/email.ts`) renders text and HTML and posts to Resend.
9. `dedup()` (`dedup.ts`) revives every `duplicate` row, pages through all non-duplicate events, marks cross-source duplicates by canonical URL and by same-day title match (`lib/dedup-utils.ts`), and marks same-source venue variants, keeping the row with the newer `updated_at`.

## File map

Line counts: `git ls-files apps/scraper/src/{index,runner,dedup,audit}.ts apps/scraper/src/sources apps/scraper/src/scripts | xargs wc -l`, plus the listed `lib/` files.

### Run plumbing

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `src/index.ts` | CLI entry, `--mode`, `--source`, `--cron` branches | none (top-level script) | 151 |
| `src/runner.ts` | One source run with its `scraper_runs` row | `runScraper`, `ScraperFn`, `ScraperRunSummary` | 89 |
| `src/lib/run-daily.ts` | Scrape then dedup, dedup survives a scrape failure | `runScrapeThenDedup` | 67 |
| `src/lib/orchestrator.ts` | Source inventory, run loop, digest assembly | `ALL_SOURCES`, `runScrapers` | 295 |
| `src/lib/scraper-schedule.ts` | Cron strings and the `/admin/scrapers` inventory | `SCHEDULE_GROUPS`, `getScraperSchedules` | 158 |
| `src/lib/scrape-session-dedup.ts` | Share in-flight DeepSeek promises within one run | `dedupedDeepSeekCall`, `clearScrapeSessionDedup` | 60 |
| `src/lib/map-with-concurrency.ts` | Bounded-parallel map that returns errors | `mapWithConcurrency`, `DEEPSEEK_CONCURRENCY` | 67 |

### Storage

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `src/lib/supabase.ts` | Service-role client, throws at import without env | `supabase` | 12 |
| `src/lib/upsert.ts` | Batch upsert of events and occurrences | `upsertEvents`, `upsertOccurrences` | 406 |
| `src/lib/upsert-error.ts` | Error that carries the fetched count | `UpsertEventsError` | 20 |
| `src/lib/well-formed-text.ts` | Lone-surrogate repair and safe truncation | `toWellFormedText`, `truncateWellFormed` | 21 |
| `src/lib/affiliate.ts` | UTM and affiliate params on outbound URLs | `tagAffiliateUrl` | 24 |
| `src/lib/cleanup-eventbrite.ts` | ToS purge of past rows, 404 soft-cancel | `purgePastEventbriteEvents`, `pruneCancelledEventbriteEvents` | 97 |
| `src/lib/ended-rows.ts` | Ended rows a detail-page scraper may skip | `loadEndedRowIds`, `hasEndedPastGrace`, `ENDED_GRACE_DAYS` | 112 |

### Health reporting

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `src/lib/fetch-failure-stats.ts` | Aggregate refused fetches per run | `recordFetchFailure`, `drainFetchFailures` | 108 |
| `src/lib/structure-warnings.ts` | Aggregate markup breaks and truncations per run | `recordStructureWarning`, `drainStructureWarnings` | 91 |
| `src/lib/zero-streaks.ts` | Consecutive dry SGT days from `scraper_runs` | `getZeroStreaks`, `computeStreaksFromRows`, `KNOWN_EMPTY_SOURCES` | 114 |
| `src/lib/health-history.ts` | Days running, new and cleared signals, `scrape_health_snapshots` | `trackHealthHistory`, `computeSignalHistory` | 363 |
| `src/lib/abandoned-rows.ts` | Future active rows the listing stopped naming | `reportAbandonedRows`, `findAbandonedRows`, `retireAbandonedRows`, `pairAbandonedRows` | 275 |
| `src/lib/extraction-report.ts` | Per-run midnight and needs-review counts | `buildExtractionReport` | 101 |
| `src/lib/email.ts` | Digest model, health classification, text and HTML render, Resend send | `sendScrapeDigest`, `ScrapeDigest`, `hasEscalatedHealth`, `ZERO_STREAK_ALERT_DAYS` | 2494 |

### Fetch and text helpers

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `src/lib/fetch.ts` | `fetch` with User-Agent, Accept presets, timeout | `politeFetch`, `SGTODAY_UA` | 68 |
| `src/lib/html-utils.ts` | Tag strip, URL resolve, slug | `stripHtmlTags`, `resolveUrl`, `slugFromUrl` | 31 |
| `src/lib/sitemap-parser.ts` | `<loc>` extraction, NatGallery URL filter | `parseSitemapXml`, `filterNatGalleryEventUrls` | 38 |

### Dedup and audit

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `src/dedup.ts` | Cross-source and same-source duplicate marking | `dedup`, `sourcePriority`, `staleOfPair`, `dateKey` | 304 |
| `src/lib/dedup-utils.ts` | Title normalise, Jaccard, canonical URL | `areDuplicates`, `canonicalUrl`, `stripVenueSuffix` | 124 |
| `src/audit.ts` | Local shadow audit: scrape, dedup, validate, SQLite export | `partitionSources` (re-export) | 303 |
| `src/lib/audit-db.ts` | SQLite schema and access for the audit | `initAuditDb`, `importEvents`, `getAllSources` | 187 |
| `src/lib/validator.ts` | Midnight, inverted and expired checks (audit only) | `validateExtraction` | 39 |
| `src/lib/partition.ts` | Greedy bin-packing of sources (no production caller) | `partitionSources` | 28 |

### Sources

Each file exports `scrape<Name>(): Promise<{ found, created, updated }>`. "Listing failure" says what happens when the listing fetch is refused. "Records" means `recordFetchFailure`, "throws" means `runScraper` marks the run failed, "swallows" means a console line and a zero. "Parsing in file" is logic that `CLAUDE.md` places in `lib/`.

| File | Source key | Listing | Listing failure | Parsing in file | Lines |
| --- | --- | --- | --- | --- | --- |
| `sources/activesg.ts` | activesg | none, deliberate stub | n/a | none | 19 |
| `sources/eventbrite.ts` | eventbrite | REST search, place and keyword, continuation cursor | throws | zone conversion, title date range, ~240-line DeepSeek description block | 776 |
| `sources/sistic.ts` | sistic | REST offset pages, detail API | records | schedule-text tests, on-sale parse, DeepSeek detail-time block, occurrences | 1250 |
| `sources/onepa.ts` | onepa | token then REST pages | records | small helpers only | 259 |
| `sources/luma.ts` | luma | `__NEXT_DATA__` of popular and category pages | throws (popular), records (category) | geo filter, JSON-LD start override | 487 |
| `sources/stb.ts` | visitsg | one HTML page with embedded card JSON | swallows | brace-walking card extractor, entity decode, venue JSON-LD and body price | 757 |
| `sources/gardens-by-the-bay.ts` | gbtb | JSON API pages | swallows | free-by-title list, occurrence variant, per-card DB read | 325 |
| `sources/national-gallery.ts` | natgallery | sitemap, JSON-LD per page | records, throws on sitemap | free detection, placeholder start and end, "When:" prose | 354 |
| `sources/sentosa.ts` | sentosa | APIM POST per month, JSS fallback | swallows | JSS walker, HTML strip, free regex, stale-row sweep | 468 |
| `sources/nparks.ts` | nparks | form POST pages | swallows | card HTML parser with 12-hour time math | 451 |
| `sources/sports-hub.ts` | sportshub | AEM JSON blob, legacy DOM fallback, every detail page | swallows (listing), records (detail) | two listing parsers, four time strategies, on-sale extraction | 1113 |
| `sources/esplanade.ts` | esplanade | sitemap, `__NEXT_DATA__` or JSON-LD per page | records | fetch-budget URL selection, price and free merge | 423 |
| `sources/nlb.ts` | nlb | POST REST, this month and next | swallows | none | 201 |
| `sources/mandai.ts` | mandai | one HTML page | throws, 403 and 429 swallowed | `data-props` decoder, HTML card parser | 411 |
| `sources/meetup.ts` | meetup | GraphQL cursor, 5 pages | throws | price-prose fallback, online-event zone override | 352 |
| `sources/heritage.ts` | heritage-museum, heritage-fest | HTML pages (disabled, 403 from CI) | records | two card parsers | 326 |
| `sources/reddit.ts` | reddit | JSON search (disabled) | swallows | none | 40 |

### Scripts

| File | Responsibility | Lines |
| --- | --- | --- |
| `src/scripts/delete-all-events.ts` | Delete every event and occurrence (reset-db skill) | 58 |
| `src/scripts/audit-dates.ts` | One-off date audit dump (no caller) | 56 |
| `src/scripts/audit-rules.ts` | Re-run the rule chain, DeepSeek on misses, write mismatches (no caller) | 446 |
| `src/scripts/backfill-eventbrite-images.ts` | One-shot image URL backfill (no caller) | 92 |
| `src/scripts/export-events.ts` | Dump active events to JSON (no caller) | 45 |
| `src/scripts/latest-run-audit.ts` | Compare the latest session's rows with API fields (no caller) | 165 |

## Data shapes

- `ScraperEvent` and `EventInsert` (`packages/types/src/event.ts:184`, `:233`). A source builds `ScraperEvent`. Any key starting with `_` is transient and never reaches the DB (`toEventInsert` in `lib/upsert.ts`). `_pendingOccurrences` is the main one.
- `OccurrenceInsert` (`packages/types/src/event.ts:221`). Written by `upsertOccurrences` through the `replace_event_occurrences` RPC, with a non-atomic fallback that the digest counts.
- `events`. Read and written by `upsertEvents`, `dedup`, `cleanup-eventbrite.ts`, `abandoned-rows.ts`, `ended-rows.ts`, `extraction-report.ts`, and sentosa's stale-row sweep. Unique on `(source, source_id)`. `updated_at` is set by the `events_updated_at` trigger, not by scraper code.
- `event_occurrences`. Written per event by `persistPendingOccurrences` (other module) and `upsertOccurrences`.
- `scraper_runs`. One row per source per run: `started_at`, `finished_at`, `status`, `events_found`, `events_created`, `events_updated`, `error_message`, `extraction_report`. Read by `zero-streaks.ts` and `/admin/runs`.
- `scrape_health_snapshots`. One row per run: `created_at` and a `signals` JSON array of `HealthSignal`. Read and written by `health-history.ts`.
- In-process buffers, drained once per run: `FetchFailure[]`, `StructureWarning[]`, the autofix buffer and DeepSeek stats (other module). They feed `ScrapeDigest` (`lib/email.ts`).
- `ExtractionReport` (`lib/extraction-report.ts`). Stored as JSON on the `scraper_runs` row.
- `AuditEvent` (`lib/audit-db.ts`). The SQLite row the local audit exports.

## Invariants and traps

- A zero from a real page body is a defect, a fetch failure must be recorded, a warning carries its duration, and a row can go stale while the source looks healthy. The four rules and their history are in `CLAUDE.md` ("Scraper failures must never be silent") and `docs/data-pipeline.md` §5. Seven sources still swallow a listing failure (see PIPE-01).
- `KNOWN_EMPTY_SOURCES` holds `activesg` only, and a guard test keeps broken sources out. A source that cannot be fetched at all leaves `ALL_SOURCES` and gets `group: "disabled"` in `SCHEDULES`. See `lib/scraper-schedule.ts:110-123`.
- `ALL_SOURCES` and `SCHEDULES` must name the same enabled sources, and `SCHEDULE_GROUPS` must match the worker's `wrangler.toml` and `scraper.yml`. `apps/scraper/tests/scraper-schedule.test.ts` and `apps/scraper/tests/scraper-trigger/config-parity.test.ts` pin both.
- `upsertEvents` must strip by `_` prefix, not by name. An unknown column fails the whole batch. Every row must carry the same keys, or PostgREST writes NULL into a NOT NULL column for the rows that lack one. See the comments in `lib/upsert.ts:37-69` and `:163-179`.
- `source_id` is a permanent identity. Changing how a source derives it (any `slugFromUrl`, `toSourceId`, `slugify`) creates new rows and orphans the old ones. See `docs/data-pipeline.md` §5.
- Every Supabase read that can exceed 1000 rows must page by rows received and stop on the exact count. See `docs/web-architecture.md` (admin pagination) and the `fetchAllPages` comment in `packages/supabase-client/src/events.ts:125-139`.
- dedup must run after every source and must run when the scrape throws. Do not move it into `runScrapers`. See the header of `lib/orchestrator.ts` and `docs/scraper-workflow.md` §2.9.
- Cadence stays once a day because of meetup's ToS posture. See `docs/scraper-workflow.md` §1.4.
- Timestamps go through `lib/sgt-time.ts`. Several sources still build `+08:00` strings by hand, and some sentinels depend on that exact shape (`sources/sports-hub.ts:492-533`). Read `docs/data-pipeline.md` §2 before changing a date path.
- Changing scraper rules, regexes, allow-lists or handlers needs the four-step audit in `CLAUDE.md` ("ADD-only by default").
- Never run a scraper with `DEEPSEEK_API_KEY` set without asking first. eventbrite and sistic call DeepSeek from inside the source.

## Overlap and duplication

- The same fetch-and-record helper is written in seven source files, and seven sources skip it. PIPE-01.
- The recurring-occurrence block is pasted into six sources. PIPE-02.
- Each source re-implements the tail (upsert, occurrences, abandoned rows), and only sportshub reports abandoned rows. PIPE-03.
- Ten chunked `Promise.allSettled` loops sit beside `mapWithConcurrency`. PIPE-04.
- Five count-driven paged reads in the scraper, while `packages/supabase-client` already exports `fetchAllPages`. audit.ts still uses the broken stride. PIPE-05.
- visitsg and mandai carry the same price-pattern fallback. PIPE-06.
- luma and meetup carry the same detail-page JSON-LD override, stb a third variant. PIPE-07.
- Fourteen sources re-send headers `politeFetch` already sets. PIPE-08.
- eventbrite and sistic each own a DeepSeek cache-call-apply flow that `lib/inline-autofix.ts` also implements. PIPE-09.
- About fifteen HTML strip and entity decode variants. PIPE-10.
- Hand-built SGT strings and zone math beside `lib/sgt-time.ts`. PIPE-11.
- Six copies of 12-hour clock conversion in sources. PIPE-12.
- Five unreferenced scripts and an uncalled `partitionSources`. PIPE-13.
- sports-hub, sistic, eventbrite and `email.ts` hold most of the parsing and rendering. PIPE-14.
- Five ways to retire a row the listing stopped showing. PIPE-15.
- `audit.ts` runs a validation pass production removed. PIPE-16.
- Smaller items: dedup's inline `stripVenueSuffix` and its silent failures (PIPE-17), meetup's dead strip loop (PIPE-18), three copies of one free regex (PIPE-19).
