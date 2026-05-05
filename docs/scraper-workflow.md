# Scraper Workflow

> **Audience:** anyone touching the scraper layer — adding sources, debugging
> wrong-date events, evaluating price extraction, designing new self-healing
> loops. Everything here is implementation truth, not aspiration; cite the
> file path next to the claim and we'll keep this doc in sync.
>
> **Bilingual sync rule:** this doc and `docs/scraper-workflow.zh-CN.md`
> are mirror files. When either is edited, the other **must** be updated
> in the same commit — partial updates are not allowed. Structure,
> sections, and table row counts stay strictly aligned; only the natural
> language is translated. Code snippets, file paths, identifiers, and
> shell commands stay in English in both versions.

## At a glance

- **Scope.** 14 active sources covering events in Singapore. ~1,200 active
  events at any point in time across 8 categories.
- **Where it runs.** GitHub Actions cron — see `cron mode` schedule below.
  After each successful scrape, a Cloudflare Pages deploy hook is POSTed
  to refresh SSG snapshots within ~5 min.
- **Local invocation.** `pnpm --filter @sg-today/scraper start:local` for
  a full one-shot run (`--once` mode); `pnpm --filter @sg-today/scraper
  tsx src/sources/<source>.ts` for a single scraper iteration.
- **Output.** rows in Supabase tables `events` (one row per logical event)
  and `event_occurrences` (one row per session for `is_recurring=true`
  events).
- **Config.** `.env` at repo root for prod runs; `.env.audit` (and
  `apps/scraper/scripts/audit-local.sh`) for the isolated local audit.

### Cron schedule (production `--cron` mode)

`apps/scraper/src/index.ts` schedules three jobs in `Asia/Singapore`:

```
00:00, 12:00 SGT   runFastScrapers()            eventbrite, sistic, onepa
                                                + category-fix-buffer flushAll()
                                                + per-group email digest
03:00 SGT          runSlowScrapers()            visitsg, gbtb, natgallery, sentosa,
                                                nparks, sportshub, esplanade, nlb,
                                                mandai, activesg, meetup
                                                + category-fix-buffer flushAll()
                                                + per-group email digest
04:00 SGT          runDedup()                   cross-source title/venue/day collapse
```

DeepSeek date / price / occurrence backstops all run inline during the
scrape via `lib/inline-autofix.ts` (`applyDateAutoFix` /
`applyPriceAutoFix` / `applyOccurrenceAutoFix`) so corrections land
before the row is committed. There is no post-scrape cron for
validation, autofix, or occurrence generation.

The `--once` (CI / manual) mode runs the same steps in series:
`runSlowScrapers → runFastScrapers → runDedup`. The digest fires
per scraper-group inside `runFastScrapers` / `runSlowScrapers`, so
`--once` produces 2 emails (one slow + one fast); cron mode produces
3/day (one slow + two fast).

## End-to-end pipeline

A single 24-hour cycle performs the steps below (each is a separate
cron job in production but they run in series in `--once` mode). All
references below cite `apps/scraper/src/index.ts` unless noted.

```
   00:00 / 12:00 SGT                  03:00 SGT
┌─────────────────────────┐    ┌──────────────────────────┐
│ runFastScrapers         │    │ runSlowScrapers          │
│   eventbrite / sistic / │    │   visitsg / gbtb /       │
│   onepa                 │    │   natgallery / sentosa / │
│                         │    │   nparks / sportshub /   │
│ + purgePastEventbrite() │    │   esplanade / nlb /      │
│ + pruneCancelledEB()    │    │   mandai / activesg /    │
│                         │    │   meetup                 │
│ + category-fix flushAll │    │ + category-fix flushAll  │
│ + per-group digest      │    │ + per-group digest       │
│ + resetDeepSeekStats    │    │ + resetDeepSeekStats     │
└─────────────────────────┘    └──────────────────────────┘
        each scraper:
          (A) fetch listing → parse cards → EventInsert[]
          (B) detail-page enrichment (price / time / occurrences)
              ← may invoke INLINE DeepSeek for sistic/eventbrite/onepa
                (see "DeepSeek subsystem" below)
          (C) per-source inline autofix — sources whose date / price
              extractors miss call applyDateAutoFix / applyPriceAutoFix
              directly before upsertEvents:
                · gbtb / nparks / sportshub / onepa / sistic →
                  applyDateAutoFix      (date_format_rules write)
                · stb (visitsg) / mandai →
                  applyPriceAutoFix     (price_patterns write)
          (D) upsertEvents() — UNIQUE(source, source_id) dedup,
              strips `_`-prefixed transient fields, recategorizes
              with full price context, runs the generic
              applyOccurrenceAutoFix (single-occurrence backstop for
              is_recurring events with empty _pendingOccurrences),
              then queues suspicious events into the category-fix
              buffer for end-of-group flush.

                              │
                              ▼ 04:00 SGT
                   ┌──────────────────────────┐
                   │   runDedup()             │ cross-source collapse
                   │   (dedup.ts)             │ on (title, venue, day)
                   └──────────────────────────┘

                              │
                              ▼
                Cloudflare Pages deploy hook → SSG refresh
```

