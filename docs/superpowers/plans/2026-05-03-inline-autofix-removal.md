# Inline DeepSeek Autofix — Remove Post-Scrape Cron

> **Status:** Draft, awaiting user approval before PR 1.
> **Author:** Claude session 2026-05-03.
> **Branch base:** `main` after `3761105` (PR #13 merged 2026-05-02).
> **Estimated scope:** 6 PRs, ~1 week of TDD work.

## Goal

Eliminate the post-scrape DeepSeek autofix cron jobs. Every source decides
during its own scrape whether to invoke DeepSeek — based on a per-source
trigger condition (or a generic one when no source-specific reason exists).
Throttle queue (`acquireThrottleSlot`, default 1 req/sec, already shipped
in `1b4b97c`) is the single rate-limiting mechanism.

## Non-goals

- Reducing total DeepSeek call volume — same events still need DeepSeek,
  just at a different time.
- Changing the rule-learning loop semantics — `date_format_rules` /
  `category_keywords` / `price_patterns` still get written; next-scrape
  hits the cache the same way.
- Switching DeepSeek model or prompt structure.
- Touching the social-post / admin-UI / audit-skill verifier code (audit's
  judgment logic is outside scope).

## Final architecture (after PR 6)

### Cron jobs that REMAIN

```
00:00 / 12:00 SGT   runFastScrapers()  + per-run email digest at end
03:00 SGT           runSlowScrapers()  + per-run email digest at end
04:00 SGT           runDedup()
```

### Cron jobs DELETED

```
✗ 5:00 SGT           runValidationAndDigest
✗ 6:00 SGT           runOccurrenceGeneration
```

### `events.review_status` enum after migration

```
Kept:    null | auto_resolved | needs_review | confirmed
Removed: extraction_fallback | occurrence_picked | audit_flagged
```

The 3 removed values were entry conditions for the post-scrape cron loop.
Without that loop, no code reads them, no code writes them.

### DeepSeek call sites after migration

| Source / module | DeepSeek trigger | Where it runs |
|---|---|---|
| sistic | `event_date_notes` is `isScheduleText` AND `parseMultiSessionNotes` + `parseEventDateExplicit` both fail | inline (existing — unchanged) |
| eventbrite | `daysDiff > 2` AND title/desc has recurring keyword, OR `start_time` is midnight UTC | inline (existing — unchanged) |
| onepa | After detail enrichment, `end_time - start_time > 7 days` | inline (existing — unchanged) |
| Sources that call `extractDateTime` (gbtb, nparks, sportshub, mandai) | `extractDateTime` returns null OR returns incomplete (start_time stays at midnight or original `raw_date_text` was non-empty) | inline (NEW — calls `processAutoFix(source, raw_date_text)` from within the scraper via `applyDateAutoFix`) |
| Sources with structured-API dates (visitsg, nlb, sentosa, esplanade, natgallery, activesg, meetup) | n/a — these scrapers parse dates from typed API fields (`startDate` / `eventDate.startDateTime` / JSON-LD) and never fall through to the cron's autofix path | no inline DeepSeek for date. Adding it would be net-new feature, not migration. Tracked separately if audits surface gaps. |
| Category fix | `categorize()` returns `["others"]` only OR sistic/sportshub-only `["arts"]` | inline buffer in `lib/category/category-fix-buffer.ts`, flushed at batch=20 OR end-of-scrape |
| Price fix (visitsg + mandai) | hardcoded extractor + `tryPricePatterns` both miss | inline (NEW — calls `processPriceAutoFix(source, snippet)` directly) |
| Price fix (other sources) | not yet covered | unchanged |
| Occurrence fallback | `parseOccurrenceText` fails for `is_recurring=true` | inline (NEW — calls DeepSeek single-occurrence inside `generateOccurrences` loop) |

### Audit skill role after migration

```
/sg-today-event-audit pipeline:
  ├─ Phase 1: scrape into shadow DB
  ├─ Phase 2-4: 4-dimension verdict per event
  ├─ Phase 5: report (Markdown under docs/audits/event/)
  └─ Phase 6: human reviews → if scraper bug, raise PR with ADD-only fix

Removed: import-audit-flags.ts (no longer writes audit_flagged into prod)
```

The audit becomes a *pure observer*. No write-back path, no automatic
remediation. Operators read the report and decide what to do.

## Migration phases

### PR 1 — Infrastructure (blocking, no behaviour change)

**Files added:**

- `apps/scraper/src/lib/autofix/inline-autofix.ts` — `applyDateAutoFix(event, source)`
  helper that wraps `processAutoFix(source, raw_date_text)` and applies
  the result to the in-memory event row. Used by all 14 scrapers
  uniformly (replaces the per-source `review_status = "extraction_fallback"`
  flag-and-forget pattern).
- `apps/scraper/src/lib/category/category-fix-buffer.ts` — process-singleton buffer:
  - `enqueueSuspicious(event, source)` — pushes to buffer; if length ≥ 20,
    triggers async `flush()` (does not block caller).
  - `flushAll()` — drains the buffer, called at end of `runFastScrapers` /
    `runSlowScrapers`.
  - Internal: `flush()` extracts up to 20 events, calls
    `callDeepSeekCategory(batch)` (existing batch endpoint), updates
    `events.category` + writes `category_keywords` rows + clears keyword
    cache.
- `apps/scraper/src/lib/run/scrape-session-dedup.ts` — in-memory `Map<string,
  Promise<DeepSeekResponse | null>>` keyed by `${source}:${rawText}`.
  Wraps `callDeepSeek` so 5 parallel events with identical raw_date_text
  share one in-flight promise. Cleared at start of each scrape session.

**Files modified:**

- `apps/scraper/src/lib/category/category-fix.ts` — extract the "find suspicious
  events + send batch + persist + write keywords" core into a pure
  function `processBatch(events, source)` so both the buffer and any
  legacy caller can use it.
- `apps/scraper/src/runner.ts` — `runScraper` wrapper adds a `try / finally`
  that calls `flushCategoryBuffer()` on completion (handles crashes).

**Tests:**

- `tests/lib/inline-autofix.test.ts` — 5 tests covering: no raw_date_text →
  no-op, DeepSeek confidence < 70 → keep needs_review, ≥ 70 → apply +
  rule saved, throttle integrates correctly, dedup hits.
- `tests/lib/category-fix-buffer.test.ts` — 6 tests: enqueue increments;
  20 triggers flush; flushAll empties; flush during in-flight; flush on
  empty buffer is no-op; concurrent enqueues are safe.
- `tests/lib/scrape-session-dedup.test.ts` — 4 tests: identical rawText
  shares promise; different rawText fires two calls; reset clears map;
  promise rejection doesn't poison subsequent calls.

**Acceptance:** all 1752 existing tests still pass. New helper modules
imported but not yet wired into source scrapers.

---

### PR 2 — Migration script + audit decoupling

**Files added:**

- `apps/scraper/scripts/migrate-residual-flags.ts` — one-shot script:
  1. SELECT events WHERE `review_status IN ('extraction_fallback',
     'occurrence_picked', 'audit_flagged')`.
  2. For each, run `processAutoFix(source, raw_date_text)` (with throttle).
  3. On confidence ≥ 70: apply fix + clear `review_status` to NULL.
  4. On confidence < 70: clear `review_status` to NULL anyway (the next
     scrape will re-encounter the issue and re-trigger inline autofix).
  5. Print summary: `total / fixed / cleared / failed`.

**Files removed:**

- `apps/scraper/src/scripts/import-audit-flags.ts` — no longer needed.

**Files modified:**

- `.agents/skills/sg-today/sg-today-event-audit/SKILL.md` — remove
  Strategy 3 / `import-audit-flags.ts` mentions; reframe audit as
  pure-observer (Phase 6 = human review, no write-back).
- `apps/web/app/admin/review/page.tsx` (if present) — remove
  `audit_flagged` from review filter.

**Tests:**

- `tests/scripts/migrate-residual-flags.test.ts` — verifies script
  correctly clears flags + applies fixes (mock supabase + mock DeepSeek).

**Manual step (one-time, run by operator):**

```bash
cd apps/scraper && pnpm tsx scripts/migrate-residual-flags.ts
```

**Acceptance:** prod DB has zero rows with `review_status IN
('extraction_fallback', 'occurrence_picked', 'audit_flagged')`. Audit
skill no longer references write-back paths.

---

### PR 3 — Migrate nparks to inline autofix

**Scope correction (2026-05-03):** the original plan grouped
**visitsg, nparks, nlb, sentosa** as "4 simple sources" assuming all
four shared the `review_status = "extraction_fallback"` flag-and-forget
pattern. A direct read of the source files (in the PR 3 prep session)
showed only nparks does. The other three are documented below as
"sources NOT migrated in PR 3" — future readers should not reopen this
without auditing real date-accuracy gaps for those sources.

#### Sources NOT migrated in PR 3 (reasoning)

| Source | Why no migration |
|--------|------------------|
| visitsg (`stb.ts`) | `raw_date_text: null` always; date comes from STB API `eventStartDate` + JSON-LD enrichment in `enrichFromVenueJsonLd`. Never calls `extractDateTime`. No flag-and-forget pattern to replace. Adding inline DeepSeek would be **net-new feature**, not migration. |
| nlb (`nlb.ts`) | `raw_date_text` is the API's `startDateTime` ISO string — already structured. Date comes from NLB API directly. Never calls `extractDateTime`. Inline DeepSeek would re-parse a well-formed ISO into the same ISO. |
| sentosa (`sentosa.ts`) | `raw_date_text` not set (undefined). Date comes from Sentosa API `parseSentosaDate(ev.startDate)`. Never calls `extractDateTime`. No flag-and-forget pattern. |

If a future audit shows date-accuracy gaps for any of these three,
the right fix is **per-source defensive inline DeepSeek** with a
trigger that matches the actual failure mode (e.g. visitsg's STB-API
returns malformed date → fallback to description prose extraction →
inline DeepSeek). Track that as separate work, not under this plan's
"PR 3" line item.

#### Migration of nparks

Replace the `review_status = "extraction_fallback"` flag-and-forget
pattern in `apps/scraper/src/sources/nparks.ts`:

```ts
// before
const extracted = await extractDateTime(event.raw_date_text, "nparks");
const fromPipeline = extracted ? scheduleToISO(extracted) : null;
if (fromPipeline && extracted?.start) {
  [event.start_time, event.end_time] = [fromPipeline[0], fromPipeline[1]];
} else {
  event.review_status = "extraction_fallback";
}

// after
const extracted = await extractDateTime(event.raw_date_text, "nparks");
const fromPipeline = extracted ? scheduleToISO(extracted) : null;
if (fromPipeline && extracted?.start) {
  [event.start_time, event.end_time] = [fromPipeline[0], fromPipeline[1]];
} else {
  await applyDateAutoFix(event, "nparks");
  // applyDateAutoFix internally:
  //   - dedup-checks scrape-session map
  //   - calls processAutoFix → DeepSeek (throttled)
  //   - on success: applies start_time / end_time, sets review_status="auto_resolved"
  //   - on failure (low confidence, deepseekResponse !== null): sets review_status="needs_review"
  //   - on SKIP_DEEPSEEK / no API key (deepseekResponse === null): no-op (review_status stays null)
  //   - records DeepSeek stats counter
}
```

The `if (!event.raw_date_text)` early-flag branch becomes a clean
`continue` — without raw text there's nothing to feed DeepSeek and
nothing for the cron to ever fix; leave `review_status` null so the
event is invisible to the deprecated cron query (it's already going to
be deleted in PR 6c anyway).

**Tests:**

- Update `tests/sources/nparks.test.ts` "flags review_status='extraction_fallback' when extractDateTime returns null" — now it asserts `applyDateAutoFix` is called.
- Add path tests covering: confident DeepSeek answer, low-confidence answer, DeepSeek short-circuit (`deepseekResponse=null`).
- Existing "leaves review_status null when extractDateTime pipeline succeeds" stays.

**Acceptance:** running `audit-local.sh --source nparks --with-deepseek`
shows the same accuracy as today's full pipeline. Cron is still enabled
but processes 0 nparks events (no nparks event is written with
`extraction_fallback` anymore).

#### Known issue — dedup-map clear is wired in PR 5 (R7)

PR 3 is the first PR to actually populate
`apps/scraper/src/lib/run/scrape-session-dedup.ts`'s module-scoped map
(via `applyDateAutoFix → dedupedDeepSeekCall`). Per Decisions log
Q3 (row 9 below), dedup scope is *per scrape-group invocation* — i.e.
`clearScrapeSessionDedup()` should be called at the top of
`runFastScrapers` / `runSlowScrapers` in `apps/scraper/src/index.ts`.

That orchestrator wiring was not assigned to any specific PR in the
original draft of this plan. **It now belongs to PR 5** (see the PR 5
checklist below — `runFastScrapers` / `runSlowScrapers` already get
modified there to call `flushCategoryBuffer()`, so adding the
`clearScrapeSessionDedup()` call alongside is the cheapest landing
spot).

Until PR 5 ships, PR 3 leaves dedup state accumulating across cron
ticks (00:00 / 12:00 SGT for fast, 03:00 SGT for slow). Two consequences:

1. Memory growth bounded by the count of distinct
   `(source, raw_date_text)` tuples — small in practice (NParks's
   date format vocabulary is finite).
2. **Failed promise caching:** a transient DeepSeek timeout / 429 in
   tick 1 caches a `null` result for that `raw_date_text`; subsequent
   ticks with the same text return the cached null without retrying.
   Events with that specific raw text stay unfixed until either the
   process restarts (CI / deploy) or PR 5 ships.

This is acceptable for the 1–2 day window between PR 3 and PR 5
because: (a) the audit baseline isn't measured against intermediate
states, (b) `processAutoFix`'s per-call retry-on-429 (2 retries) still
fires inside the cached promise, (c) the impact is bounded to events
sharing the failing text.

---

### PR 4 — Migrate gbtb + sportshub to inline autofix

**Scope correction (2026-05-03):** the original plan grouped
**gbtb, natgallery, esplanade, sportshub** as "4 HTML+JSON-LD sources"
assuming all four shared the `extraction_fallback` flag-and-forget
pattern. A direct read of the source files (in the PR 4 prep session)
showed only gbtb and sportshub do. The other two are documented below
as "sources NOT migrated in PR 4" — same reasoning as PR 3's
visitsg/nlb/sentosa block.

#### Sources NOT migrated in PR 4 (reasoning)

| Source | Why no migration |
|--------|------------------|
| natgallery (`national-gallery.ts`) | Date comes from JSON-LD `ev.startDate` / `ev.endDate`. `raw_date_text` is set to `ev.startDate` (an ISO string). Never calls `extractDateTime`. `applyWhenProse` may overwrite raw_date_text + start_time when JSON-LD looks like a placeholder, but uses `parseOccurrenceText`, not the autofix pipeline. No flag-and-forget pattern to replace. |
| esplanade (`esplanade.ts`) | Date comes from JSON-LD `ev.startDate` / `ev.endDate`. `raw_date_text: ev.startDate ?? null`. Never calls `extractDateTime`. No flag-and-forget pattern. |

If a future audit shows date-accuracy gaps for either of these,
follow the same per-source defensive playbook as the PR 3 note for
visitsg/nlb/sentosa — track separately, not under this plan's "PR 4"
line item.

#### Migration of gbtb

`apps/scraper/src/sources/gardens-by-the-bay.ts` builds events inside
a per-card loop. The `else` branch at lines ~131-142 sets
`extractionFallback = true` when `extractDateTime` returns null, then
the constructed event includes
`review_status: extractionFallback ? "extraction_fallback" : null` at
line 179. Migration:

```ts
// before — inside per-card loop
} else {
  resolvedStartTime = detailed.start;
  resolvedEndTime = detailed.end;
  extractionFallback = true;
}
// later, when constructing event
review_status: extractionFallback ? "extraction_fallback" : null,

// after — drop the boolean and the construct field
} else {
  resolvedStartTime = detailed.start;
  resolvedEndTime = detailed.end;
}
// build event WITHOUT review_status
const event: EventInsert = { ... };
// inside the same loop iteration, AFTER constructing event:
if (fellBackToParseDateRange) await applyDateAutoFix(event, "gbtb");
inserts.push(event);
```

The "until X" branch (lines 113-130) never goes through extractDateTime
and never set `extractionFallback`, so it stays unchanged.

#### Migration of sportshub

`apps/scraper/src/sources/sports-hub.ts` lines 184-196 — same shape as
nparks's PR 3 migration (post-loop review of every event):

```ts
// after
for (const event of inserts) {
  if (!event.raw_date_text) continue;
  const extracted = await extractDateTime(event.raw_date_text, "sportshub");
  const fromPipeline = extracted ? scheduleToISO(extracted) : null;
  if (fromPipeline && extracted?.start) {
    [event.start_time, event.end_time] = [fromPipeline[0], fromPipeline[1]];
  } else {
    await applyDateAutoFix(event, "sportshub");
  }
}
```

The detail-page enrichment loop at sportshub.ts:222 (price + 4-strategy
time enrichment) runs AFTER this and remains unchanged. The plan
originally hinted at a "Strategy 5 = inline DeepSeek inside the
detail-page loop" — that's a separate scope expansion (would address
events whose JSON-LD start_time stays at midnight UTC even after the
4 strategies). Not in PR 4; track as a follow-up if the audit shows
sportshub time-accuracy regressions.

