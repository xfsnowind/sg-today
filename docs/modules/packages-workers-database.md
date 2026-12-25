# Shared packages, Cloudflare workers, and the database

This slice holds the code that the web app and the scraper share, the three Cloudflare Workers that run outside both apps, and the Supabase schema they all read and write.
`packages/types` defines the event row shapes, the category list and the SGT day helpers.
`packages/supabase-client` is the public read path (`getEvents()`, `getConcerts()`), `packages/rule-safety` gates DeepSeek-learned rule bodies, `packages/analytics` wraps GA4, and `packages/integrations` sends mail through Resend.
The workers proxy and resize event images (`image-proxy`), publish scheduled Instagram reels (`ig-publisher`, paused since 2026-11-28), and start the daily scrape (`scraper-trigger`).
`supabase/migrations/` is the record of the schema. `packages/types/src/database.ts` is what tsc knows of it: the clients of both apps are `SupabaseClient<Database>`, so a read of a column that does not exist fails the type check. Four scripts of the scraper make an untyped client of their own: `scripts/audit-dump-rules.ts`, `audit-seed-rules.ts` and `dump-audit-sidecars.ts`, and `src/scripts/delete-all-events.ts`.

## Entry points

| What | How it starts | Path |
| --- | --- | --- |
| `@sg-today/types`, `@sg-today/supabase-client`, `@sg-today/analytics`, `@sg-today/rule-safety`, `@sg-today/integrations` | Imported as TypeScript source (`main: ./src/index.ts`, no build step). `apps/web/next.config.ts` lists them in `transpilePackages` | `packages/*/src/index.ts` |
| `sgtoday-image-proxy` | HTTP `fetch` on every image request from the web app's loader | `workers/image-proxy/src/index.ts` |
| `sgtoday-ig-publisher` | HTTP routes `/schedule`, `/status`, `/cancel`, `/run-due`, `/refresh-token`, `/sweep-stuck` (Bearer `SCHEDULE_TOKEN`), crons `0 * * * *` and `0 2 * * 1`, Durable Object alarms | `workers/ig-publisher/src/index.ts`, `workers/ig-publisher/wrangler.toml` |
| `pnpm ig:queue` | Root script, runs `scripts/ig-queue.ts` against `/status` | `workers/ig-publisher/scripts/ig-queue.ts` |
| `sgtoday-scraper-trigger` | Crons `0 19 * * *` (03:00 SGT dispatch) and `0 21 * * *` (05:00 SGT watchdog), `/health` | `workers/scraper-trigger/src/index.ts`, `workers/scraper-trigger/wrangler.toml` |
| Worker deploys | `pnpm --filter <worker> deploy:cf` by hand. No worker auto-deploys | `workers/*/package.json` |
| Cloudflare Pages deploy | `wrangler pages deploy` in `.github/workflows/deploy.yml` reads the root config | `wrangler.toml` |
| Schema changes | `supabase db push` or the owner's SQL editor | `supabase/migrations/*.sql` |
| One-off data repairs | Run by hand, never by `db push` | `supabase/maintenance/*.sql` |

Each worker has its own `tests/` and `vitest.config.ts`. Four tests that hold scraper code against a worker stay in the scraper: `apps/scraper/tests/ig-publisher/repost-slots.test.ts`, `apps/scraper/tests/scraper-trigger/config-parity.test.ts`, `apps/scraper/tests/lib/image-proxy-hosts.test.ts` and `apps/scraper/tests/lib/resend-senders.test.ts`.

## How it works

```mermaid
flowchart LR
  CF[scraper-trigger cron] -->|workflow_dispatch| GH[GitHub Actions scraper.yml]
  GH --> SCR[apps/scraper] -->|service role| DB[(Supabase)]
  WEB[apps/web] -->|anon, getEvents, getConcerts| DB
  WEB -->|img src| IMG[image-proxy] -->|anon, known image?| DB
  SKILL[ig-schedule skill] -->|POST /schedule| IG[ig-publisher DO] -->|Graph API| META[Instagram]
  CF & IG -->|alerts| RESEND[Resend]
```