### What each phase mutates

| Step | Reads | Writes |
|------|-------|--------|
| A — fetch + parse | source HTTP API / HTML | none yet (in-memory `EventInsert[]`) |
| B — enrichment | source detail pages | mutates the same in-memory inserts; may call DeepSeek inline (sistic / eventbrite / onepa) |
| C — per-source inline autofix | scrape-session dedup map | gbtb / nparks / sportshub / onepa / sistic call `applyDateAutoFix` when their date pipeline can't resolve; stb (visitsg) / mandai call `applyPriceAutoFix` when their price extractor + `tryPricePatterns` both miss. Both helpers mutate the in-memory event and persist learned rules to `date_format_rules` / `price_patterns`. |
| D — upsertEvents | DB (existing rows for image preservation) | `events` table (UNIQUE on `(source, source_id)`) + `event_occurrences` for `_pendingOccurrences`. Inline `applyOccurrenceAutoFix` runs as a single-occurrence backstop for `is_recurring=true` events with empty `_pendingOccurrences` (no rule write — single-shot only). Recategorizes with full price context; suspicious-category events queued in the category-fix buffer. |
| end-of-group flush + digest | category-fix buffer + DeepSeek stats snapshot | `runCategoryFix()` corrects `category[]`, writes `category_keywords` rows; Resend HTTPS POST; resets DeepSeek stats counter |
| dedup | `events` | merges duplicate `(title, venue, day)` across sources by suffix-aware string matching |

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

### `extractDateTime` priority chain

`lib/date-handler.ts:extractDateTime` is the single entry point every
scraper calls with `raw_date_text`. It walks layers in priority order
and returns the first successful `ScheduleResult` (or `null` if every
layer misses). DeepSeek is **not** called by `extractDateTime` itself —
the caller decides whether to invoke `applyDateAutoFix` (or the
per-source DeepSeek path) on a `null` return.

| Layer | What it tries | When it fires |
|-------|---------------|---------------|
| 0 | `parseISODateTime` — fast path for `YYYY-MM-DDTHH:MM` / `YYYY-MM-DD HH:MM` | Always first |
| 1 | `loadRules(source)` + `tryRules` against `date_format_rules` (DB rules) | Always (skipped silently if DB unavailable, e.g. tests) |
| 2 | `parseMultiSessionNotes` — recurring / multi-session / grouped dates | Skipped when `rawText` already contains an explicit calendar date (`16 May 2026` or `2026-05-16`) — let the source handler own those |
| 3 | Source-specific handler at `lib/handlers/{source}.ts` (`sistic` / `sportshub` / `gbtb` / `nparks` / `onepa` / `mandai` / `sentosa` / `esplanade` / `national-gallery` / `stb`) | When the source has a registered handler |
| 3.5 | `parseMultiSessionNotes` retry — only for explicit-date text the source handler couldn't parse | When Layer 2 was skipped due to explicit date AND Layer 3 returned null |
| — | Returns `null` | Every layer missed — caller decides whether to escalate to DeepSeek |

A `null` return from `extractDateTime` is the gate that unlocks
DeepSeek. The two unlock paths:

- **Generic fallback (5 sources).** `gbtb` / `nparks` / `sportshub` /
  `onepa` / `sistic` check the result themselves and call
  `applyDateAutoFix` from `lib/inline-autofix.ts` before
  `upsertEvents`. The helper runs DeepSeek via `processAutoFix` and
  persists confident rules to `date_format_rules`, so the next scrape's
  Layer 1 catches the same format without another DeepSeek call.
- **Per-source call site (3 sources).** `sistic` / `eventbrite` /
  `onepa` (sistic and onepa use BOTH styles) own a direct
  `callDeepSeek` invocation inside `sources/<source>.ts`, gated on
  business signals (`isScheduleText`, `daysDiff > 2 + RECURRING_PATTERN`,
  `end - start > 7d`) and passing correlated context that
  `applyDateAutoFix` can't model — see "Why some sources call DeepSeek
  directly instead of via `applyDateAutoFix`" below.

Eventbrite is the one source whose primary date path skips
`extractDateTime` entirely — the API returns `start.utc` /
`start.local` / `timezone` directly, and DeepSeek only fires for the
multi-day midnight-UTC anomaly described in the Eventbrite quirks
section.

## Self-healing rule learning loop

The loop closes inline during the scrape — no post-scrape cron
involved. Three guarantees frame the system:

- `saveRule` throws on supabase error, so persistence failures surface
  loudly instead of being silently lost.