**Tests** (per source):

- Update existing `extraction_fallback` assertion tests to assert
  `applyDateAutoFix` is called with the right args.
- Add path tests: confident DeepSeek answer mutates start_time +
  end_time + sets `auto_resolved`; pipeline-success skips the call;
  no-raw-text skips the call.

**Acceptance:** running `audit-local.sh --source gbtb,sportshub
--with-deepseek` lands within ±0.5% of today's accuracy. Cron is still
enabled but processes 0 gbtb / sportshub events (no source writes
`extraction_fallback` anymore).

**R7 reminder:** PR 4 keeps adding callers of the dedup map (gbtb's
event-card loop runs sequentially; sportshub's post-loop runs
sequentially). The dedup-clear wiring is still PR 5's responsibility
— see PR 3's "Known issue" subsection for the rationale and PR 5's
Files modified list for the actual wiring.

---

### PR 5 — R7 closure + category buffer wiring

**Scope correction (2026-05-03):** the original plan listed
**mandai, activesg, meetup** as the three sources to migrate in PR 5.
A direct read of these source files (in the PR 5 prep session) showed
**none of them have a `extraction_fallback` flag-and-forget pattern**:

| Source | Status |
|--------|--------|
| mandai (`mandai.ts`) | Uses `parseMandaiDateLabels` (custom parser). When that parser returns null, the scraper does `continue` and **drops** the event. There is no flag-and-forget pattern to migrate. Replacing `continue` with `applyDateAutoFix` would be **net-new feature** (recovers events the current code silently drops); not in PR 5's scope. |
| activesg (`activesg.ts`) | The entire scraper is a stub — HubSpot CSRF blocks direct fetches; populated manually via the agent-browser workflow. Returns 0 events in CI. No code path to migrate. |
| meetup (`meetup.ts`) | Uses Meetup GraphQL API field `node.dateTime` directly. No `extractDateTime` call, no fallback path. The plan's claim that "DeepSeek call probably fires often there" was speculative and untrue today. |