Read path for the public site.
1. A page calls `getEvents(client, filters)` in `packages/supabase-client/src/events.ts` with a client from `apps/web/lib/supabase.ts` or `apps/web/lib/supabase-server.ts`.
2. `planEventRead(filters, now)` in `read-plan.ts` decides everything that depends on the filters, without a client: the window (`getDateRange()` or `getCustomRange()`), what each of the two queries reads, and whether a row that is over is kept. `tests/read-plan.test.ts` has a row for each combination.
3. Query 1 (`readOneOffs()`) reads non-recurring `events` with `venue:venues(*)`, one page (`readPage()`) or the whole window (`readToEnd()`). Query 2 (`readSessions()`) reads `event_occurrences` joined to `events`, and `occurrenceRow()` makes each an `Event` with `+08:00` timestamps.
4. `rowsToShow(plan, oneOffs, sessions)` merges the two and drops what the plan says, with `isEventOver()`. Query 1 also takes the rows that end at today's midnight, because that is how a last day without a time is stored (#182).
5. Concerts have their own read, `getConcerts(client, query)` in `concerts.ts`, without a date window. It is one query on `events`, with each recurring concert's upcoming occurrences embedded, and `atNextPerformance()` dates the row at the next one (#417). A run stored as one row without clock times counts every day as a performance (#461).

Image path.
1. `handleRequest()` in `workers/image-proxy/src/index.ts` checks `ALLOWED_HOSTS`, clamps `w`/`q`, and picks a backend (`RESIZER` var or the `r` param).
2. `plan()` builds the edge-cache key. A hit returns at once.
3. For `cf-image`, `knownImageChecker()` (`src/known-images.ts`) asks PostgREST whether the URL is some event's `image_url`. A "no" falls back to Photon.
4. `photonResizer` or `cfImageResizer` returns a `ResizeResult`, and `imageResponse()` stores it for 30 days.

Scrape trigger.
1. `scheduled()` maps the cron to a `TickKind` with `tickKind()` (`src/plan.ts`).
2. `runTick()` (`src/tick.ts`) lists runs since `slotStart()` through `listRunsSince()` (`src/github.ts`).
3. `planTick()` decides whether to dispatch and which alert to send. `dispatchScrape()` posts the `workflow_dispatch`.
4. `render*Alert()` and `sendAlert()` (`src/alert.ts`) email through Resend. A failed tick throws so the dashboard shows an error.

Instagram publish.
1. `POST /schedule` validates each post with `validatePost()` and `matchesSlot()` (`src/schedule.ts`) against `THEME_SLOTS` (`src/slots.ts`).
2. The `IgScheduler` Durable Object stores posts and arms an alarm at `nextAlarmAt()`.
3. `alarm()` first marks `failed`, with an alert, any post still in `publishing`: only one alarm runs at a time, so that post was left by a run that died mid-publish, and it is not retried because it may already be live. Otherwise it picks `nextDue()`, stamps `publishingSince`, and runs `createReelContainer()`, `getContainerStatus()` and `publishContainer()` (`src/graph.ts`) with `captionForInstagram()`.
4. The hourly cron calls `/sweep-stuck`, which alerts on `stuckPosts()` and fires the alarm at once: a `pending` post more than 30 minutes past its slot, or a `publishing` post more than 30 minutes past `publishingSince`. The manual `/run-due` fires the alarm, without an email, for any overdue `pending` post or long-running `publishing` one. The Monday cron calls `/refresh-token`, which uses `pickToken()` and `needsRefresh()` (`src/token-store.ts`).

## File map

Line counts: `git ls-files packages workers supabase wrangler.toml | grep -v -E '(\.test\.|/tests?/)' | xargs wc -l`. 102 files.

