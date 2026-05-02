# Scraper Workflow

> **Audience:** anyone touching the scraper layer — adding sources, debugging
> wrong-date events, evaluating price extraction, designing new self-healing
> loops. Everything here is implementation truth, not aspiration; cite the
> file path next to the claim and we'll keep this doc in sync.

## At a glance

- **Scope.** 14 active sources covering events in Singapore. ~1,200 active
  events at any point in time across 8 categories.
- **Where it runs.** GitHub Actions cron every 6 hours
  (`.github/workflows/scraper.yml`). After each successful scrape, a
  Cloudflare Pages deploy hook is POSTed to refresh SSG snapshots within
  ~5 min.
- **Local invocation.** `pnpm --filter @sg-today/scraper start:local` for a
  full run; `pnpm --filter @sg-today/scraper tsx src/sources/<source>.ts`
  for a single scraper iteration.
- **Output.** rows in Supabase tables `events` (one row per logical event)
  and `event_occurrences` (one row per session for `is_recurring=true`
  events).
- **Config.** `.env` at repo root for prod runs;
  `.env.audit` (and `apps/scraper/scripts/audit-local.sh`) for the
  isolated local audit.

## End-to-end pipeline

A single cron tick performs four phases (`apps/scraper/src/index.ts`):

```
            ┌────────────────────────────────────────────────────┐
            │   Cron tick (6 hourly fast / daily slow)           │
            └────────────────────────────────────────────────────┘
                              │
       ┌──────────────────────┴───────────────────────┐
       ▼                                              ▼
┌─────────────────┐                          ┌─────────────────┐
│ runFastScrapers │ runs eventbrite, sistic, │ runSlowScrapers │ runs gbtb, natgallery,
│ (twice/day)     │ onepa                    │ (daily)         │ visitsg, sentosa, nparks,
└─────────────────┘                          │                 │ sportshub, esplanade, nlb,
                                             │                 │ mandai, activesg, meetup
                                             └─────────────────┘
                              │
                              ▼
                   ┌──────────────────────────┐
                   │   per-source scraper     │ — fetch + parse + emit
                   │   (apps/scraper/         │   `EventInsert[]` (Phase A)
                   │    src/sources/*.ts)     │
                   └──────────────────────────┘
                              │
                              ▼
                   ┌──────────────────────────┐
                   │   detail-page enrichment │ — per-source loop refines
                   │   (still in src/sources/ │   price / time / occurrences
                   │    *.ts)                 │   (Phase B)
                   └──────────────────────────┘
                              │
                              ▼
                   ┌──────────────────────────┐
                   │   upsertEvents           │ — dedup by (source, source_id);
                   │   (lib/upsert.ts)        │   strips _-prefixed transient
                   │                          │   fields; recalculates category
                   │                          │   from title/desc/price (Phase C)
                   └──────────────────────────┘
                              │
                              ▼
                   ┌──────────────────────────┐
                   │   cross-source dedup     │ — same event from STB +
                   │   (dedup.ts)             │   Esplanade collapses to one
                   │                          │   row (Phase D)
                   └──────────────────────────┘
                              │
                              ▼
                   ┌──────────────────────────┐
                   │ runValidationAndAutoFix  │ — see "Self-healing loop"
                   │   (index.ts:97)          │   (Phase E)
                   └──────────────────────────┘
                              │
                              ▼
                   ┌──────────────────────────┐
                   │ runCategoryFix           │ — DeepSeek reclassifies
                   │   (lib/category-fix.ts)  │   "others"-only events
                   └──────────────────────────┘
                              │
                              ▼
                   ┌──────────────────────────┐
                   │ runOccurrenceGeneration  │ — DeepSeek fallback for
                   │   (index.ts:255)         │   recurring events with no
                   │                          │   sessions
                   └──────────────────────────┘
                              │
                              ▼
                   ┌──────────────────────────┐
                   │ sendScrapeDigest         │ — three-section email
                   │   (lib/email.ts)         │   (date / category / price)
                   └──────────────────────────┘
                              │
                              ▼
                   Cloudflare Pages deploy hook → SSG refresh
```

### What each phase mutates