- Low-confidence rules persist with `is_active=false` and surface in
  the admin UI for manual promotion. Active-rule counts are exported
  as an observability metric.
- The audit pipeline is a pure observer — it never mutates
  `review_status`. Operators read the audit report and raise code-fix
  PRs.

### The loop, end-to-end

The five sources whose date pipeline can leave a row unresolved
(`gbtb` / `nparks` / `sportshub` / `onepa` / `sistic`) import
`applyDateAutoFix` from `lib/inline-autofix.ts` and call it themselves
on the affected rows BEFORE handing them to `upsertEvents`.
`applyDateAutoFix` short-circuits when `event.raw_date_text` is empty,
otherwise calls `processAutoFix` which calls DeepSeek, persists rules
to `date_format_rules`, and mutates the in-memory event so the corrected
start_time / end_time land on first commit.

`applyOccurrenceAutoFix` is the only `lib/inline-autofix.ts` helper
that is wired generically inside `upsertEvents`. It fires for
`is_recurring=true` rows with empty `_pendingOccurrences` and writes a
single-occurrence stand-in. No rule is persisted from this path — a
single occurrence isn't enough signal to justify learning a regex.

```
source page text
    │
    ▼  ① per-source scraper runs (fetch + parse + ad-hoc fallback)
    │     │
    │     ├─ pipeline succeeds → review_status = null, skip step ②
    │     └─ pipeline misses → step ② (per-source applyDateAutoFix call)
    │
    ▼  ② applyDateAutoFix (lib/inline-autofix.ts) — called BY THE
    │     SCRAPER, before upsertEvents. Short-circuits when
    │     raw_date_text is empty; otherwise:
    │
    ▼  ③ processAutoFix (lib/auto-fix.ts)
    │     callDeepSeek(source, raw_date_text)
    │     ├─ confidence < 70, deepseekResponse !== null → review_status = "needs_review"
    │     ├─ confidence ≥ 70 + is_reusable + confidence ≥ 80
    │     │    → resolve event AND saveRule({ is_active: true })
    │     ├─ confidence ≥ 70 (one-off OR confidence < 80)
    │     │    → resolve event AND saveRule({ is_active: false })
    │     ├─ rule == null (DeepSeek didn't propose one)
    │     │    → resolve event, no rule write
    │     └─ deepseekResponse === null (SKIP_DEEPSEEK or no API key)
    │          → no-op, review_status stays null
    │
    ▼  ④ saveRule (lib/rule-engine.ts) — throws on DB error, captured by ③
    │     INSERT into date_format_rules
    │
    ▼  ⑤ admin reviews `/admin/rules` page
    │     amber "needs review" badge for is_active=false auto-generated rules
    │     toggle to true to promote
    │
    ▼  ⑥ next scrape
    │     extractDateTime → Layer 1 (DB rules) → loadRules() reads is_active=true
    │     learned format hits Layer 1 instead of falling back
    │
    └─ Loop closes. Format is now native to the scraper's parser without
       a code change.
```

Eventbrite is the one source that owns its inline DeepSeek call site
end-to-end (`sources/eventbrite.ts`) instead of going through
`applyDateAutoFix` — see the Eventbrite quirks section below for the
trigger and `auto_resolved` write-back path.

### Price sticky-learning loop (visitsg + mandai)

Same C-style pattern as date and category. Scoped to the two sources
that need it; other sources rely on their hardcoded price extractors.

```
event with no extractable price (e.g. visitsg description "Tickets from S$25")
    │
    ▼  ① scraper runs hardcoded extractor → still no price
    │     extractPriceProse pulls a snippet around $/SGD/free token
    │     tryPricePatterns(source, snippet) tries learned regex
    │     ├─ hit → use {min, max, currency, isFree}, done
    │     └─ miss → ev.raw_price_text = snippet
    │
    ▼  ② upsertEvents → applyPriceAutoFix (lib/inline-autofix.ts)
    │     when price_min IS NULL AND raw_price_text IS NOT NULL
    │           AND is_free = false
    │     (runs inline BEFORE the DB write — no post-scrape cron)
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
    └─ Loop closes for visitsg/mandai. Format is now native to the
       price runner without a code change.
```

### Category sticky-learning loop

The same C-style pattern repeated for category, with no override
table — `category_keywords` rows alone steer `categorize()`.