### packages

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `packages/types/src/event.ts` | Row and insert shapes | `Event`, `EventInsert`, `ScraperEvent`, `OccurrenceInsert`, `OnSaleTier`, `SchedulePattern`, `Venue`, `DateFormatRule`, `DeepSeekResponse`, `DateFilter` | 291 |
| `packages/types/src/price.ts` | For every place that prints a price: whether an event has a free ticket beside a paid one, and how its currency is written | `paidBesideFree`, `currencyCode`, `currencyPrefix` | 43 |
| `packages/types/src/scraper-run.ts` | The `scraper_runs` row and its quality report | `ScraperRun`, `ExtractionReport`, `FailedEvent` | 44 |
| `packages/types/src/categories.ts` | Tables the pages draw from: categories, sections of a day, card colours | `CATEGORIES`, `CATEGORY_IDS`, `CategoryId`, `TIME_SECTIONS`, `CATEGORY_GRADIENTS` | 43 |
| `packages/types/src/time.ts` | SGT day and clock math for the web app, the packages and the workers (fixed +8h), and the one parser for a `from`/`to` day range | `IsoDay`, `isValidIsoDay`, `DayRange`, `parseDayRange`, `sgtDayOf`, `sgtParts`, `startOfSgtDay`, `formatSgtDayShort`, `formatSgtShort`, `formatSgtIso`, `isSGTMidnight`, `isShowAhead`, `EventTimes`, `isDateOnlyEnd`, `eventEndMs`, `eventLastDay`, `isEventOver`, `DEFAULT_EVENT_DURATION_MS` | 259 |
| `packages/types/src/llm-config.ts` | LLM endpoint and model names | `LLM_API_URL`, `LLM_MODEL`, `GLM_API_URL`, `GLM_MODEL` | 35 |
| `packages/types/src/database.ts` | The columns of each table, printed by `supabase/database-types.sql`. Not edited by hand | `Database` | 227 |
| `packages/types/src/index.ts` | Barrel | re-exports | 7 |
| `packages/supabase-client/src/events.ts` | The two queries of a date view, built from its plan | `getEvents` | 137 |
| `packages/supabase-client/src/read-plan.ts` | What a date view, or one part of it, reads and what it drops. Pure | `EventFilters`, `ViewPart`, `ReadPlan`, `planEventRead`, `rowsToShow` | 178 |
| `packages/supabase-client/src/concerts.ts` | The upcoming concerts, each run as one row at its next performance | `getConcerts`, `ConcertQuery` | 207 |
| `packages/supabase-client/src/query.ts` | What both reads share: the clock, the search filter, one page or the walk to the end | `EventPage`, `RowPage`, `readClock`, `searchFilter`, `readPage`, `readToEnd` | 121 |
| `packages/supabase-client/src/date-window.ts` | The SGT window of a preset or a `from`/`to` range | `getDateRange`, `getCustomRange`, `DAY_MS` | 78 |
| `packages/supabase-client/src/occurrence-row.ts` | One occurrence of a recurring event as an `Event` row | `occurrenceRow`, `extractSGTTime`, `startMs`, `OccurrenceTimes` | 65 |
| `packages/supabase-client/src/paging.ts` | The page walk that stops on the exact count, and the split of a long id list | `fetchAllPages`, `inChunks`, `MAX_ROWS_PER_READ` | 59 |
| `packages/supabase-client/src/read-error.ts` | Text for a failed read, the HTTP status when the message is empty | `readErrorMessage` | 8 |
| `packages/supabase-client/src/index.ts` | Barrel | re-exports | 6 |
| `packages/rule-safety/src/index.ts` | Static gates for learned rule bodies and regexes | `isRuleBodySafe`, `isRegexPatternSafe`, `MAX_RULE_BODY_LENGTH`, `MAX_REGEX_PATTERN_LENGTH` | 152 |
| `packages/analytics/src/tracker.ts` | Provider registry, PII scrubbing of params | `setProvider`, `trackEvent`, `trackPageView`, `setUserProperties`, `AnalyticsProvider` | 117 |
| `packages/analytics/src/ga4.ts` | `window.gtag` provider | `createGA4Provider` | 49 |
| `packages/analytics/src/index.ts` | Barrel | re-exports | 3 |
| `packages/integrations/src/resend.ts` | One mail through the Resend API, for the digest, the web mail routes and the worker alerts. The caller sets the time limit and reads the answer | `sendResendEmail`, `ResendEmail` | 38 |
| `packages/integrations/src/index.ts` | Barrel | re-exports | 1 |
| `packages/*/package.json`, `packages/*/tsconfig.json`, `packages/supabase-client/vitest.config.ts` | Package manifests and compiler config (5 + 5 + 1 files) | none | 10-19 each |