If a future audit shows date-accuracy gaps for any of these, follow
the per-source defensive playbook (per-source PR with audit-driven
trigger), not this plan's "PR 5" line item.

**What PR 5 actually does** — the two wiring items the plan
unambiguously requires:

#### Item 1 — R7 closure: dedup-clear wiring

Per the R7 row in [Risks Accepted](#risks-accepted) and PR 3's "Known
issue" subsection, PR 5 closes the dedup-map-not-cleared gap by adding
`clearScrapeSessionDedup()` at the top of `runFastScrapers` and
`runSlowScrapers`. This makes the "per scrape-group invocation"
semantic from Decisions Q3 actually hold.

To make this testable without firing the top-level `cron.schedule(...)`
block in `apps/scraper/src/index.ts`, this PR also extracts
`runFastScrapers` and `runSlowScrapers` into a new
`apps/scraper/src/lib/run/orchestrator.ts` module (pure refactor; index.ts
becomes a thin import-and-schedule wrapper). The audit pipeline already
follows this "import lib modules instead of index.ts" pattern.

#### Item 2 — Category buffer wiring

After `categorize()` runs in `apps/scraper/src/lib/store/upsert.ts`, if the
event's computed category is "suspicious" (only "others", or
sistic/sportshub-only "arts"), enqueue it to the
`category-fix-buffer.ts` buffer (PR 1 infra). The orchestrator drains
the buffer at end of scrape via `flushAll()`.