```
event with bad category (e.g. ["others"])
    │
    ▼  ① upsertEvents → category-fix-buffer.add(event)
    │     when category looks suspicious (only "others" /
    │     sistic+sportshub-only "arts"), the recompute step in
    │     upsert pushes the event into a per-process buffer
    │
    ▼  ② end of scraper-group: category-fix-buffer.flushAll()
    │     called from runFastScrapers / runSlowScrapers AFTER all
    │     scrapers in the group finish, BEFORE sendScrapeDigest()
    │     → runCategoryFix() (lib/category-fix.ts) batches of 20
    │     → DeepSeek reclassify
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
| DeepSeek client | `lib/deepseek.ts` | `callDeepSeek` / `callDeepSeekPrice` + shared `fetchDeepSeekJson` (timeout / retry / process-wide throttle); `SKIP_DEEPSEEK=1` short-circuits |
| DeepSeek stats | `lib/deepseek-stats.ts` | In-memory counters for date / category / price calls; `getStats` / `resetStats` / `dumpStats` |
| Autofix loop | `lib/auto-fix.ts` | Tiered confidence (RESOLVE=70 / ACTIVATE=80) + `is_active` bypass |
| Inline autofix wrappers | `lib/inline-autofix.ts` | `applyDateAutoFix` / `applyPriceAutoFix` (called by sources before `upsertEvents`) + `applyOccurrenceAutoFix` (called inside `upsertEvents`) — corrections land before commit |
| Validator | `lib/validator.ts` | Structural-only (midnight UTC / inverted / expired); used by the audit pipeline as a pure observer |
| Email digest | `lib/email.ts` | Per-group report (date / category / price / DeepSeek API); surfaces active-rule baseline + per-source DeepSeek call counts |
| Active rule count | `lib/active-rules.ts` | Observability metric for the loop |
| Category keyword cache | `lib/category-keyword-cache.ts` | `loadCategoryKeywords` (cached) + `clearCategoryKeywordCache` |
| Category fix + writer | `lib/category-fix.ts` | `extractCategoryKeyword` + `buildKeywordRules` + DeepSeek batch + persist |
| Category-aware categorize | `lib/categorize.ts` | Step 0 DB rules → fallback hardcoded |
| Price runner | `lib/price-runner.ts` | `loadPricePatterns` + `tryPricePatterns` + `savePricePattern` |
| Price prose snippet | `lib/price-prose.ts` | `extractPriceProse` — pulls $/SGD/free snippet |
| Price autofix | `lib/price-auto-fix.ts` | `processPriceAutoFix` — DeepSeek + tiered confidence thresholds (RESOLVE=70 / ACTIVATE=80) |
| DeepSeek price prompt | `lib/deepseek.ts:callDeepSeekPrice` | Returns `{extracted, confidence, rule}` |

### Risk-tag values

`review_status` field on `events` table. The column accepts only the
four values below — inline `applyDateAutoFix` / `applyPriceAutoFix` /
`applyOccurrenceAutoFix` handle the rest of the failure modes during
the scrape, leaving no need for an out-of-band flag.

| Value | Meaning | Set by | Handled by |
|-------|---------|--------|------------|
| `null` | Default — happy path or successfully resolved without admin attention | scraper happy path / inline autofix | passes inline autofix on next scrape if anything regresses |
| `auto_resolved` | DeepSeek successfully fixed the event | `auto-fix.ts` (called inline by `applyDateAutoFix`) / `eventbrite.ts` | Skipped — no further fix needed |
| `needs_review` | DeepSeek couldn't fix; admin attention needed | `auto-fix.ts` (called inline by `applyDateAutoFix`) | Surface in `/admin/review` |
| `confirmed` | Admin manually validated | admin UI | Skipped on next scrape |

## DeepSeek subsystem

DeepSeek is the LLM-backed fallback that closes every self-healing loop
above. The same model serves four distinct purposes (date / category /
price / occurrence) and is invoked entirely inline during scraping —
no post-scrape cron. This section describes how those calls are
routed, throttled, counted, and reported.

### Call-site map

```
┌──────────────────────────────────────────────────────────────┐
│ INLINE — per-source (in source files, before upsert)         │
│ fixes time/price before the row hits DB so the front-end     │
│ never shows an obviously-wrong start_time.                   │
│                                                              │
│  sources/sistic.ts:fetchDetailTime()                         │
│   └─ when parseMultiSessionNotes + parseEventDateExplicit    │
│      both fail and event_date_notes isScheduleText           │
│   └─ calls callDeepSeek("sistic", "Event date range: …\n     │
│      Schedule: …")                                           │
│                                                              │
│  sources/eventbrite.ts (per-event description fetch)         │
│   └─ when daysDiff > 2 and title/desc has recurring keyword, │
│      OR start_time is midnight UTC                           │
│   └─ calls callDeepSeek("eventbrite", title + desc)          │
│   └─ cap: MAX_DESC_FETCHES = 20/run                          │
│                                                              │
│  sources/onepa.ts (multi-day fallback)                       │
│   └─ when end_time − start_time > 7d after detail-page       │
│      enrichment ran                                          │
│   └─ calls callDeepSeek("onepa", title + raw_date_text +     │
│      desc), cap 10/run                                       │
└──────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────┐
│ INLINE — wrappers in lib/inline-autofix.ts.                  │
│ applyDateAutoFix and applyPriceAutoFix are called BY EACH    │
│ SCRAPER before upsertEvents. applyOccurrenceAutoFix is the   │
│ only one wired generically inside upsertEvents.              │
│                                                              │
│  applyDateAutoFix(event, source)                             │
│   ├─ called by: gbtb, nparks, sportshub, onepa, sistic       │
│   │  (each source decides when its own pipeline missed —     │
│   │   gbtb/nparks/sportshub gate on extractDateTime null;    │
│   │   onepa/sistic gate on a per-run needsAutoFix Set        │
│   │   populated at insertion time and pruned after detail-   │
│   │   page enrichment)                                       │
│   └─ short-circuits if !event.raw_date_text; otherwise       │
│      → processAutoFix(source, raw_date_text)                 │
│      → callDeepSeek; persists to date_format_rules           │
│                                                              │
│  applyPriceAutoFix(event, source, snippet)                   │
│   ├─ called by: stb (visitsg), mandai                        │
│   │  (after the hardcoded extractor + tryPricePatterns       │
│   │   both miss)                                             │
│   └─ short-circuits if snippet is empty; otherwise           │
│      → processPriceAutoFix(source, snippet)                  │
│      → callDeepSeekPrice; persists to price_patterns         │
│                                                              │
│  applyOccurrenceAutoFix(event, source)                       │
│   ├─ called from upsertEvents (lib/upsert.ts)                │
│   │  for is_recurring=true rows whose                        │
│   │  _pendingOccurrences array is empty                      │
│   └─ → callDeepSeek(source, raw_date_text)                   │
│      single-shot single-occurrence backstop, NO rule save    │
└──────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────┐
│ END-OF-GROUP — category fix (after all scrapers in group     │
│ finish, before per-group digest is sent).                    │
│                                                              │
│  lib/category-fix-buffer.ts:flushAll()                       │
│   └─ called from runFastScrapers / runSlowScrapers           │
│   └─ → lib/category-fix.ts:runCategoryFix()                  │
│   └─ batches of 20 events → 1 callDeepSeekCategory() call    │
│      per batch (uses fetchDeepSeekJson directly)             │
└──────────────────────────────────────────────────────────────┘
```

### Why some sources call DeepSeek directly instead of via `applyDateAutoFix`

Three sources (sistic / eventbrite / onepa) own their own inline
DeepSeek call sites in `sources/<source>.ts` rather than routing
through `applyDateAutoFix`. Both styles are inline; the difference is
context shape:

1. **Different context.** `applyDateAutoFix` only carries the source
   name + `event.raw_date_text` (a single string keyed for dedup). The
   per-source call sites need *correlated* context the helper can't
   carry — sistic glues `event_date` ("Mon, 22 Dec - Thu, 30 Apr 2026")
   with `event_date_notes` ("every second Saturday at 8pm"); eventbrite
   passes a per-event description fetch; onepa combines title +
   raw_date_text + description. Wrapping these in `applyDateAutoFix`
   would either dilute the dedup key or require per-source overrides
   the helper can't model cleanly.
2. **Different trigger.** Per-source call sites fire on business
   signals (`isScheduleText(event_date_notes)`, `daysDiff > 2 +
   RECURRING_PATTERN`, `end - start > 7d`). `applyDateAutoFix`'s only
   gate is `!!event.raw_date_text` — it's a generic "we have raw text,
   try DeepSeek" fallback, with the per-source decision of WHEN to
   invoke it left to the scraper.

Note `sistic` and `onepa` use BOTH styles: a per-source call site for
their primary failure mode, plus `applyDateAutoFix` (via a
`needsAutoFix` Set) for rows the primary path didn't recover.

### Through-line: `fetchDeepSeekJson`

All four entry points (`callDeepSeek` / `callDeepSeekPrice` /
`callDeepSeekCategory`) ultimately call `fetchDeepSeekJson` in
`lib/deepseek.ts`. That function is the single sink where the
following cross-cutting concerns live:

```
fetchDeepSeekJson(body, apiKey, tag)
  for attempt in 0..maxRetries:
    ① acquireThrottleSlot(minIntervalMs)         ─── ★ throttle
    ② AbortController(timeoutMs).fetch(API_URL)  ─── timeout
    ③ if 408 / 425 / 429 / 5xx → exp backoff,    ─── retry
       sleep(retryBaseMs · 2^attempt), continue
    ④ otherwise return parsed JSON or null
```

Env knobs (read at every call so tests can override):

| Env | Default | What it does |
|-----|---------|--------------|
| `DEEPSEEK_API_KEY` | (none) | When unset, all three entry points return `null` immediately — no fetch, no counter increment |
| `SKIP_DEEPSEEK` | unset | When `=1`, all three entry points short-circuit return `null` / `[]` BEFORE `recordDateCall` etc., so stats stay zero |
| `DEEPSEEK_TIMEOUT_MS` | `30000` | Per-attempt fetch deadline (`AbortController`) |
| `DEEPSEEK_MAX_RETRIES` | `2` | Extra retries beyond the first try on 408/425/429/5xx |
| `DEEPSEEK_RETRY_BASE_MS` | `1000` | Exponential backoff base (1s → 2s → 4s) |
| `DEEPSEEK_MIN_INTERVAL_MS` | `1000` | **Process-wide throttle**: chained-promise gate that forces ≥ N ms between successive HTTP requests across ALL DeepSeek call sites — see below |

`vitest.config.ts` pins `DEEPSEEK_MIN_INTERVAL_MS=0` so 1700+ unit tests
that mock `fetch` don't pay 1 s of wall-clock time per mocked call. The
dedicated throttle test (`tests/lib/deepseek-throttle.test.ts`)
overrides per-test to assert gate behaviour.

### Why the throttle is needed

Multiple call sites can fire concurrently or back-to-back without it:

- `sistic.ts:enrichWithDetailTimes` runs `Promise.all` over
  **batches of 5**; each batch member can call DeepSeek inside
  `fetchDetailTime` → up to 5 simultaneous DeepSeek requests per
  batch.
- `eventbrite.ts` / `onepa.ts` / inline-autofix wrappers
  (`auto-fix.ts` / `price-auto-fix.ts` invoked from
  `lib/inline-autofix.ts`) are sequential `for-of` loops with **zero
  inter-call delay** — fast responses can still burst past DeepSeek's
  RPM ceiling.
- The 429 retry exists, but only fixes the symptom AFTER the API has
  already rejected. Repeated cycles waste the timeout budget.

The throttle serializes every DeepSeek HTTP request through a single
chained-promise queue with `nextAllowedAt = lastCallStart +
DEEPSEEK_MIN_INTERVAL_MS`. At the default 1 s, that's ≈ 60 RPM —
comfortably under DeepSeek's free-tier ceiling. Sistic's
`Promise.all(batch=5)` still issues 5 concurrent detail-API fetches
(those go to SISTIC, not DeepSeek), but if all 5 need DeepSeek, those
calls queue up at 1 s intervals.

### `SKIP_DEEPSEEK` enforcement (defence-in-depth, not single gate)

`SKIP_DEEPSEEK=1` is checked in three separate functions:

| Where | File | Behaviour |
|-------|------|-----------|
| `callDeepSeek()` | `lib/deepseek.ts` | First line; returns `null`, never calls `fetchDeepSeekJson`, never increments counter |
| `callDeepSeekPrice()` | `lib/deepseek.ts` | Same |
| `callDeepSeekCategory()` | `lib/category-fix.ts` | First line; returns `[]`, same logic |

Plus a second layer in the inline-autofix wrappers
(`applyDateAutoFix` / `applyPriceAutoFix` / `applyOccurrenceAutoFix`
in `lib/inline-autofix.ts`) and in the end-of-group flush
(`category-fix-buffer.flushAll` / `runCategoryFix`) so the work that
feeds DeepSeek is skipped when the env var is set.

**Caveat:** `fetchDeepSeekJson` itself doesn't check `SKIP_DEEPSEEK`.
Any new caller that uses `fetchDeepSeekJson` directly without writing
its own guard would bypass the env var. Today only the three wrappers
above call it; ESLint isn't enforcing this — review-time discipline.

### Counting + reporting

`lib/deepseek-stats.ts` keeps four in-process counters that increment
inside the entry-point functions (after the `SKIP_DEEPSEEK` guard, before
the actual `fetch`):

```
recordDateCall(source)        → date_calls_by_source[source]++
recordPriceCall(source)       → price_calls_by_source[source]++
recordCategoryCall(batchSize) → category_batches++,
                                category_events += batchSize
```

Two consumers read these counters:

- **Production email digest.** `runFastScrapers` and `runSlowScrapers`
  each call `getStats()` after their group finishes (after
  `category-fix-buffer.flushAll()` runs), attach the snapshot to
  `ScrapeDigest.deepseek`, send the email via `sendScrapeDigest`, then
  call `resetStats()` so the next group counts cleanly. With three
  scheduled cron firings per day (`runFastScrapers` x2 +
  `runSlowScrapers` x1) that produces three per-group digest emails,
  each scoped to the DeepSeek calls attributable to its group. The
  email's "DeepSeek API" section breaks out total + per-source date +
  category-batches/events + per-source price; the subject line gets
  ", N DeepSeek calls" suffixed.
- **Audit report.** `audit.ts` calls `dumpStats(tmp/deepseek-stats.json)`
  on every termination path (success, fatal, signal). Phase 5 of the
  audit skill (`scripts/generate-audit-report.ts`) reads that JSON
  and renders the report's "DeepSeek Calls" section. When
  `SKIP_DEEPSEEK=1`, the section reads "DeepSeek was short-circuited,
  no API calls made"; with `--with-deepseek` it shows the same
  per-source breakdown the email does.

The counters are NOT persisted between process restarts — they're
in-memory only. `applyOccurrenceAutoFix` runs inside `upsertEvents`,
so its calls are accounted for in the same per-group digest as the
rest of the scrape.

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
| **eventbrite** | API-first multi-session | POST `eventbriteapi.com/v3/destination/search/?expand=ticket_availability` | `GET /v3/events/{id}/?expand=ticket_availability` (capped 250/run) for missing prices; description fetch for multi-day recurring (capped 20/run) | `start.utc` + `start.local` + `timezone` | `ticket_availability.{minimum,maximum}_ticket_price` | Per-event inline `callDeepSeek` for multi-day midnight-UTC rows; sets `review_status="auto_resolved"` on confident answers. Does NOT route through `applyDateAutoFix`. |
| **sistic** | API-first multi-session | `cms.sistic.com.sg/sistic/docroot/api/events` | `cms.sistic.com.sg/sistic/docroot/api/event-detail?code={alias}` for `event_date_notes` schedule + `tickets[].price` | `event_date_notes` (EXPLICIT/RECURRING/GROUPED) → DeepSeek inline → `event_date` time-only fallback | API `tickets[].price` | `applyDateAutoFix` inline (via per-run `needsAutoFix` Set, after `enrichWithDetailTimes` + expired filter) when extractDateTime AND parseDateField BOTH bottom out |
| **onepa** | API-first multi-session | `onepa.gov.sg/pacesapi/eventsearch/searchjson` | Detail page inline JSON for `"minPrice":N,"maxPrice":N` + sessions array (overrides `start_time`) | `item.startDate` + `item.sessionTime` | Detail-page inline JSON (list API always returns 0) | `applyDateAutoFix` inline (via per-run `needsAutoFix` Set; entry deleted by each detail-page recovery branch — sessions / explicit-date / weekday-range / "Date & Time:" prose) when list API has no `startDate` AND no detail-page branch recovers it |
| **visitsg** (STB) | HTML + JSON-LD with venue redirect | `visitsingapore.com/whats-happening/all-happenings/` | `enrichFromVenueJsonLd` allow-listed for 7 venues (Esplanade, GBTB, NatGallery, Sentosa, Kempinski, Mandai, MalayHeritage); ENRICH_FETCH_LIMIT=50 | STB API `eventStartDate` → venue JSON-LD → labelled "Date:" prose (last resort, body text untrusted) | `cardPillCategory` "Free*" → keyword regex → negative-short-circuit on `S$X` in copy | none(but body text is always a risk) |
| **gbtb** | API-first deterministic | `gardensbythebay.com.sg/.../row_listing_multi.model.tag.../page.p{N}.json` | Detail page for "Admission From $X" / "Activity Fee $X" prose | `info` HTML span (date range) → `parseDateRangeDetailed` | Detail-page prose | `applyDateAutoFix` inline when extractDateTime returns null |
| **natgallery** | Sitemap + JSON-LD | `nationalgallery.sg/sitemap.xml` filtered to event/exhibition paths | Per-detail-page Event JSON-LD parsing + ticket-information block for prices | JSON-LD `Event.startDate` (already SGT) | `lib/handlers/natgallery-ticket.ts` lifts numeric prices from "Ticket Information:" | Long-running placeholder ranges (`endDate − startDate ≥ 365d`) treated as `unverifiable` |
| **sentosa** | HTML + structured | `sentosa.com.sg` sitemap | per-detail-page enrichment | per-page schema | per-page schema | none |
| **nparks** | HTML form-encoded | `nparks.gov.sg/visit/events/EventList/` (POST form) | Card-level only — no detail enrichment for date/price | `event-card-particular` block + `parseDateRange` | `event-card-type-cost` pill ($X amount or "Free") | `applyDateAutoFix` inline when card has no parseable date or pipeline fails |
| **sportshub** (Kallang) | HTML | `thekallang.com.sg/events?page=N` | Detail page for "Price S$NN - S$MM" panel + Event JSON-LD for show times | Card text → `parseDateString` → JSON-LD if midnight | `extractKallangPrice` (anchored on "Price" label, ignores body $10 fee phrases) | `applyDateAutoFix` inline when pipeline fails |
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
  parser/DeepSeek fallback. The DeepSeek call is in
  `sources/eventbrite.ts` directly (not via `applyDateAutoFix`); on a
  confident answer the row is rewritten in-memory with
  `review_status="auto_resolved"` and committed by `upsertEvents`.
  Persistent failures (low confidence, or DeepSeek short-circuited)
  leave the row with the original midnight-UTC `start_time` and no
  `review_status` flag — there is no structural-validation backstop
  for these.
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
  2. **`parseEventDateExplicit`** on `event_date` — covers preview-day
     vs first-show-day mismatches: SISTIC's listing API often sets
     `start_date` to the ticket-release / preview day, but `event_date`
     prose ("From Wed, 29 Jul 2026" / "Fri, 15 May & Sat, 16 May 2026"
     / "Thu, 26 Nov - Sun, 29 Nov 2026") carries the canonical first
     show. Gated on `!isScheduleText(event_date_notes)` so wide
     multi-month ranges paired with complex matinee prose still defer
     to step 3.
  3. DeepSeek inline (when format matches `isScheduleText` heuristic)
  4. Time-only fallback from `event_date` field
- **`is_recurring` is conservative** — only set when `parseOccurrenceText`
  succeeds, to avoid orphan `is_recurring=true` events with no
  occurrences.
- **`per-event upsertOccurrences` is wrapped in try/catch** so one
  event's occurrence-write failure doesn't kill the batch.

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
     NatGallery, Sentosa, Kempinski, Mandai, MalayHeritage, NHB —
     Asian Civilisations Museum / Peranakan Museum, Eventbrite,
     SISTIC)
  3. Labelled "Date:" prose only as last resort
- **`ENRICH_FETCH_LIMIT = 50`** per run with 10s timeout; failures
  silently skipped.
- **Body-text price fallback** — when the venue page's JSON-LD has no
  `offers`, `extractBodyPrice()` mirrors the audit's
  `audit-prices.ts:extractGenericFromHtml` patterns: og:price meta tag
  → tier-anchored ("$12 for Singaporeans / $25 for Foreign Residents")
  → "Tickets from $48" → free-admission marker → solo `$X` (with a
  noise-phrase guard for "minimum spending of $50" / "$5 off"). Never
  overrides a JSON-LD-supplied price.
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
  range, single OR free admission/foc/no fee). When that block is
  absent, a **tier-anchored fallback** scans the rendered body for
  patterns like "$28 Group Discount" / "$30 Concession" / "$35
  Standard" / "$100 per participant" — anchored on a tier vocabulary
  (Standard, Concession, Member, Adult, Child, per-participant /
  -pax / -adult / -child / -person / -head / -group / -ticket) so
  unrelated `$5 off` coupons or `$50 minimum` notes don't poison the
  price.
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
  ignores body $10 amounts, which are the Stadium's standard
  non-refundable fee, not ticket prices.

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
  runs; `audit.ts` calls `dumpStats(tmp/deepseek-stats.json)` on every
  termination path, and Phase 5 of the audit skill renders the report's
  "DeepSeek Calls" section with total + per-source date + category
  batches/events + per-source price.
- **Throttle inheritance.** `audit-local.sh --with-deepseek` inherits
  the production `DEEPSEEK_MIN_INTERVAL_MS=1000` default, so audit runs
  pace DeepSeek the same way prod does. Override per run via
  `DEEPSEEK_MIN_INTERVAL_MS=300 audit-local.sh --with-deepseek` if you
  want faster turn-around (and accept the higher 429 risk).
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
- **`/admin/rules`** — `date_format_rules` browser:
  - Header shows split counts (active / inactive / pending review)
  - Status filter (All / Active only / Inactive only)
  - Amber "needs review" badge on auto-generated inactive rules
- **`/admin/category-keywords`** — `category_keywords` browser. Same
  shape as `/admin/rules` — split counts, status filter, "needs
  review" badge. Each row also shows `source_event_count` (how many
  DeepSeek corrections back the rule) and `last_used_at` telemetry.
- **`/admin/price-patterns`** — `price_patterns` browser. Same shape —
  split counts, status filter, "needs review" badge, `match_count` and
  `last_matched_at` telemetry per row.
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
   - Inline-autofix coverage: if your scraper imports `applyDateAutoFix`
     / `applyPriceAutoFix`, mock `lib/inline-autofix.js` and assert the
     helper IS called when the date / price pipeline misses, and is
     NOT called on the happy path (see `tests/sources/onepa.test.ts`
     and `tests/sources/sistic.test.ts` for reference patterns).
8. Update CLAUDE.md → "Code Conventions" section if there are new
   conventions.

## Debugging a wrong-date event

1. Identify the row in the audit report (or in DB by source + title).
2. Check `raw_date_text` — what format did the scraper see?
3. Check `review_status`. `null` means the source's primary date
   pipeline succeeded (no DeepSeek needed) or that `applyDateAutoFix`
   short-circuited because there was no `raw_date_text` to send.
   `auto_resolved` means inline DeepSeek (`applyDateAutoFix` for
   gbtb/nparks/sportshub/onepa/sistic, or the per-source path for
   eventbrite) resolved the date. `needs_review` means DeepSeek
   answered but with confidence below threshold — admin needs to look.
   `confirmed` is admin-validated.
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