| Phase | Reads | Writes |
|------:|-------|--------|
| A — fetch + parse | source HTTP API / HTML | none yet (in-memory `EventInsert[]`) |
| B — enrichment | source detail pages | mutates the same in-memory inserts |
| C — upsertEvents | DB (existing rows for image preservation) | `events` table (UNIQUE on `(source, source_id)`) + `event_occurrences` for `_pendingOccurrences` |
| D — dedup | `events` | merges duplicate `(title, venue, day)` across sources by suffix-aware string matching |
| E — validate + autofix | `events` rows whose `review_status ∈ {null, extraction_fallback, occurrence_picked, audit_flagged}` | corrects `start_time`/`end_time`; writes new rules to `date_format_rules` (see self-healing loop) |
| category fix | `events` flagged as `["others"]` only | corrects `category[]` |
| occurrence gen | `events` with `is_recurring=true` AND no occurrences | inserts into `event_occurrences` |

### Key data shapes

- **`EventInsert`** (`packages/types/src/event.ts`) — DB write contract; one
  row per event.
- **`ScraperEvent extends EventInsert`** — adds transient fields prefixed
  with `_` (e.g. `_pendingOccurrences`, `_meetupOnline`). `upsertEvents`
  strips these before write.
- **`OccurrenceInsert`** — `{event_id, date, start_time?, end_time?}`. Date
  is exact-day; times are SGT `HH:MM:SS` strings.
- **`DateFormatRule`** — `{source, pattern_name, regex_pattern,
  extract_logic, priority, is_active}`. The `extract_logic` is a JS
  function body executed via `new Function("text", logic)`. Server-side
  only.

## Self-healing rule learning loop

Three issues frame this:

- **#10** — `saveRule` throws on supabase error so failures aren't silently
  lost. **Shipped** in PR #11.
- **#8** — `saveRule(rule, { is_active: false })` bypass for low-confidence
  rules + autofix-loop try/catch + active rule count metric. **Shipped**
  in PR #11.