The supabase `upsert(...)` call gains a `.select(...)` chain so the
returned rows carry their DB IDs (the buffer's `processBatch` updates
events by ID). `isSuspiciousCategory(category, source)` is extracted
from the inline filter in `category-fix.ts:runCategoryFix` and exported
so both call sites use the same predicate.

**Files modified:**

- `apps/scraper/src/lib/run/orchestrator.ts` (new) — `runFastScrapers` /
  `runSlowScrapers` extracted from `index.ts`, plus the two wiring
  calls (`clearScrapeSessionDedup` at top, `flushAll` at end).
- `apps/scraper/src/index.ts` — `import { runFastScrapers,
  runSlowScrapers } from "./lib/run/orchestrator.js"`. Body shrinks.
- `apps/scraper/src/lib/store/upsert.ts` — `.select(...)` on the upsert
  chain; loop returned rows; call `enqueueSuspicious` for each
  suspicious event.
- `apps/scraper/src/lib/category/category-fix.ts` — extract and export
  `isSuspiciousCategory(category, source)`. Reuse it inside
  `runCategoryFix`'s filter so both call sites stay in sync.

**Tests:**

- New `tests/lib/orchestrator.test.ts` — assert `clearScrapeSessionDedup`
  is called BEFORE any source scraper runs and `flushAll` is called
  AFTER all scrapers complete (regression test for R7).