### workers/image-proxy

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `src/index.ts` | Request validation, host allow-list, backend choice, edge cache | `handleRequest`, `pickResizer`, `Env`, `ProxyDeps`, default `fetch` | 269 |
| `src/known-images.ts` | cf-image quota gate via PostgREST, negative cache | `knownImageChecker`, `IsKnownImage`, `NEGATIVE_TTL_S` | 91 |
| `src/http.ts` | Fetch headers, TTLs, response builders | `FETCH_HEADERS`, `tryFetch`, `isImage`, `imageResponse`, `errorResponse`, TTL constants | 62 |
| `src/resizers/photon.ts` | In-isolate WASM resize | `photonResizer` | 100 |
| `src/resizers/cf-image.ts` | Cloudflare Images resize with width snapping | `cfImageResizer`, `CF_IMAGE_WIDTHS`, `CF_IMAGE_QUALITY` | 96 |
| `src/resizers/types.ts` | Resizer contract | `Resizer`, `ResizeJob`, `ResizeResult`, `OutputFormat` | 30 |
| `wrangler.toml`, `package.json`, `tsconfig.json`, `vitest.config.ts` | Deploy config (`RESIZER` var, secrets list), manifest | none | 47, 22, 16, 9 |

### workers/ig-publisher

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `src/index.ts` | Worker routes, auth, `IgScheduler` Durable Object, alarm loop, cron dispatch | `IgScheduler`, `Env`, default `{scheduled, fetch}` | 446 |
| `src/schedule.ts` | Pure queue logic | `ScheduledPost`, `nextDue`, `nextAlarmAt`, `isStale`, `validatePost`, `matchesSlot`, `MAX_ATTEMPTS`, `STALE_AFTER_MS` | 136 |
| `src/slots.ts` | Weekly SGT slot table, epoch computation | `THEME_SLOTS`, `REPEAT_SLOTS`, `slotFor`, `slotsFor`, `publishAtFor` | 87 |
| `src/graph.ts` | Instagram Graph container flow and token refresh | `createReelContainer`, `getContainerStatus`, `publishContainer`, `resolveIgUserId`, `refreshAccessToken`, `GraphError` | 193 |
| `src/token-store.ts` | Which token to use, when to refresh | `pickToken`, `needsRefresh`, `daysUntilExpiry`, `StoredToken` | 71 |
| `src/alert.ts` | Failure and stuck alerts, the stuck test, Resend send | `renderFailureAlert`, `renderStuckAlert`, `stuckPosts`, `publishingTooLong`, `STUCK_GRACE_MS`, `sendAlert`, `AlertPost` | 195 |
| `src/queue-view.ts` | Text rendering of `/status` | `renderQueue`, `StatusPayload`, `QueuePost` | 213 |
| `src/caption.ts` | Strip markdown emphasis and links | `captionForInstagram` | 35 |
| `scripts/ig-queue.ts` | CLI shell for `pnpm ig:queue` | none | 83 |
| `README.md`, `wrangler.toml`, `package.json`, `tsconfig.json`, `vitest.config.ts` | Operator notes, DO binding, crons, `PUBLISH_ENABLED`, `IG_USER_ID` | none | 140, 46, 23, 16, 8 |

### workers/scraper-trigger

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `src/index.ts` | Runtime wiring, throws on a failed tick | `Env`, default `{scheduled, fetch}` | 58 |
| `src/plan.ts` | Pure dispatch and alert decision | `TRIGGER_CRON`, `WATCHDOG_CRON`, `tickKind`, `slotStart`, `planTick`, `WorkflowRun` | 133 |
| `src/tick.ts` | One tick with injected deps | `runTick`, `TickDeps` | 126 |
| `src/github.ts` | List runs, dispatch `scraper.yml` | `listRunsSince`, `dispatchScrape`, `GitHubOptions` | 94 |
| `src/alert.ts` | Missed, queued, backup-only, unverified alerts, Resend send | `renderMissedAlert`, `renderQueuedAlert`, `renderBackupOnlyAlert`, `renderUnverifiedAlert`, `sendAlert` | 206 |
| `wrangler.toml`, `package.json`, `tsconfig.json`, `vitest.config.ts` | Crons, `GITHUB_REPO`, secrets list | none | 36, 21, 16, 8 |