- **#4** — input gate: events that need DeepSeek reach DeepSeek. **Shipped
  in 3 strategies** (PR #13).

### The loop, end-to-end

```
source page text
    │
    ▼  ① per-source scraper runs (fetch + parse + ad-hoc fallback)
    │     │
    │     ├─ if pipeline succeeds → review_status = null
    │     ├─ if scraper guessed (#4 Strategy 1) → review_status = "extraction_fallback"
    │     └─ if EB enrichment failed (#4 Strategy 2) → review_status = "occurrence_picked"
    │
    ▼  ② audit detects wrong events later (optional, #4 Strategy 3)
    │     pnpm tsx src/scripts/import-audit-flags.ts
    │     → review_status = "audit_flagged"
    │
    ▼  ③ runValidationAndAutoFix (5 AM SGT)
    │     query: review_status IN (null, extraction_fallback, occurrence_picked, audit_flagged)
    │     for each: validateExtraction → if fail, processAutoFix
    │
    ▼  ④ processAutoFix (lib/auto-fix.ts)
    │     callDeepSeek(source, raw_date_text)
    │     ├─ confidence < 70 → keep needs_review (not resolved)
    │     ├─ confidence ≥ 70 + is_reusable + confidence ≥ 80
    │     │    → resolve event AND saveRule({ is_active: true })
    │     ├─ confidence ≥ 70 (one-off OR confidence < 80)
    │     │    → resolve event AND saveRule({ is_active: false })
    │     └─ rule == null (DeepSeek didn't propose one)
    │          → resolve event, no rule write
    │
    ▼  ⑤ saveRule (lib/rule-engine.ts) — throws on DB error, captured by ④
    │     INSERT into date_format_rules
    │
    ▼  ⑥ admin reviews `/admin/rules` page
    │     amber "needs review" badge for is_active=false auto-generated rules
    │     toggle to true to promote
    │
    ▼  ⑦ next scrape (6 hours later)
    │     extractDateTime → Layer 1 (DB rules) → loadRules() reads is_active=true
    │     learned format hits Layer 1 instead of falling back
    │
    └─ Loop closes. Format is now native to the scraper's parser without
       a code change.
```

### Price sticky-learning loop (issue #6, MVP — visitsg + mandai only)

Same C-style pattern as date and category, MVP-scoped to the two sources
with the largest price-missing audit gaps. Other sources still use their
hardcoded extractors and will be migrated incrementally.

```
event with no extractable price (e.g. visitsg description "Tickets from S$25")
    │
    ▼  ① scraper runs hardcoded extractor → still no price
    │     extractPriceProse pulls a snippet around $/SGD/free token
    │     tryPricePatterns(source, snippet) tries learned regex
    │     ├─ hit → use {min, max, currency, isFree}, done
    │     └─ miss → ev.raw_price_text = snippet
    │
    ▼  ② cron 5AM SGT: runPriceFixStep queries
    │     events WHERE price_min IS NULL AND raw_price_text IS NOT NULL
    │           AND is_free = false
    │
    ▼  ③ processPriceAutoFix(source, raw_price_text)
    │     callDeepSeekPrice → {extracted, confidence, is_reusable, rule}
    │     ├─ confidence < 70 → skip
    │     ├─ confidence ≥ 70 + is_reusable + ≥ 80 → savePricePattern active
    │     └─ confidence ≥ 70 + (one-off OR < 80) → savePricePattern inactive
    │
    ▼  ④ events.price_min/max/currency/is_free updated; clearPricePatternCache
    │
    ▼  ⑤ next scrape: same scraper hits the new pattern at step ① — no
    │     DeepSeek call needed for events with that format anymore.
    │
    └─ Loop closes for visitsg/mandai. Other sources to be migrated in
       separate PRs once this MVP shows the loop converges.
```

### Category sticky-learning loop (issue #5 + #7, shipped)

The same C-style pattern repeated for category, replacing the bespoke
issue-#7 "override the upsert" approach. Fewer concepts, no new override
table.

```
event with bad category (e.g. ["others"])
    │
    ▼  ① every 6h: runCategoryFix detects suspicious patterns
    │     (only "others" / sistic+sportshub-only "arts")
    │
    ▼  ② DeepSeek batch reclassify (batches of 20)
    │     → events.category UPDATE (one-event fix)
    │     → buildKeywordRules: strip "@ Venue" / "(May 2026)" suffix,
    │        lowercase → upsert into category_keywords
    │     → clearCategoryKeywordCache()
    │
    ▼  ③ next cron's upsertEvents (any source)
    │     → loadCategoryKeywords() returns the new rule
    │     → categorize() Step 0 hits → returns ["workshops"]
    │     → recompute output equals DeepSeek's correction → no clobber
    │
    └─ Loop closes. Same series at any venue / source (when not scoped)
       gets the corrected category, no DeepSeek re-call needed.
```

### Where each piece lives

| Component | File | Purpose |
|-----------|------|---------|
| 4-layer date pipeline | `lib/date-handler.ts` | DB rules → shared parsers → source handler → null |
| DB rule loader | `lib/rule-engine.ts` | `loadRules` (cached) + `tryRules` + `saveRule` |
| Per-source date handlers | `lib/handlers/{source}.ts` | Source-specific parsers (e.g. `gbtb.ts`, `nparks.ts`, `sistic.ts`) |
| DeepSeek client | `lib/deepseek.ts` | One call per failed event; `SKIP_DEEPSEEK=1` short-circuits |
| Autofix loop | `lib/auto-fix.ts` | Tiered confidence (RESOLVE=70 / ACTIVATE=80) + `is_active` bypass |
| Validator | `lib/validator.ts` | Structural-only (midnight UTC / inverted / expired) |
| Email digest | `lib/email.ts` | Three-section daily report; surfaces active-rule baseline |
| Active rule count | `lib/active-rules.ts` | Observability metric for the loop |
| Audit-flagged loader | `src/scripts/import-audit-flags.ts` | Issue #4 Strategy 3 |
| Category keyword cache | `lib/category-keyword-cache.ts` | `loadCategoryKeywords` (cached) + `clearCategoryKeywordCache` (issue #5) |
| Category fix + writer | `lib/category-fix.ts` | `extractCategoryKeyword` + `buildKeywordRules` + DeepSeek batch + persist (issue #5) |
| Category-aware categorize | `lib/categorize.ts` | Step 0 DB rules → fallback hardcoded (issue #5) |
| Price runner | `lib/price-runner.ts` | `loadPricePatterns` + `tryPricePatterns` + `savePricePattern` (issue #6) |
| Price prose snippet | `lib/price-prose.ts` | `extractPriceProse` — pulls $/SGD/free snippet (issue #6) |
| Price autofix | `lib/price-auto-fix.ts` | `processPriceAutoFix` — DeepSeek + tiered #8 thresholds (issue #6) |
| DeepSeek price prompt | `lib/deepseek.ts:callDeepSeekPrice` | Returns `{extracted, confidence, rule}` (issue #6) |

### Risk-tag values

`review_status` field on `events` table:

| Value | Meaning | Set by | Handled by |
|-------|---------|--------|------------|
| `null` | Default — not yet processed by autofix | scraper happy path | `runValidationAndAutoFix` (every cron) |
| `extraction_fallback` | Scraper took ad-hoc fallback because pipeline returned null | `gbtb` / `nparks` / `sportshub` / `onepa` / `sistic` | Same as null |
| `occurrence_picked` | Eventbrite enrichment was attempted but didn't resolve | `eventbrite.ts` | Same as null |
| `audit_flagged` | `/sg-today-event-audit` identified the row as `wrong_date` / `wrong_time` | `import-audit-flags.ts` | Same as null |
| `auto_resolved` | DeepSeek successfully fixed the event | `auto-fix.ts` / `eventbrite.ts` | Skipped on next cron |
| `needs_review` | DeepSeek couldn't fix; admin attention needed | `auto-fix.ts` | Surface in `/admin/review` |
| `confirmed` | Admin manually validated | admin UI | Skipped on next cron |

## Per-source playbook

The 14 active sources fall into 4 ergonomic groups:

1. **API-first, deterministic** — sources with structured JSON APIs that
   give canonical `start_date` + `start_time` + `timezone`. Date errors
   are the exception, not the rule.
2. **API-first, multi-session** — sources whose API returns a series-start
   instead of the next upcoming session. Needs detail-page enrichment.
3. **HTML + JSON-LD** — sources that ship schema.org `Event` JSON-LD on
   detail pages. Reliable when present.
4. **HTML + scraped prose** — sources where date/time/price are only in
   visible body text. Hardest to keep correct over time.

### Reference table

| Source | Group | Listing endpoint | Detail enrichment | Primary date signal | Price signal | Notable risk-tags |
|--------|-------|------------------|-------------------|---------------------|--------------|-------------------|
| **eventbrite** | API-first multi-session | POST `eventbriteapi.com/v3/destination/search/?expand=ticket_availability` | `GET /v3/events/{id}/?expand=ticket_availability` (capped 250/run) for missing prices; description fetch for multi-day recurring | `start.utc` + `start.local` + `timezone` | `ticket_availability.{minimum,maximum}_ticket_price` | `occurrence_picked` when enrichment fails |
| **sistic** | API-first multi-session | `cms.sistic.com.sg/sistic/docroot/api/events` | `cms.sistic.com.sg/sistic/docroot/api/event-detail?code={alias}` for `event_date_notes` schedule + `tickets[].price` | `event_date_notes` (EXPLICIT/RECURRING/GROUPED) → DeepSeek inline → `event_date` time-only fallback | API `tickets[].price` | `extraction_fallback` when pipeline can't parse |
| **onepa** | API-first multi-session | `onepa.gov.sg/pacesapi/eventsearch/searchjson` | Detail page inline JSON for `"minPrice":N,"maxPrice":N` + sessions array (overrides `start_time`) | `item.startDate` + `item.sessionTime` | Detail-page inline JSON (list API always returns 0) | `extraction_fallback` when list API has no `startDate` (cleared by detail enrichment) |
| **visitsg** (STB) | HTML + JSON-LD with venue redirect | `visitsingapore.com/whats-happening/all-happenings/` | `enrichFromVenueJsonLd` allow-listed for 7 venues (Esplanade, GBTB, NatGallery, Sentosa, Kempinski, Mandai, MalayHeritage); ENRICH_FETCH_LIMIT=50 | STB API `eventStartDate` → venue JSON-LD → labelled "Date:" prose (last resort, body text untrusted) | `cardPillCategory` "Free*" → keyword regex → negative-short-circuit on `S$X` in copy | none(but body text is always a risk) |
| **gbtb** | API-first deterministic | `gardensbythebay.com.sg/.../row_listing_multi.model.tag.../page.p{N}.json` | Detail page for "Admission From $X" / "Activity Fee $X" prose | `info` HTML span (date range) → `parseDateRangeDetailed` | Detail-page prose | `extraction_fallback` when extractDateTime returns null |
| **natgallery** | Sitemap + JSON-LD | `nationalgallery.sg/sitemap.xml` filtered to event/exhibition paths | Per-detail-page Event JSON-LD parsing + ticket-information block for prices | JSON-LD `Event.startDate` (already SGT) | `lib/handlers/natgallery-ticket.ts` lifts numeric prices from "Ticket Information:" | Long-running placeholder ranges (`endDate − startDate ≥ 365d`) treated as `unverifiable` |
| **sentosa** | HTML + structured | `sentosa.com.sg` sitemap | per-detail-page enrichment | per-page schema | per-page schema | none |
| **nparks** | HTML form-encoded | `nparks.gov.sg/visit/events/EventList/` (POST form) | Card-level only — no detail enrichment for date/price | `event-card-particular` block + `parseDateRange` | `event-card-type-cost` pill ($X amount or "Free") | `extraction_fallback` when card has no parseable date or pipeline fails |
| **sportshub** (Kallang) | HTML | `thekallang.com.sg/events?page=N` | Detail page for "Price S$NN - S$MM" panel + Event JSON-LD for show times | Card text → `parseDateString` → JSON-LD if midnight | `extractKallangPrice` (anchored on "Price" label, ignores body $10 fee phrases) | `extraction_fallback` when pipeline fails |
| **esplanade** | Sitemap + JSON-LD | `esplanade.com` sitemap | Per-detail-page enrichment | JSON-LD `Event.startDate` | per-page | none |
| **nlb** | API + JSON-LD | `nlb.gov.sg/main/api/Event/EventFilter` (POST) | None — API gives canonical fields | API `eventStartDate` | `eventCharges` numeric | none |
| **mandai** | HTML + structured | `mandai.com/en/discover-mandai/events.html` | Per-detail-page enrichment for prices via `lib/handlers/mandai-price.ts` | `parseMandaiDateLabels` (single date / range / discrete `&` / Daily); stores `raw_date_text` | Detail-page $ amounts (skipping fee-context phrases) | none |
| **activesg** | HTML | activesg.gov.sg sitemap-style | per-page | per-page | per-page | none |
| **meetup** | GraphQL | `meetup.com/gql2` (POST) — `recommendedEvents` | Per-event description fetch for online events to detect non-SGT timezone | API `dateTime` (gql2 stamps +08:00) — re-fetched JSON-LD overrides for online events when timezone differs > 30min | `feeSettings` + JSON-LD offers + description text | Cloudflare 403/503 → `permanently_unverifiable` |

### File map per source

```
apps/scraper/src/sources/{source}.ts        ← top-level scraper (fetch + orchestrate)
apps/scraper/src/lib/handlers/{source}.ts   ← date/time parser specific to source
apps/scraper/src/lib/handlers/{source}-price.ts  ← price parser if non-trivial
apps/scraper/tests/sources/{source}.test.ts ← scraper tests
apps/scraper/tests/lib/handlers/{source}.test.ts ← parser tests
```

### Quirks & invariants per source

#### eventbrite

- **ToS §3.1 (purge past events).** `purgePastEventbriteEvents()` runs
  after every fast scrape; `pruneCancelledEventbriteEvents()` soft-cancels
  rows whose public URL now 404s.
- **`eb.timezone` may not be SGT.** `toISOTimestamp(date, time, tz)` in
  `eventbrite.ts:106` uses `Intl.DateTimeFormat` to convert non-SGT to UTC
  correctly. Mistakes here surface as wrong_time off by 60-150 min.
- **Multi-day recurring detection.** `daysDiff > 2` AND
  `(RECURRING_PATTERN | MONTH_IN_TITLE)` triggers description fetch +
  parser/DeepSeek fallback. When that fails → `occurrence_picked` flag
  (Issue #4 Strategy 2).
- **Per-event price fetch cap.** 250/run (`MAX_PRICE_FETCHES`) — enough
  for current volume; logged when truncated.

#### sistic

- **CSR shell HTML.** WebFetch returns no useful body. Always go to
  `cms.sistic.com.sg/sistic/docroot/api/event-detail?code={alias}` for
  date/time AND price.
- **Multi-session via `event_date_notes`.** Three formats: EXPLICIT
  (`Sun, 5 Apr, 2pm`), RECURRING (weekday pattern + range), GROUPED
  (multiple date groups). Order:
  1. `parseMultiSessionNotes` (shared parser)
  2. DeepSeek inline (when format matches `isScheduleText` heuristic)
  3. Time-only fallback from `event_date` field
- **`is_recurring` is conservative** — only set when `parseOccurrenceText`
  succeeds, to avoid orphan `is_recurring=true` events with no
  occurrences.
- **`per-event upsertOccurrences` is wrapped in try/catch** (commit
  `cef4934`) so one event's occurrence-write failure doesn't kill the
  batch.

#### onepa

- **List API always returns `price=0`.** Detail-page inline JSON
  (`"minPrice":N,"maxPrice":N`) is the only trustworthy price signal.
- **List API rolls forward `startDate`** to the next upcoming session for
  recurring events. Detail-page `sessions[].dateText` is canonical for
  the actual run window — overrides happen in the detail-page enrichment
  loop.
- **Description-driven occurrence parsing.** Three formats handled:
  - Explicit date list (`9, 16, 23 May; 6 Jun 2026`) → `parseExplicitDateList`
  - Weekday range with exclusions → `parseWeekdayRange` + `expandWeekdayOccurrences`
  - Daily range (`Daily from 1 Jan to 31 Dec 2026`) → `parseDailyRange`
- **DeepSeek fallback** for unparseable multi-day events.

#### visitsg (STB)

- **Body-text dates are unreliable.** STB articles cite the
  *announcement* date (e.g. "released 14 January 2026") which is NOT the
  event date. Trust order:
  1. STB API `eventStartDate`
  2. Venue JSON-LD via `ctaUrl` allow-list (Esplanade, GBTB,
     NatGallery, Sentosa, Kempinski, Mandai, MalayHeritage, STB media
     releases)
  3. Labelled "Date:" prose only as last resort
- **`ENRICH_FETCH_LIMIT = 50`** per run with 10s timeout; failures
  silently skipped.
- **`isVisitSgFree()`** uses 3 signals in priority order:
  1. `cardPillCategory` containing `Free Programmes` / `Free Events`
  2. Keyword regex (`free`, `complimentary`, `no charge`, `foc`)
  3. **Negative short-circuit** when title or description has explicit
     `S$X` / `SGD X` / `$X` → return `false`
- **Upsert price-priority correction.** A non-zero price in DB always
  wins over an optimistic free flag.

#### gbtb

- **Single-edge "Until X" detection.** `parseDateRangeDetailed.kind ===
  "until"` preserves any historical `start_time` from DB; if no DB row
  exists, collapses to the end date so re-scrapes are idempotent.
- **`is_recurring` for "Every Sat & Sun" / "Daily"-style schedules**
  generates occurrences via `shouldGenerateOccurrences` →
  `parseOccurrenceText` → `generateOccurrences`.
- **Detail-page price enrichment** for non-free events (cap 100/run).
  Skipped for free events (saves bandwidth).

#### natgallery

- **Sitemap + JSON-LD pipeline** (no listing API). Filter sitemap.xml
  to `/sg/en/(exhibitions|talks|workshops|festivals|guided-tours)/[slug].html`,
  then per-detail-page Event JSON-LD via `lib/jsonld-extractor.ts`.
- **JSON-LD has no `offers`/price.** `lib/handlers/natgallery-ticket.ts`
  lifts prices from the "Ticket Information:" block (single amount or
  range, single OR free admission/foc/no fee).
- **Placeholder ranges.** Many events have JSON-LD with year-long ranges
  ("ongoing"). Audit skill detects `endDate − startDate ≥ 365d` and
  marks `unverifiable` rather than `wrong_date`.

#### sentosa / esplanade / nlb / activesg

- Standard JSON-LD or API-driven sources. Rarely problematic; few or no
  open audit issues.
- nlb: form-encoded POST API; gives canonical `eventStartDate` +
  `eventCharges`.
- esplanade: Event JSON-LD on each detail page, enriched on demand from
  STB's `ctaUrl` allow-list when STB cards point here.

#### nparks

- **Form-encoded paginated POST.** `X-SF-ANTIFORGERY-REQUEST: 1` header
  required.
- **Card-level only** — no detail-page enrichment. Date + time both come
  from `event-card-particular` block.
- **`parseTime` clamp.** NParks listings occasionally surface malformed
  times like `30:00PM` verbatim. Postgres rejects `T30:00:00`; the
  scraper clamps to `[0, 23]`.
- **`extractNparksCostPrice`** reads the first
  `event-card-type-cost` pill — preserves `$55.05` style amounts before
  `normalizeEventType` strips them.

#### sportshub

- **Card text + JSON-LD detail.** Card gives date + venue;
  `parseDateString` handles "31 Jan 2026 - 2 Feb 2026" / "4 Apr 2026"
  formats.
- **Detail-page enrichment for both price AND time.** When card date has
  midnight UTC (i.e. no time), 4 strategies in order: JSON-LD →
  daily-operating-hours → "held/scheduled at Xpm" → "Show Time: 7.30PM".
- **`extractKallangPrice`** anchored on the literal "Price" label —
  ignores body $10 amounts which are the Stadium's standard
  non-refundable fee, not ticket prices (audit 2026-04-29 confirmed).

#### mandai

- **Three dedicated handlers in `lib/handlers/`**:
  - `mandai-filter.ts` — drops non-event cards (PDFs, venue rentals,
    external brand pages) before insert
  - `mandai.ts:parseMandaiDateLabels` — single date / range / discrete
    `&` / Daily forms in SGT, stores `raw_date_text` for re-processing
  - `mandai-price.ts` — extracts $ amounts and free-admission keywords
    from descriptions while skipping fee-context phrases
- **`is_recurring`** for Mandai's daily/weekly attractions; occurrence
  generation produces ~30-day forward windows.

#### meetup

- **gql2 GraphQL endpoint, NOT HTML.** `recommendedEvents` query filtered
  by lat/lon/city/country to Singapore.
- **Online-event timezone detection.** gql2 stamps `+08:00` regardless of
  actual host timezone. `enrichOnlineEventTimezones` re-fetches the
  detail page for events with `eventType ∈ {ONLINE, VIRTUAL}`, parses
  schema.org Event JSON-LD, and overrides `start_time` / `end_time` when
  JSON-LD differs by > 30 min (DST-tolerant). Cap 50/run, 10s timeout.
- **Cloudflare 403/503 is permanent.** Same machine retrying always
  fails. Audit skill marks these `permanently_unverifiable`.
- **Per-event description price extraction.** `lib/handlers/meetup-price.ts`
  reads `feeSettings` + JSON-LD offers + description text.
- **ToS §5.4 caveat.** Meetup forbids commercial scraping; once-daily
  cadence to reduce volume.

## Auxiliary systems

### Local audit pipeline (Phase 1 of `/sg-today-event-audit`)

- **Wrapper:** `apps/scraper/scripts/audit-local.sh`
- **What it does:** boots a Docker-isolated Supabase, copies
  `date_format_rules` from prod, runs the full scrape pipeline against
  the local DB, snapshots events to `tmp/audit.db`, dumps recurring +
  occurrence sidecars, then tears down (or `--keep`).
- **Invariants:** zero prod writes; reproducible baseline (default
  `SKIP_DEEPSEEK=1`); branch-aware (audit runs on the currently-checked-out
  branch).
- **Override:** `--with-deepseek` exports `SKIP_DEEPSEEK=0` so DeepSeek
  runs; the audit report appends a "DeepSeek Calls" section showing
  total + per-source date-format calls + category batches.
- **Source filter:** `--source mandai,nparks` for ~3-min smoke tests
  iterating on a single source.
- **Output:** `docs/audits/event/YYYY-MM-DD.md` after Phase 5 of the
  skill runs.

### Social media post generator

- **Skills:** `/sg-today-rednote`, `/sg-today-instagram`
- **CLI:** `cd apps/scraper && pnpm generate:social --
  --platform <rednote|instagram> --theme <theme> [--batch] [--max-events N]`
- **Output:** `apps/scraper/output/social/{date}/{platform}/{theme}/`
  contains cover.png, event-*.png, cta.png, post.json
- **Deps:** `sharp` (image composition), `@napi-rs/canvas` (text), Anthropic
  Claude API for caption generation.
- **No DB writes.** Pure read-side; safe to iterate without rate-limit
  concerns.

### Admin UI

- **`/admin/scrapers`** — view per-source last-run timestamps + manual
  trigger.
- **`/admin/rules`** — `date_format_rules` browser. After issue #8 fixes:
  - Header shows split counts (active / inactive / pending review)
  - Status filter (All / Active only / Inactive only)
  - Amber "needs review" badge on auto-generated inactive rules
- **`/admin/category-keywords`** — `category_keywords` browser (issue #5).
  Same shape as `/admin/rules` — split counts, status filter, "needs
  review" badge. Each row also shows `source_event_count` (how many
  DeepSeek corrections back the rule) and `last_used_at` telemetry.
- **`/admin/price-patterns`** — `price_patterns` browser (issue #6).
  Same shape — split counts, status filter, "needs review" badge,
  `match_count` and `last_matched_at` telemetry per row.
- **`/admin/review`** — events flagged `needs_review`. Admin promotes to
  `confirmed` or fixes manually.

## Adding a new source

1. Create `apps/scraper/src/sources/<source>.ts`. Export an async
   `scrape<Source>(): Promise<{found, created, updated}>`.
2. Inside, fetch the listing endpoint, normalize each item to
   `EventInsert`, call `upsertEvents(inserts)` at the end.
3. **Required fields per `EventInsert`:** `title`, `start_time`,
   `is_free`, `category` (from `categorizeEvent()`), `is_sold_out`,
   `source`, `source_id`. `source_id` MUST be unique within the source.
4. If date parsing isn't trivial, write a handler in
   `lib/handlers/<source>.ts` and have the date-handler chain pick it up
   via `registerHandler` (or the static map in
   `lib/date-handler.ts:sourceHandlers`).
5. Set `raw_date_text` on every insert so DeepSeek can see the original
   format if the pipeline fails.
6. Wire into `index.ts` (`runFastScrapers` or `runSlowScrapers`).
7. **Tests required:**
   - Happy-path scrape (mock fetch → assert insert shape)
   - Pagination / dedup
   - Date parsing edge cases
   - Empty / error responses
   - Risk-tag (`extraction_fallback`) flagging if the source has an
     ad-hoc fallback path
8. Update CLAUDE.md → "Code Conventions" section if there are new
   conventions.

## Debugging a wrong-date event

1. Identify the row in the audit report (or in DB by source + title).
2. Check `raw_date_text` — what format did the scraper see?
3. Check `review_status`. `null` means it never went through autofix.
   `extraction_fallback` / `occurrence_picked` / `audit_flagged` means
   it's queued for next cron's autofix.
4. Run autofix manually:
   ```bash
   cd apps/scraper
   pnpm tsx -e 'import { processAutoFix } from "./src/lib/auto-fix.js";
                console.log(await processAutoFix("sistic", "Sun, 5 Apr 2026, 2pm"))'
   ```
5. If `confidence < 70`, the format is genuinely ambiguous. Consider
   adding a per-source handler.
6. If `confidence ≥ 70` but `is_active=false`, the rule is in the
   pending-review bucket; check `/admin/rules` to promote.
7. If the issue is at the input gate (DeepSeek never sees the event),
   verify the scraper's risk-tag wiring matches the failure mode.

## Related docs

- `CLAUDE.md` → "Architecture" / "Code Conventions" / "Date/Time
  Extraction (Self-Healing System)" / "Local audit (shadow Supabase)"
- `docs/data-quality-rules.md` — verdict definitions
- `docs/legal-compliance-audit.md` — per-source ToS / robots.txt
  status (Reddit currently disabled per this audit)
- `docs/audits/event/YYYY-MM-DD.md` — historical audit reports
- `.agents/skills/sg-today/sg-today-event-audit/SKILL.md` — audit skill
  invocation contract