- Existing `tests/lib/upsert.test.ts` — supabase mock chain extended
  to support `upsert(...).select(...)`. Add tests for "calls
  enqueueSuspicious when category is ['others'] only" and "skips
  enqueueSuspicious for healthy categories".
- Existing `tests/lib/category-fix.test.ts` — add unit test for
  `isSuspiciousCategory` covering both signals + the "free-only" edge.

**Acceptance:**
- `grep -rn "clearScrapeSessionDedup(" apps/scraper/src/` shows the two
  orchestrator call sites + the export — i.e. ≥ 3 lines, with the call
  sites in `lib/run/orchestrator.ts`.
- Category fixes now happen inline during scrape (sub-batches via
  buffer); no reliance on the 5:00 cron for category. The 5:00 cron's
  `runCategoryFixStep` continues to run until PR 6c removes it but
  finds zero suspicious events on a fresh scrape.

---

### PR 6a — Inline price autofix (visitsg + mandai)

Move price autofix from cron into the scraper.

```ts
// in source scraper, where it currently saves raw_price_text
if (!hardcodedExtracted && !rulesHit) {
  // before: event.raw_price_text = snippet;
  // after:
  await applyPriceAutoFix(event, source, snippet);
}
```

`applyPriceAutoFix` wraps `processPriceAutoFix` (existing) — calls
`callDeepSeekPrice` (throttled), persists `price_patterns` row, applies
price+currency+is_free to event in-memory before upsert.