### supabase and root

| File | Responsibility | Lines |
| --- | --- | --- |
| `supabase/migrations/*.sql` (23 files) | Schema history. One row each in the migration ledger below | 8-93 each |
| `supabase/database-types.sql` | Prints `packages/types/src/database.ts` from a local database. Run after a new migration; its header says how | 72 |
| `supabase/maintenance/README.md` | Rules for hand-run repairs and the "Applied" ledger | 59 |
| `supabase/maintenance/20260810-backfill-date-cache-created-at.sql` | Revive date-cache rows with frozen `created_at` (pending) | 70 |
| `supabase/maintenance/20260810-deactivate-redundant-date-rules.sql` | Deactivate clone `date_format_rules` (pending) | 304 |
| `supabase/maintenance/20260824-demote-orphan-recurring-events.sql` | Demote recurring events with no occurrences | 73 |
| `supabase/maintenance/20261223-visitsg-home-page-source-ids.sql` | Make the stored visitsg rows fit the new scraper at the merge into `main`: two new `source_id`s (#263) and their days (#860). Pending | 132 |
| `supabase/maintenance/20261224-karaoke-category-answer.sql` | Correct one guessed category answer and delete a stray one (#790, pending) | 85 |
| `supabase/maintenance/20261224-organiser-category-rules.sql` | Switch off 118 category rules that are only the name of an organiser, after listing the ones learned since (#796, pending) | 121 |
| `supabase/maintenance/20261225-sistic-overseas-shows.sql` | List the SISTIC rows stored since, then cancel the 17 shows outside Singapore (#872, pending) | 119 |
| `supabase/maintenance/20261225-events-that-are-not-here.sql` | List the meetups and luma pages stored since, then cancel the 5 stored rows that the fixed code leaves out: a show in Shanghai, a meetup in Manila, three luma pages that only collect names (#891, #893, #895, pending) | 102 |
| `supabase/config.toml` | Local stack config (Postgres 17, seeds `./seed.sql`, which does not exist) | 406 |
| `supabase/.gitignore` | CLI temp files | 8 |
| `wrangler.toml` (root) | Cloudflare Pages project `sg-today`, output dir `apps/web/.vercel/output/static` | 4 |

## Data shapes

### Final schema after all migrations

One line per table. "public read" means `for select using (true)`, "service write" means `for all using (auth.role() = 'service_role')`.

| Table | Key columns and constraints | RLS |
| --- | --- | --- |
| `events` | `id` uuid PK, `UNIQUE(source, source_id)`, `start_time` not null, `venue_id` FK `venues`, `category text[]`, `status text` default `active` with no CHECK, `raw_date_text`, `raw_price_text`, `review_status`, `deepseek_response jsonb`, `is_recurring`, `recurrence_pattern`, `schedule_pattern jsonb`, `price_asked_at`, `on_sale_at`, `is_sold_out_known`, `on_sale_tiers jsonb`, `updated_at` trigger | public read, service write |
| `venues` | `id` uuid PK, `name`, `area`, `location geography(Point,4326)`, `updated_at` trigger | public read, service write |
| `event_occurrences` | `id` PK, `event_id` FK `ON DELETE CASCADE`, `date date`, `start_time time`, `end_time time`, `UNIQUE(event_id, date, start_time)` | public read, service write |
| `categories` | `id text` PK, `label`, `icon`, `sort_order`. Seeded with 7 ids including `free`, without `tech` or `others`. No code reads it | public read only |
| `scraper_runs` | `id` PK, `source`, `started_at`, `finished_at`, three counts, `status` default `running`, `error_message`, `extraction_report jsonb` | service write, authenticated read |
| `date_format_rules` | `id` PK, `UNIQUE(source, pattern_name)`, `UNIQUE(source, regex_pattern)`, `extract_logic`, `priority`, `is_active`, `auto_generated` | public read, service write |
| `price_patterns` | `id` PK, `UNIQUE(source, pattern_name)`, `extract_logic`, `match_count`, `last_matched_at` | public read, service write |
| `category_keywords` | `id` PK, `category` CHECK in 8 ids, `match_scope` CHECK `title`/`description`/`both`, `source` nullable, `UNIQUE(keyword, category, source, match_scope)` | public read, service write |
| `deepseek_date_cache` | PK `(source, raw_text_hash)`, `start_time`, `end_time`, `confidence`, `occurrence_dates date[]`, `created_at`, `last_hit_at`, `hit_count` | public read, service write |
| `deepseek_category_cache` | PK `(source, source_id)`, `categories text[]`, `title_key`, `created_at`, `last_hit_at`, `hit_count` | public read, service write |
| `deepseek_onsale_cache` | PK `(source, raw_text_hash)`, `on_sale_at`, `on_sale_tiers jsonb`, `confidence`, `created_at`, `last_hit_at`, `hit_count` | public read, service write |
| `scrape_health_snapshots` | `id` PK, `created_at`, `signals jsonb` | RLS on, no policy (service role only) |

Functions: `update_updated_at()` (trigger on `events`, `venues`) and `replace_event_occurrences(uuid, jsonb)`, executable by `service_role` only.

### Migration ledger

| Migration | Effect | Status |
| --- | --- | --- |
| `20260403000000_initial_schema` | PostGIS, `venues`, `events`, `categories`, `scraper_runs`, triggers, RLS | live |
| `20260407000000_add_date_format_rules` | `date_format_rules`, review columns on `events` | live |
| `20260409000000_dedup_date_format_rules` | Delete duplicates, `UNIQUE(source, pattern_name)` | data step is one-off, constraint live |
| `20260412100000_add_extraction_report` | `scraper_runs.extraction_report`, authenticated read | live |
| `20260412200000_enable_rls_missing_tables` | RLS and policies on `date_format_rules` | read policy re-created by `20260502120000` |
| `20260418000000_add_event_occurrences` | `event_occurrences`, `UNIQUE(event_id, date)` | unique superseded by `20260501000000` |
| `20260501000000_widen_event_occurrences_unique` | `UNIQUE(event_id, date, start_time)` | live |
| `20260502120000_restore_date_format_rules_read_policy` | Re-create the read policy prod had lost | no-op on a fresh DB |
| `20260503000000_add_category_keywords` | `category_keywords` with a 7-id CHECK | CHECK superseded by `20260817000000` |
| `20260503010000_add_price_patterns` | `price_patterns`, `events.raw_price_text` | live |
| `20260505000000_add_deepseek_date_cache` | `deepseek_date_cache` | live |
| `20260505010000_add_deepseek_category_cache` | `deepseek_category_cache` | live |
| `20260621000000_add_schedule_pattern` | `events.schedule_pattern` | live |
| `20260707000000_add_replace_occurrences_rpc` | `replace_event_occurrences()` | live |
| `20260810000000_dedup_rules_by_regex` | Delete duplicates, `UNIQUE(source, regex_pattern)` | data step is one-off, constraint live |
| `20260811000000_add_price_asked_at` | `events.price_asked_at` | live |
| `20260817000000_add_tech_category` | 8-id CHECK on `category_keywords` | live |
| `20260824000000_add_category_cache_title_key` | `title_key` and index | live |
| `20260903000000_add_on_sale_at` | `on_sale_at`, `is_sold_out_known`, backfill for eventbrite and luma | live |
| `20260905000000_add_deepseek_onsale_cache` | `deepseek_onsale_cache` | live |
| `20260906000000_clear_stale_truncation_cache` | Delete truncation negatives | data-only, no-op on a fresh DB |
| `20260906010000_add_on_sale_tiers` | `events.on_sale_tiers` | live |
| `20261208000000_add_scrape_health_snapshots` | `scrape_health_snapshots` | live |

### TypeScript shapes

- `Database` has one row type per table. A column with a CHECK list is a union of its values, and a `jsonb` column is `unknown`: the reader says what is in it. In a write, tsc checks the type of a known column but not a misspelled one (postgrest-js 2.101).
- `Event` mirrors every `events` column except `price_asked_at`, plus query-layer fields `_occurrence_date`, `_occurrences`, `_parent_start_time`, `_parent_end_time`.
- `EventInsert` is the upsert payload. `ScraperEvent` is what a source builds: `category` is optional, because `upsertEvents` computes it, and it adds `_pendingOccurrences`, `_pendingOnSaleText` and `_categoryHint` (the source's own label, which `upsertEvents` prepends to the title when it categorizes), stripped before upsert.
- `EventFilters.part` reads one part of a window, for the markdown pages (#753) and `feed.xml` (#760), which list 50 events.
- `EventFilters.source` is a list, and becomes `.in()` on both of `getEvents()`'s queries. `ConcertQuery.source` is one source.
- `Event.status` is typed `"active" | "cancelled" | "postponed"`. The scraper also writes `duplicate` and `inactive` (PWD-13).
- Worker shapes stay local: `WorkflowRun` (GitHub run), `ScheduledPost` (DO storage key `posts`, with `publishingSince` on posts that reached `publishing`), `StoredToken` (key `token`), `ResizeJob`.

## Invariants and traps

- Packages ship TypeScript source. `packages/types` must stay free of runtime dependencies, because the edge runtime and the browser import it. Luxon lives only in the scraper (`apps/scraper/src/lib/dates/sgt-time.ts`).
- `getEvents()` returns `dbMatchCount`, which is not a display count. The reasoning is in the comment above it in `events.ts` and in `docs/web-architecture.md` section 2.
- PostgREST clamps every response at 1000 rows. Page by rows received and stop on the exact count. See `docs/web-architecture.md` section 1.
- Cache upserts must write `created_at`, and confirming answers must be cached. See `docs/data-pipeline.md` section 3.
- Adding a category needs the `category_keywords` CHECK migration. See `docs/data-pipeline.md` section 3.
- `UNIQUE(event_id, date, start_time)` and `UNIQUE(keyword, category, source, match_scope)` treat NULLs as distinct, so two timeless occurrences of one day, or two global keywords, can coexist (inferred from Postgres defaults, not observed in data). `replace_event_occurrences()` deletes before insert, which hides this for occurrences.
- Never edit an applied migration. Prod drifted from the files once (`20260502120000`), so a squash would need a schema diff against prod first.
- Workers have no tz database. They read SGT through `packages/types/src/time.ts`, which adds a fixed +8h. `ig-publisher` and `scraper-trigger` therefore list `@sg-today/types` as a dependency, and `@sg-today/integrations` for their alerts, so `pnpm deploy:cf` needs a `pnpm install` first.
- `scraper-trigger` crons must equal `SCHEDULE_GROUPS.daily.cronUtc` and `scripts/scraper-run-guard.mjs`. `apps/scraper/tests/scraper-trigger/config-parity.test.ts` pins all three. See `docs/deployment-and-ops.md` section 1.
- `image-proxy` `ALLOWED_HOSTS` is pinned against scraper image hosts by `apps/scraper/tests/lib/image-proxy-hosts.test.ts`. `CF_IMAGE_WIDTHS` is pinned against `apps/web/lib/image-variants.ts` by `workers/image-proxy/tests/cf-image.test.ts`.
- `wrangler deploy` resets `[vars]`. `ig-publisher` ships `PUBLISH_ENABLED = "0"` since 2026-12-25 (Instagram is paused): a plain deploy posts nothing until the value is `"1"`.
- Every worker reads secrets with `wrangler secret put`. `image-proxy` uses the anon key only.

## Overlap and duplication

- Paged reads with other stop rules (`dedup.ts`, `audit.ts`, `zero-streaks.ts`, `audit-sweeps.ts`, the review page) do not use `fetchAllPages`: moving them would change what they return (PWD-01).
- The two admin DeepSeek routes share `askDateAnswer()` in `apps/web/lib/admin/admin-deepseek.ts`, with its own prompt next to the scraper's.
- `CATEGORY_GRADIENTS` exists three times, twice in the frozen social templates (PWD-06).
- The table `categories` has no reader. The owner keeps it (PWD-07, #705).
- The sitemap re-implements the `getEvents()` date windows with different week semantics (PWD-08).
- Three detectors for the `extract_logic` function shape (PWD-09).
- `apps/web/lib/admin/scraper-schedule.ts` reaches into the scraper app by relative path (PWD-11).