**Files modified:**

- `apps/scraper/src/sources/stb.ts` (visitsg) — `enrichPriceFromPatterns`
  replaces the `ev.raw_price_text = prose` line with
  `await applyPriceAutoFix(ev, "visitsg", prose)`.
- `apps/scraper/src/sources/mandai.ts` — same shape at the equivalent
  for-loop tail.
- `apps/scraper/src/lib/autofix/inline-autofix.ts` — adds `applyPriceAutoFix`
  wrapper. Dedup key is namespaced as `price:${source}` to avoid any
  theoretical key collision with the date dedup map (the same
  `dedupedDeepSeekCall` map services both date and price). Internal
  call to `processPriceAutoFix` still receives the bare source name.

**Cron status after this PR:** 5:00 cron's `runPriceFixStep` is now a
no-op for visitsg + mandai (the only sources that write
`raw_price_text`), but stays scheduled. Date + category + occurrence
crons still run. Residual `raw_price_text` rows from before this PR
will continue to drain through the cron until PR 6c removes the cron;
no operator step required.

**Acceptance:** `audit-local.sh --source visitsg,mandai --with-deepseek`
shows price corrections happen during scrape (not at 5:00). Existing
tests stay green; new applyPriceAutoFix tests in
`tests/lib/inline-autofix.test.ts` cover the same five paths as
applyDateAutoFix (confident → mutation, low-conf → no-op,
short-circuit → no-op, dedup, isFree-only).

---

### PR 6b — Inline occurrence fallback

Move single-occurrence DeepSeek into `lib/store/upsert.ts:upsertOccurrences`:

```ts
// before
const occurrences = await parseOccurrenceText(text);
if (!occurrences || occurrences.length === 0) {
  // event saved with is_recurring=true but no occurrences → cron picks up
}

// after
const occurrences = await parseOccurrenceText(text);
if (!occurrences || occurrences.length === 0) {
  const ds = await callDeepSeek(source, text);
  if (ds && ds.confidence >= 70) {
    // build single-occurrence row + insert
  }
}
```

**Files modified:**

- `apps/scraper/src/lib/autofix/inline-autofix.ts` — adds `applyOccurrenceAutoFix(event, source)`.
  Calls `callDeepSeek` directly via `dedupedDeepSeekCall` with an
  `occurrence:${source}` namespace prefix (separate from date and
  price namespaces). Threshold ≥ 80 (stricter than date's RESOLVE=70
  per Decisions Q3 — a wrong single occurrence is more visible to
  users than a wrong start_time on the parent row).
- `apps/scraper/src/lib/store/upsert.ts` — pre-`supabase.upsert(...)` loop
  iterates the input events; for any `is_recurring=true` event with
  empty `_pendingOccurrences` and a non-null `raw_date_text`, calls
  `applyOccurrenceAutoFix(ev, ev.source)`. The helper mutates
  `_pendingOccurrences` in place; the scraper's existing post-
  `upsertEvents` loop (which iterates `_pendingOccurrences` and calls
  `upsertOccurrences(event_id, pending)`) sees the mutation through
  the shared array reference.
- `apps/scraper/src/audit.ts` — drop the `runOccurrenceGenerationCron`
  call; the inline path makes it redundant.

**Files deleted:**

- `apps/scraper/src/lib/occurrence-cron.ts`

**Cron deletion:**

- `apps/scraper/src/index.ts` — remove 6:00 SGT
  `runOccurrenceGeneration` schedule + the function itself + the
  `runOnce` mode chain entry.

**Acceptance:** 6:00 cron job removed from `cron mode` output.
`runOnce` mode no longer calls `runOccurrenceGeneration`. Recurring
events without parseable text still get a single-occurrence row from
DeepSeek during scrape via `applyOccurrenceAutoFix`. The eventbrite
`occurrence_picked` write stays as-is — it's an input to the 5:00
`runValidationAndAutoFix` cron (not the deleted 6:00 one), so PR 6c
will retire it together with the rest of the 5:00 cron.

---

### PR 6c — Delete date/category cron + reshape email digest

**Cron deletion:**

- `apps/scraper/src/index.ts` — remove 5:00 SGT
  `runValidationAndDigest` schedule.
- `runValidationAndDigest`, `runValidationAndAutoFix`,
  `runCategoryFixStep`, `runPriceFixStep` function bodies: removed.
- `lib/autofix/auto-fix.ts:processAutoFix` stays (called by `applyDateAutoFix`
  from PR 1).
- `lib/category/category-fix.ts:processBatch` stays (called by category buffer's
  flush from PR 5).
- `lib/price/price-auto-fix.ts:processPriceAutoFix` stays (called by
  `applyPriceAutoFix` from PR 6a).

**Email digest reshape (the trigger reschedule):**

- `runFastScrapers` and `runSlowScrapers` each end with their own
  `sendScrapeDigest(...)` call (Q3 = a, Q4 = a, 3 emails/day total).
- DeepSeek stats `getStats()` snapshot + `resetStats()` happens at end
  of each scraper-group run (`runFastScrapers` reports fast-only stats,
  `runSlowScrapers` reports slow-only).

**Files modified:**

- `apps/scraper/src/index.ts` — major surgery (remove cron, add per-run
  digest send)
- `apps/scraper/src/lib/digest/email.ts` — subject line says "Fast scrape" /
  "Slow scrape" instead of generic "Scrape"
- `.github/workflows/scraper.yml` — if cron expressions reference 5:00 /
  6:00, remove those jobs
- `CLAUDE.md` — rewrite Cron schedule + DeepSeek subsystem sections
- `docs/scraper-workflow.md` — delete sections describing 5:00 / 6:00
  cron, simplify the pipeline diagram

**Acceptance:**

- `git grep -i 'review_status.*extraction_fallback'` returns nothing
- `git grep -i 'review_status.*audit_flagged'` returns nothing
- `git grep -i 'review_status.*occurrence_picked'` returns nothing
- `git grep -i 'cron.schedule' apps/scraper/src/` shows only 3 jobs
  (fast / slow / dedup) — was 5
- Production DB has zero events with the removed status values
- DeepSeek call counts in audit reports match baseline within ±10%
- Email cadence: 3 emails per day (fast 00:00 + fast 12:00 + slow 03:00)
  in cron mode; 2 emails per `runOnce` invocation in CI mode

---

## Decisions log

| # | Question | Decision | Reasoning |
|---|----------|----------|-----------|
| 1 | Existing rows with deprecated `review_status` | (a) Migration script clears them once | Cleaner than gradual decay; reproducible |
| 2 | Slow scraper latency from inline DeepSeek (R2) | Keep parallel scrape concurrency; let throttle queue serialize DeepSeek requests | Throttle is a single shared gate; parallelism elsewhere is fine |
| 3 | Email digest cadence | (a) One email per scraper-group run (fast×2 + slow×1 = 3/day) | Each run reports its own activity; no reliance on a separate cron |
| 4 | Same raw_date_text in parallel scrape (R5) | (c) In-memory dedup map per scrape session | ~50 lines, preserves parallelism, avoids redundant DeepSeek calls |
| 5 | Audit findings → fixes | Drop the write-back path entirely; audit is pure observer | Cleaner concept; humans review reports and raise PRs |
| 6 | Migration strategy | Path B incremental (8 PRs after Q6 split) | Safer than big-bang; each PR is TDD-able; cron stays alive until PR 6c |
| 7 | Helper naming (Q1) | (a) `applyDateAutoFix` / `applyPriceAutoFix` | Verb-first, intent obvious at call site |
| 8 | Category buffer module (Q2) | (a) `lib/category/category-fix-buffer.ts` separate file | Single responsibility — buffer concerns ≠ DeepSeek-call concerns |
| 9 | Dedup map scope (Q3) | (a) Per `runFastScrapers` / `runSlowScrapers` invocation | Sources within the same group can share dedup of repeated raw_date_text |
| 10 | CI email cadence (Q4) | (a) 1 email per scraper-group, same as cron mode | Symmetric with prod cron behaviour |
| 11 | Migration script execution (Q5) | (a) Operator runs manually after PR 2 merges | One-shot operation needing prod service-role key |
| 12 | PR 6 split (Q6) | (b) Split into 6a (price) / 6b (occurrence) / 6c (cron deletion + email) | Each independently revertable; avoids "cron deleted but email not yet rehoused" mid-state |

## Risks accepted

| ID | Risk | Mitigation |
|----|------|------------|
| R1 | DeepSeek down → events stay broken until next scrape | Throttle's exp-backoff retry + the "next scrape will re-trigger" pattern |
| R2 | Slow scraper +110s wall time | Acceptable; slow scrape is daily, currently ~10 min, becomes ~12 min |
| R3 | Crash mid-scrape loses category buffer | `runScraper` wrapper flushes in `try/finally`; `process.beforeExit` hook for ungraceful exits |
| R4 | Existing flag rows | Migration script (PR 2) |
| R5 | Same raw_date_text causing duplicate DeepSeek calls under parallelism | In-memory dedup map (`scrape-session-dedup.ts`) — promise sharing |
| R6 | DeepSeek stats reset timing changes | Stats now reset at end of each scraper-group run (not daily); audit pipeline still uses dumpStats so comparison reports unaffected |
| R7 | Dedup map (`scrape-session-dedup.ts`) accumulates across cron ticks between PR 3 and PR 5 — failed DeepSeek promises get cached without retry | PR 5 wires `clearScrapeSessionDedup()` into `runFastScrapers` / `runSlowScrapers` orchestrators (see PR 5 checklist). Bounded impact in the meantime: small memory footprint (~100 entries × ~1KB) and per-promise retries already happen inside `processAutoFix` before the result is cached. Documented in PR 3's "Known issue" section. |

## Test strategy

- **Unit tests**: every new helper module gets full TDD coverage.
- **Source-level tests**: each migrated source gets 2 new tests asserting
  inline DeepSeek call paths.
- **Integration check**: `audit-local.sh --with-deepseek` after each PR;
  compare report against baseline. Acceptance bar: composite accuracy
  within ±0.5% of pre-migration baseline.
- **Existing test count**: must stay ≥ 1752 (no regressions). Each PR
  expected to add 5–15 new tests.

## Rollout sequence

```
Day 1   PR 1   Infrastructure                          (5h work, 0 risk)
Day 2   PR 2   Migration + audit decoupling            (4h work, 1 manual step)
Day 3   PR 3   nparks inline migration                 (3h work; visitsg / nlb / sentosa documented as no-op — see PR 3 section)
Day 4   PR 4   gbtb + sportshub inline migration       (4h work; natgallery / esplanade documented as no-op — see PR 4 section)
Day 5   PR 5   R7 closure + category buffer wiring     (5h work; mandai/activesg/meetup documented as no-op — see PR 5 section)
Day 6   PR 6a  Inline price (visitsg + mandai)         (3h work)
Day 6   PR 6b  Inline occurrence + delete 6:00 cron    (3h work)
Day 7   PR 6c  Delete 5:00 cron + email reshape        (4h work + audit verification)
Day 8   Buffer day; full audit comparison; merge to main
```

## Out of scope (parking lot)

These are tempting but should NOT be conflated with this work:

- Refactoring `Promise.all(batch=5)` in sistic to be smaller
- Changing DeepSeek model from v4-flash to something else
- Adding a Slack / PagerDuty alert when DeepSeek RPM spikes
- Rewriting the audit verifier subagents
- Migrating price extraction beyond visitsg + mandai (separate work)
- Adding inline DeepSeek for visitsg / nlb / sentosa / natgallery /
  esplanade (their dates come from structured API fields / JSON-LD; no
  flag-and-forget exists today). Track in a follow-up if audit
  accuracy gaps emerge for those sources specifically.
- Sportshub "Strategy 5" inline DeepSeek inside the detail-page time
  enrichment loop. The PR 4 migration only covers the existing
  `extraction_fallback` write at the post-scrape loop; the detail-page
  loop's 4 time-enrichment strategies stay as-is. Add a 5th strategy
  only if the audit shows sportshub time-accuracy regressions.
- Mandai's `parseMandaiDateLabels`-returns-null path. Today the scraper
  `continue`s and drops the event; replacing that with
  `applyDateAutoFix` would recover events that DeepSeek can date. That
  is net-new feature work (changes which events make it into prod),
  not migration; track separately if the audit shows mandai card-drop
  rates worth recovering.

## Resolved questions (answered 2026-05-03)

All six pre-PR-1 questions resolved by user; details captured in
"Decisions log" rows 7–12 above. Summary:

| # | Question | Resolved |
|---|----------|----------|
| Q1 | Helper naming | `applyDateAutoFix` / `applyPriceAutoFix` |
| Q2 | Category buffer module location | Separate `lib/category/category-fix-buffer.ts` |
| Q3 | Dedup map scope | Per scrape-group invocation |
| Q4 | CI email cadence | 1 email per scraper-group (same as cron) |
| Q5 | Migration script execution | Operator runs manually after PR 2 |
| Q6 | PR 6 split | Yes — 6a / 6b / 6c |

---

*This plan is the source of truth for the migration. Update this doc
in-place if any decision changes during implementation; do not let code
drift from the plan silently.*
