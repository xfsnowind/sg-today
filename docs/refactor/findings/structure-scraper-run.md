# Structure findings: scraper run, storage, health, and digest

Slice: `apps/scraper/src/{index,runner,dedup,audit}.ts`, `src/scripts/*.ts`, and 26 files in `src/lib/` (run plumbing, upsert, cleanup, health signals, digest). It also owns the layout of the whole flat `src/lib/` directory (74 files plus `handlers/`).

Metrics, from `functions.tsv` and `files.tsv` filtered to the slice: 36 files, 7,109 lines, 189 functions. One file is over 500 lines (`lib/email.ts`, 2,494 lines, 81 functions). 11 functions are over 80 lines and 7 of them are in `email.ts`. 8 functions have more than 25 branches. None has more than 5 parameters. The deepest nesting is 7 (`scripts/audit-rules.ts:main`, frozen under PIPE-13, P8 decides), then 5 (`dedup`).

The three structural problems that matter most:

1. The HTML digest is built by re-parsing the text digest. `renderHtml` matches heading strings, deletes text blocks by prefix, and regex-colours the remaining lines, while a second set of functions rebuilds the same lists from the raw stats as tables. Health is classified three separate times. The fix is one typed report model rendered twice (SRUN-01, SRUN-02).
2. Seven per-run stores live in module-level variables. Each has its own reset point (start of run, at drain, after send, never), and three entry points (`runScrapers`, `--source`, `audit.ts`) each clear a different subset. One explicit run context with one lifecycle replaces them (SRUN-03).
3. The two biggest write paths mix pure decisions with IO, and both have a failure that silently corrupts data. `upsertEvents` ignores the stored-row read error, which turns off every no-clobber fallback. `dedup` revives every duplicate before it reads, so a failed read leaves all former duplicates on the site (SRUN-04, SRUN-05).

### SRUN-01 Build the digest once as a typed report, render text and HTML from it
- kind: mixed-responsibility
- where: apps/scraper/src/lib/email.ts:61-171 (`ScrapeDigest`), :177-264 (date, category, price text), :521-675 (`renderDeepSeekSection`), :1180-1241 (`computeHighlights`), :1663-1713 (`stripTabulatedBlocks`), :1764-2137 (`renderTables`), :2139-2345 (`renderHtml`), :2347-2494 (`sendScrapeDigest`)
- now: the text renderers emit strings, and the HTML part is derived from those strings. `renderHtml` receives the text `sections: string[]`, skips the banner and "AT A GLANCE" by prefix (:2221-2224), deletes promoted list bodies by matching 6 heading prefixes and 5 regexes (`stripTabulatedBlocks`, :1665-1681), picks each section's tables by substring on the heading (`tablesFor`, :2209-2218), and colours what remains with 20 regex passes (`highlightBody`, :1355-1539). Meanwhile `renderTables` (374 lines, 32 branches) rebuilds the same lists from the raw stats. So every list is derived twice from `DeepSeekStats`, and the two derivations already disagree.
  - The token rows are flattened and sorted twice (:490-495 and :1894-1898). Batch members are expanded twice (:354-381 and :2100-2109). Cache totals are summed in three places (:583-589, :628-634 and :2362-2367). The attempts and escalation marker is decided twice (:317-318 and :1879-1884).
  - Outcome colouring differs. The table marks `truncated` red (:1863). The text highlighter's verdict regex (:1442-1444) has no `truncated`, so the same call renders uncoloured. Measured with a stubbed `fetch` on one digest.
  - The text body prints "Price (N calls) by source:" twice (the `perKind` loop at :598-610 and again at :662-667) and the category batch count twice (:614-619 and :652-660). Measured: 2 and 2 occurrences in one text body. `stripTabulatedBlocks` hides both duplicates from the HTML part, which is why nobody saw them.
  - Renaming a text heading silently changes the HTML. The comment at :1656-1660 accepts this ("a heading rename makes the HTML show a duplicate").
  - `sendScrapeDigest` (148 lines, 31 branches) reads env, renders the health section to decide `hasContent`, builds the subject, assembles text sections in a fixed order, renders HTML, and posts to Resend.
- target shape: three layers, each in its own file under `lib/digest/` (see the target layout).
  - `lib/digest/report.ts`: `buildDigestReport(digest: ScrapeDigest, opts: { runLabel: string }): DigestReport`. This is pure, and it is the only place that aggregates.
  - `lib/digest/render-text.ts`: `renderText(r: DigestReport, now: Date): string`. Each section renderer splits into `xCounters(section): string[]` and `xLists(section): string[]`, and the text part is counters followed by lists.
  - `lib/digest/render-html.ts`: `renderHtml(r: DigestReport, subject: string, now: Date): string`. Each section is a `<pre>` of `highlightBody(esc(counters.join("\n")))` plus `renderTable` calls over the report rows. `stripTabulatedBlocks`, `tablesFor` and the `sections` loop are deleted. `highlightBody` stays, because it still colours the counter lines and the health block, and its escape-first order is a security property.
  - `lib/digest/send.ts`: `readDigestEnv(env): { apiKey: string, to: string, from: string } | { skip: string }` parses the environment at the boundary. `sendScrapeDigest(digest, runLabel)` keeps its signature. It builds the report, returns early when `!report.hasContent`, renders the subject, text and HTML, and posts.
  - The model:

```ts
export interface DigestReport {
  hasContent: boolean
  subject: { label: string, escalated: boolean, totalProcessed: number, autoFixed: number, needsReview: number, deepseekCalls: number }
  glance: DigestHighlights            // today's type, unchanged
  health: HealthReport | null         // SRUN-02
  releases: UpcomingRelease[]
  date: {
    autoResolved: AutoResolvedItem[]
    needsReview: NeedsReviewItem[]
    rulesSaved: number
    activeRules: { count: number, sources: number } | null
    reviewUrl: string | null          // set only when needsReview is non-empty
  }
  category: { fixed: CategoryFixItem[], rulesSaved: number }
  price: { fixed: PriceFixItem[], rulesSaved: number }
  deepseek: DeepSeekReport | null     // null when no calls and no cache hits
  ruleSaveFailures: RuleSaveFailure[]
}

export interface DeepSeekReport {
  totalCalls: number
  billed: { requests: number, escalations: number, retries: number } | null
  timedOut: { calls: number, requests: number } | null
  tokens: { prompt: number, completion: number, total: number, reasoning?: number } | null
  calls: Array<DeepSeekCallRecord & { verdict: "ok" | "bad", extra: { kind: "escalated" } | { kind: "retried", attempts: number } | null }>
  unaccounted: DeepSeekCallRecord[]
  tokenRows: Array<{ source: string, kind: string, calls: number, total: number, prompt: number, completion: number }>
  cacheRows: Array<{ cache: "date" | "category", source: string, hits: number, viaTitle: number | null }>
  cacheHitsSaved: number
  callCountRows: Array<{ kind: "date" | "occurrence" | "learn" | "price" | "category", source: string, calls: number }>
  categoryBatches: { batches: number, events: number } | null
  learn: { saved: number, outcomes: LearnOutcome[] }
  batchRows: Array<{ batch: number, outcome: string, source: string, title: string, sourceId: string }>
}
```

  - `verdict` is decided once, from one outcome table that includes `truncated`. Both renderers read it.
- steps:
  1. Add `tests/lib/email-golden.test.ts`. It drives `sendScrapeDigest` with a stubbed `fetch` over four fixture digests (silent run that sends nothing, cache-only run, healthy run with calls, escalated health) and pins `text` and `html` with `toMatchFileSnapshot`.
  2. Add `buildDigestReport` and make `computeHighlights`, `renderDeepSeekSection` and `renderTables` read the report rows instead of re-aggregating `DeepSeekStats`. Goldens unchanged.
  3. Split each text section renderer into counters and lists. Make `renderHtml` take the report and render counters plus tables per section. Delete `stripTabulatedBlocks` and `tablesFor`. The HTML golden should be unchanged. Any whitespace difference is reviewed and committed as its own golden update.
  4. Move `readDigestEnv` and the Resend post into `send.ts` and the renderers into their files. Re-point the test imports of `renderDigestTime` and `unaccountedPaidCalls`, then delete the re-exports.
  5. Deliberate spec change, its own commit: drop the second "Price (N calls) by source" block and the second category batch block from the text. Update the goldens and `email-call-count-table.test.ts`.
- pinned by: 10 test files with 4,477 lines that drive `sendScrapeDigest` with a stubbed `fetch` (`tests/lib/email*.test.ts`). They assert behaviour, not internals. The golden test in step 1 must land first, because no current test pins the whole HTML body.
- depends on: SRUN-02 (the health part of the model). PIPE-14 proposed "split email.ts". This finding replaces that split with named pieces.
- size: about 300 lines removed (strip and tables-for logic, duplicate aggregation, duplicate classification), about 2,000 moved / 6 new files, 10 test files re-pointed
- risk: medium. Text output is byte-pinned by tests. HTML has no full pin until step 1. No scraper rule changes. This is not MODIFY in the CLAUDE.md sense.
- verdict: do. It removes the string-parsing coupling between the two renderers, which is the reason the HTML part is hard to change.

### SRUN-02 Classify health once and derive tiers, headline and escalation from that one result
- kind: implicit-contract
- where: apps/scraper/src/lib/email.ts:754-769 (`hasEscalatedHealth`), :811-974 (`classifyHealth`), :989-1150 (`renderHealthSection`), :1192-1228 (the headline ladder in `computeHighlights`), :2374-2385 (`hasContent` renders the section to test for null)
- now: three functions each walk `health` and decide what is urgent. `hasEscalatedHealth` has 4 rules. `classifyHealth` (164 lines, 39 branches) splits items into act, watch and fine, and its comment says "act is exactly the set that escalates", which a test pins. `computeHighlights` has an 8-step if/else ladder that picks the headline from its own filters. The blocked-versus-404 split (`status !== 404`) is written 6 times (:759, :830, :949, :1105-1106, :1194-1195), and the truncation split 9 times. Example: on 2026-10-13 the headline named a 1-day zero as "dry 3+ days" because the ladder filtered sources differently from the tiers (comment at :1196-1199). `renderHealthSection` (162 lines, 46 branches) also re-tests 9 emptiness conditions to decide whether the section exists, and `sendScrapeDigest` renders the whole section only to compare it with null.
- target shape: `lib/digest/health-summary.ts` exports `classifyHealth(health): HealthReport | null`, which is pure.

```ts
type HealthCause =
  | "failed" | "dry" | "zero" | "blocked" | "break" | "budget"
  | "ceiling" | "not-found" | "occurrence-fallback" | "history-save" | "expected-empty"

interface HealthItem { cause: HealthCause, sources: string[], line: string, fix?: string, days: number, count?: number }

interface HealthReport {
  preface: { kind: "read-error", error: string } | { kind: "first-run" } | null
  act: HealthItem[]
  watch: HealthItem[]
  fine: HealthItem[]
  cleared: string[]
  details: { breaks: StructureDetail[], truncations: StructureDetail[], blocked: FetchDetail[], notFound: FetchDetail[] }
  headline: string | null   // first cause in HEADLINE_ORDER present in the items
  escalated: boolean        // act.length > 0
}
```

  `HEADLINE_ORDER: readonly HealthCause[] = ["failed", "dry", "blocked", "break", "budget", "zero", "ceiling", "not-found"]` replaces the ladder. `hasEscalatedHealth(health)` becomes `classifyHealth(health)?.escalated ?? false`. `renderHealthSection` only formats a `HealthReport`. A null report means no section and no health content.
- steps:
  1. Add a test that, for every fixture in `email-health-summary.test.ts`, the headline equals the first `HEADLINE_ORDER` cause. It must pass against today's code.
  2. Add `cause` and `sources` to `HealthItem` inside today's `classifyHealth`, and split the blocked and not-found lists once at the top.
  3. Derive `escalated` and `headline` from the items. Delete the ladder in `computeHighlights` and the rules in `hasEscalatedHealth`.
  4. Make `classifyHealth` return null for an empty health block and the `details` groups. `renderHealthSection` and `hasContent` read them.
- pinned by: `tests/lib/email-health-summary.test.ts`, `email-escalation-markers.test.ts`, `email-warning-history.test.ts`, `email-highlights.test.ts`
- depends on: none. Land it before SRUN-01.
- size: about 80 lines removed / 1 file, then moved by SRUN-01
- risk: low. The text is pinned line by line by the health tests.
- verdict: do

### SRUN-03 Replace the seven module-level run stores with one run context and one lifecycle
- kind: implicit-contract
- where: apps/scraper/src/lib/fetch-failure-stats.ts:55-57, apps/scraper/src/lib/structure-warnings.ts:50, apps/scraper/src/lib/autofix-buffer.ts:47, apps/scraper/src/lib/deepseek-stats.ts:283-301, apps/scraper/src/lib/scrape-session-dedup.ts:23, apps/scraper/src/lib/occurrence-fallback-stats.ts:9, apps/scraper/src/lib/category-fix-buffer.ts:38-39, apps/scraper/src/lib/rule-engine.ts:53-55, apps/scraper/src/lib/orchestrator.ts:267-295, apps/scraper/src/index.ts:80-151, apps/scraper/src/audit.ts:53-59
- now: a run fills module-level variables and `runScrapers` reads them at the end. Each store is reset at a different point, and nothing ties the resets together.

| Store | Writers | Reader | Reset | When two runs share a process |
| --- | --- | --- | --- | --- |
| `failures`, `urlsByKey` (fetch-failure-stats.ts:55-57) | `recordFetchFailure` in 7 source files | `drainFetchFailures` in `buildHealth` (orchestrator.ts:154) | at drain only | the first run to reach its digest takes both runs' failures, and the second reports none |
| `warnings` (structure-warnings.ts:50) | 5 sources, `kallang-detail.ts`, 2 handlers, `abandoned-rows.ts` | `drainStructureWarnings` (orchestrator.ts:155) | at drain only | same as above |
| `state` (autofix-buffer.ts:47) | `runner.ts:39` (`recordTotalProcessed`), `inline-autofix.ts`, `category-fix.ts`, `sources/eventbrite.ts` | `drainAutoFix` (orchestrator.ts:181) | at drain only | `totalProcessed` and every item list merge across runs |
| 19 `let` counters (deepseek-stats.ts:283-301) | `deepseek.ts`, `category-fix.ts`, `onsale-extract.ts`, `auto-fix.ts`, `inline-rule-learning.ts`, `upsert.ts`, `sources/eventbrite.ts`, `sources/sistic.ts` | `getStats` (orchestrator.ts:201, audit.ts:276) | `resetStats` AFTER the send (orchestrator.ts:289) | the first run's reset wipes the second run's counts mid-run. A throw before :289 carries spend into the next digest |
| `dedupMap` (scrape-session-dedup.ts:23) | `dedupedDeepSeekCall` in `inline-autofix.ts` | same | at START of `runScrapers` (:271) | the second run's start drops the first run's in-flight promises, so identical texts are billed again |
| `hits` (occurrence-fallback-stats.ts:9) | `upsertOccurrences` (upsert.ts:397) | `buildHealth` (orchestrator.ts:166) | at START (:272) | the second run's start zeroes the first run's count |
| `buffer`, `inFlight` (category-fix-buffer.ts:38-39) | `enqueueSuspicious` (upsert.ts:335) | `flushAll` (orchestrator.ts:284) | emptied by `flushAll`, `_resetBuffer` in tests | one run's `flushAll` sends the other's events, and the stats land in the wrong digest |
| `ruleFailures`, `loggedFailures` (rule-engine.ts:53-55) | `tryRules` | none in production (`getRuleFailureStats` has only test callers) | none in production | grows for the process lifetime and never reaches the digest |

  Two runs do share a process. `--cron` mode starts a run at startup (index.ts:150) and schedules another at 03:00 (:144) with no overlap guard. `--cron` is used only by a long-running local process; production runs `--mode all` (filed as #90, low). The entry points also disagree on the tail. `runScrapers` clears session dedup, resets the fallback counter, flushes the category buffer, drains everything and resets stats. `--source` mode (index.ts:80-96) calls `runScraper` directly and does none of that, so a residual of fewer than 20 suspicious events waits for the next daily run, which queues it again (B23b checked this: true, not a defect, and handed the uneven tail to this finding). `runAuditScrapers` (audit.ts:53-59) also skips the flush and the session-dedup clear. The rule "after `runScraper`, flush the category buffer and drain the stores" lives only in `runScrapers`. The first five rows matter only in cron mode or after a throw. The `ruleFailures` row is a live gap in the "never silent" rule today (#91).
- target shape: `lib/run/run-context.ts`.

```ts
export interface RunContext {
  readonly id: string
  readonly startedAt: string
  readonly fetchFailures: FetchFailureLog       // today's Map logic, as a class with record() and snapshot()
  readonly structureWarnings: StructureWarningLog
  readonly autofix: AutoFixLog
  readonly deepseek: DeepSeekStatsLog
  readonly deepseekDedup: Map<string, Promise<unknown>>
  readonly categoryQueue: CategoryQueue         // buffer plus inFlight, with flushAll()
  readonly ruleFailures: RuleFailureLog
  occurrenceFallbackHits: number
}
export function beginRun(): RunContext          // throws RunInProgressError when one is open
export function currentRun(): RunContext        // throws when none is open
export async function endRun(run: RunContext): Promise<RunSignals>   // flushAll, then snapshot every log, then close
```

  The existing `record*` functions keep their signatures and become one-line delegates (`currentRun().fetchFailures.record(f)`), so the roughly 40 call sites in sources and lib do not change. `lib/run/session.ts` exports `runSources(sources: readonly SourceEntry[], opts: { digest: boolean }): Promise<RunOutcome>`, which wraps `beginRun`, `Promise.allSettled(runScraper)` and `endRun` in try/finally. `runScrapers`, the `--source` branch and `runAuditScrapers` all call it, so the tail cannot be forgotten. In cron mode `runDaily` catches `RunInProgressError` and logs it at error level instead of overlapping. `AsyncLocalStorage` isolation is not needed for this. Add it only if runs must ever overlap on purpose.
- steps:
  1. Add `tests/lib/run-lifecycle.test.ts`. It records into every store, runs `runScrapers` with stubbed sources and a source that throws after recording, then asserts every store is empty afterwards. Today it fails for `deepseek-stats` on the throw path and for `ruleFailures` always.
  2. Add `run-context.ts` with the logs as classes holding today's logic, and make the module functions delegate to `currentRun()`. Keep the test-only reset helpers as `beginRun` and `endRun` wrappers.
  3. Add `runSources`. Port `runScrapers`, then the `--source` branch, then `runAuditScrapers`.
  4. Put `ruleFailures` in `RunSignals` and add a health watch item for it in SRUN-02's classifier. This is the fix for #91. It lands first on its own `fix/91` branch. This finding does not change behavior.
  5. Add the cron overlap guard. This is the fix for #90. It lands first on its own `fix/90` branch. This finding does not change behavior.
- pinned by: `tests/lib/orchestrator.test.ts`, `tests/lib/fetch-failure-stats.test.ts`, `tests/lib/structure-warnings.test.ts`, `tests/lib/scrape-session-dedup.test.ts`, `tests/lib/rule-engine-failure-visibility.test.ts`, `tests/runner.test.ts`, `tests/audit.test.ts`. The lifecycle test in step 1 is new.
- depends on: none. Land it before SRUN-07, which reports into it.
- size: about 60 lines removed (scattered resets), about 300 moved / 12 files
- risk: medium. Many test files call the reset helpers directly, and a delegate that throws with no open run would break tests that record outside a run. Step 2 needs a test-only ambient run. No scraper rule changes.
- verdict: do for one context and one lifecycle. leave for `AsyncLocalStorage`.

### SRUN-04 Split `upsertEvents` into a pure plan and a thin IO shell, and stop ignoring the stored-row read error
- kind: long-function
- where: apps/scraper/src/lib/upsert.ts:71-351
- now: 281 lines, 45 branches, depth 3. It does 12 jobs in order with shared locals (`existingMap`, `firedKeywords`, `skippedEnded`, `nowMs`):
  1. Return early when empty (:74).
  2. Take `source = events[0].source` (:76). Every caller must pass a single-source batch, and nothing checks that.
  3. Dedup by `source_id` (:78-87). Pure.
  4. Read stored rows for the no-clobber fallbacks (:99-116). IO. `{ data: existing }` drops `error`. On a failed read `existingMap` is empty, so every stored `image_url`, `on_sale_at` and sold-out state is overwritten with the scrape's nulls, and every row counts as `created`. This is a silent data-loss path (#89, reproduced).
  5. Load category keywords (:123). IO, cached.
  6. Build each row (:133-208): strip `_` keys and repair UTF-16, recompute `is_free`, categorize (mutates `firedKeywords`), derive the schedule pattern, add the currency and sold-out defaults, tag affiliate URLs, apply no-clobber patches. All of this is pure given the stored rows, the keywords and the column flag.
  7. Select the occurrence-backstop targets and count the ended skips (:231-247). Pure given `nowMs`.
  8. Run the occurrence backstop (:248-265). DeepSeek IO that mutates `_pendingOccurrences` on the caller's objects. The source later reads that mutation in `persistPendingOccurrences`, which is an unwritten contract between two modules.
  9. Upsert and select the returned rows (:273-280). IO, throws `UpsertEventsError`.
  10. Touch the fired keywords (:285). IO.
  11. For each suspicious returned row (:301-344): read the category cache, apply the cached answer or enqueue into the global buffer, record a stat. IO plus two global stores.
  12. Count created and updated (:346-350). Pure.
  Example of the difficulty: to answer "why did this row lose its image" a reader must know that the read on step 4 can fail without a trace and that step 6's patch is skipped when `stored` is undefined.
- target shape:
  - `lib/store/upsert-plan.ts`, all pure and testable without mocks:
    - `planUpsert(events: EventInsert[], ctx: { stored: ReadonlyMap<string, StoredRow>, keywords: CategoryKeyword[], onSaleColumns: boolean, nowMs: number }): UpsertPlan`
    - `interface UpsertPlan { source: string, rows: EventRow[], firedKeywords: ReadonlySet<string>, backstopTargets: ScraperEvent[], skippedEnded: number, counts: { created: number, updated: number } }`
    - `interface StoredRow { id: string, image_url: string | null, on_sale_at?: string | null, is_sold_out?: boolean, is_sold_out_known?: boolean }`
    - Helpers: `singleSource(events): string` (throws on a mixed batch), `dedupeBySourceId`, `toUpsertRow(insert, ctx)`, `applyNoClobber(row, stored, onSaleColumns)`, `selectBackstopTargets(events, nowMs)`
  - `lib/store/upsert.ts` keeps the shell: `readStoredRows(source, ids): Promise<Map<string, StoredRow>>` throws `UpsertEventsError` on a read error, then `planUpsert`, `runOccurrenceBackstop(plan.backstopTargets)`, `writeRows(plan.rows, events.length)`, `touchCategoryKeywords`, `routeSuspiciousCategories(written)`, and returns `plan.counts`. `routeSuspiciousCategories` holds step 11 and lives beside `category-fix-buffer.ts`, because it is category logic.
  - `deriveSchedulePattern` and `toEventInsert` move into the plan file unchanged. `upsertOccurrences` stays where it is.
  - The `_pendingOccurrences` mutation stays (it goes once SSRC-01's `defineSource` owns occurrence persistence), but `runOccurrenceBackstop` names it in its signature: `(targets: ScraperEvent[]) => Promise<void>  // writes target._pendingOccurrences`.
- steps:
  1. Add a test to `tests/lib/upsert.test.ts`: the stored-row read returns `{ error }`, and the stored `image_url` must not be overwritten. It fails today. Decide the behaviour: throw `UpsertEventsError(fetched count)`, so the run is marked failed and nothing is clobbered. This is the fix for #89. It lands first on its own `fix/89` branch. This finding does not change behavior.
  2. Extract `planUpsert` and its helpers with today's logic. `upsertEvents` calls it. No test changes.
  3. Add direct unit tests for `planUpsert` (no-clobber matrix, the same key set on every row, the ended skip) and drop the equivalent mocked-Supabase cases only where they duplicate.
  4. Move step 11 into `routeSuspiciousCategories`.
  5. Add `singleSource` with a test for a mixed batch.
- pinned by: `tests/lib/upsert.test.ts` (1,362 lines), `tests/lib/upsert-keyword-usage.test.ts`, and every source test that mocks `upsertEvents`
- depends on: none. After SSRC-01, `defineSource` in `lib/run/source-run.ts` (`lib/source-run.ts` if D6 picks "after") calls `upsertEvents`.
- size: about 20 lines removed, about 200 moved / 3 files
- risk: medium. Step 1 belongs to #89: after it, a transient read error turns a source red, which is the intent of CLAUDE.md rule 1 and better than wiping images. Steps 2 to 5 are pure moves. Not MODIFY.
- verdict: do

### SRUN-05 Make `dedup` a pure decision over rows plus an idempotent apply step
- kind: long-function
- where: apps/scraper/src/dedup.ts:84-304
- now: 221 lines, 44 branches, depth 5. In order: revive every `duplicate` row (:94-100), page through every non-duplicate row (:119-138), filter to active (:153), mark by canonical URL across sources (:167-190), bucket by `dateKey` and compare every pair (:193-280) with a same-source branch (venue variant or same-time fuzzy, keep the fresher) and a cross-source branch (URL or title, keep by priority), then update in chunks of 100 (:290-301). All decisions push into one mutable `toMark: string[]`, which is also read inside the pair loop (`toMark.includes`, :256, linear per pair).
  - The order is not idempotent. The revive runs first. If the read then fails (:129-132 logs and returns), every former duplicate is now `active` and nothing re-marks it, so the site shows every duplicate pair until the next good run (#78, reproduced). PIPE-17 makes the read throw but keeps the order, so the revive would still have happened.
  - Example of the difficulty: to know why a row is a duplicate, a reader traces which of three passes pushed its id and whether an earlier pass already pushed its pair.
- target shape: `lib/dedup/plan.ts`, pure:
  - `type DuplicateReason = "canonical-url" | "same-day-url" | "title-match" | "same-source-series" | "same-source-republish"`
  - `interface DuplicateMark { id: string, keeperId: string, reason: DuplicateReason, date?: string }`
  - `planDuplicates(rows: DedupRow[]): DuplicateMark[]` calls `markByCanonicalUrl(active)`, then `markSameDay(active, marked: ReadonlySet<string>)`, which calls `sameSourcePair(a, b)` or `crossSourcePair(a, b)` per pair, each returning `DuplicateMark | null`.
  - `diffDuplicates(currentDuplicateIds: ReadonlySet<string>, marks: DuplicateMark[]): { revive: string[], mark: string[] }`
  - `src/dedup.ts` keeps the shell. It reads rows with `status in ('active','duplicate')` (paged, PIPE-05's helper), treats `duplicate` rows as active for planning (today's revive has the same effect), plans, diffs, then applies `mark` and `revive` in chunks, logging from the marks. A failed read changes nothing. A rerun converges to the same state.
  - `sourcePriority`, `staleOfPair` and `dateKey` move into the plan file. `SOURCE_PRIORITY` see SRUN-09.
- steps:
  1. Add a test: the page read fails after a previous run marked duplicates, and no row's status may change. It fails today. This test and the read-diff-write order are the fix for #78 (the fix direction in #78 is this shape). It lands first on its own `fix/78` branch. This finding does not change behavior.
  2. Extract `planDuplicates` with the three passes and push order, on the code as #78 left it. `tests/dedup.test.ts` stays green.
  3. Replace revive-then-mark with the diff. This lands with #78, step 1. The tests that assert the `update({status:"active"}).eq("status","duplicate")` call shape are rewritten there to assert end states.
  4. Replace `toMark.includes` with the `marked` set.
- pinned by: `tests/dedup.test.ts` (1,244 lines), `tests/dedup-pagination.test.ts`, `tests/lib/dedup-utils.test.ts`
- depends on: PIPE-05 (the paged read helper, P3 group 3a) and PIPE-17's `stripVenueSuffix` reuse (P3 group 3g). Throwing on a read error and the read-before-write order belong to #78, which lands first on `fix/78`.
- size: about 30 lines removed, about 180 moved / 3 files
- risk: medium. The decision logic is a move. The apply-order change (#78) touches the `status` column for every row, so it needs an end-state test on a fixture with prior duplicates, a delisted keeper, and a cancelled row.
- verdict: do

### SRUN-06 Give health signals a kind, so abandoned rows stop masquerading as parser breaks
- kind: weak-type
- where: apps/scraper/src/lib/abandoned-rows.ts:59-91 (`recordStructureWarning({ selector: "abandonedRows" })` at :77), apps/scraper/src/lib/structure-warnings.ts:26-47, apps/scraper/src/lib/email.ts:126-170, :888-905, :1058-1059, :1203-1207, apps/scraper/src/lib/health-history.ts:122-130
- now: `reportAbandonedRows` files a stale-row signal as a structure warning with no `truncation`. Every consumer then treats it as a parser break. `classifyHealth` puts it under "Needs action" with the line "the page loaded, but the parser could not read it" and the fix "Re-read a live page and update the parser; do not loosen it" (:898-904). The headline says "parser structure changed: sportshub" (:1214-1215), and the details print it under "Parser structure changed" with `expected: abandonedRows`. The real fix is `scripts/retire-abandoned-rows.ts`, which the digest never names. Separately, `StructureWarning.truncation?: "upstream" | "budget"` encodes three kinds in one optional field, tested 9 times as `!w.truncation`, `=== "budget"` or `!== "upstream"`. `ScrapeDigest.health` re-declares `FetchFailure` and `StructureWarning` inline with `history` added (:132-164) instead of reusing them.
- target shape: keep the recording API as it is (its callers are in sources). Normalise at drain.

```ts
// lib/health/structure-warnings.ts
export type HealthWarning =
  | { kind: "break", source: string, selector: string, detail: string, url?: string, sample?: string, count: number }
  | { kind: "truncation", by: "upstream" | "budget", source: string, selector: string, detail: string, url?: string, count: number }
  | { kind: "abandoned-rows", source: string, rows: number, sample: string }
export function drainStructureWarnings(): HealthWarning[]
// lib/store/abandoned-rows.ts
export function recordAbandonedRows(r: { source: string, rows: number, sample: string }): void
```

  `ScrapeDigest.health` uses `WithHistory<FetchFailure>[]` and `WithHistory<HealthWarning>[]` (export `WithHistory` from `health-history.ts`). The classifier gets an `"abandoned"` cause with the fix "Run `pnpm retire:abandoned` for this source". `structureWarningSignal` must keep emitting today's key for each kind (`structure|<source>|break|abandonedRows|…` for abandoned rows), or every open warning reads NEW the day this lands.
- steps:
  1. Add a test that an abandoned-rows signal is not rendered under "Parser structure changed". It fails today.
  2. Add the union and normalise inside `drainStructureWarnings`. Switch the 9 truncation tests in `email.ts` to `kind`.
  3. Add `recordAbandonedRows` and its classifier line. Pin the health-history key with a test. This step changes existing output. It waits for decision D10 in #69 and is not done by default.
- pinned by: `tests/lib/abandoned-rows.test.ts` (asserts `selector: "abandonedRows"`, a spec change), `tests/lib/structure-warnings.test.ts`, `tests/lib/health-history.test.ts`, `tests/lib/email-health-summary.test.ts`
- depends on: SRUN-02
- size: about 15 lines removed / 5 files
- risk: low. The digest wording for one signal changes, which is the point. The snapshot key must not change.
- verdict: do

### SRUN-07 The post-scrape cleanup reports nothing to the digest and swallows its own failures
- kind: missing-boundary-parse
- where: apps/scraper/src/lib/orchestrator.ts:274-284, apps/scraper/src/lib/cleanup-eventbrite.ts:33-77, :79-97
- now: the comment at orchestrator.ts:274-276 says the purge runs "before the digest so its counts reach the email". They do not. `purgePastEventbriteEvents` returns `{ deleted }`, which is discarded, and a purge error only goes to `console.error` (:91-93), though the purge is a ToS duty. `pruneCancelledEventbriteEvents` swallows every HEAD failure in a bare `catch {}` (:70), the shape CLAUDE.md rule 2 forbids. It ignores the `update` error (:67). It reads at most `PRUNE_LIMIT = 500` rows with no order (:16, :44), so which 500 get checked is arbitrary and the cap is never reported. Its result reaches only a log line.
- target shape: `lib/run/post-scrape.ts` exports `runPostScrape(): Promise<PostScrapeReport>`.

```ts
interface PostScrapeReport {
  eventbritePurge: { deleted: number } | { error: string }
  eventbritePrune: { checked: number, cancelled: number, capped: boolean, updateErrors: number }
}
```

  The report joins `RunSignals` (SRUN-03) and the digest model. A purge error is an act-tier item ("Eventbrite ToS purge failed"). The prune routes non-404 statuses and thrown errors through `recordFetchFailure({ source: "eventbrite-prune", … })` (PIPE-01's helper). `capped` records a `truncation: "budget"` warning. The query orders by `updated_at` ascending, so the cap rotates through the rows. This step changes existing output. It waits for decision D10 in #69 and is not done by default.
- steps:
  1. A purge error and a prune 403 must each appear in the digest. These two tests fail today and land with the fixes for #116 and #115.
  2. Add `runPostScrape` and return its report from `runScrapers` into the digest. Putting the purge result in the digest is the fix for #116. It lands first on its own `fix/116` branch. This finding only extracts `runPostScrape` and does not change behavior.
  3. Route the prune failures and the cap through the recorders. Putting prune failures in the digest is the fix for #115. It lands first on its own `fix/115` branch. The `truncation: "budget"` warning for the cap is an intended new signal. It gets its own commit, and the PR description lists the new lines.
- pinned by: `tests/lib/cleanup-eventbrite.test.ts`, `tests/lib/orchestrator.test.ts`
- depends on: PIPE-01, SRUN-03
- size: about 10 lines removed, 40 added / 3 files
- risk: medium. Recording the cap may escalate the subject every day if more than 500 active Eventbrite rows exist. That is correct under the project's own rule (our cap, "budget"), but the owner may prefer raising the cap. The recording and the cap ADD digest lines and change no rows.
- verdict: do

### SRUN-08 The extraction report compares timestamps as strings in a shape the database never returns
- kind: missing-boundary-parse
- where: apps/scraper/src/lib/extraction-report.ts:33-89 (the check at :65), apps/scraper/tests/lib/extraction-report.test.ts:78-207
- now: `buildExtractionReport` counts "date only" rows with `ev.start_time?.endsWith("T00:00:00.000Z")`. PostgREST returns `timestamptz` as `…T16:00:00+00:00`, as `email.ts:1719-1724` documents from a live digest. So the check can never match a real row, and `midnight_utc` on every `scraper_runs.extraction_report` is always 0 (#92, reproduced: the 2,469 rows recorded in the repo all have the `+00:00` shape). It also tests UTC midnight, while a date-only SGT event is stored as 16:00 UTC, the bug `packages/types/src/time.ts:4-9` already fixed with `isSGTMidnight`. The IO and the classification share one function, so the predicate can only be tested through a mocked query.
- target shape: `classifyExtraction(source: string, rows: ExtractionRow[], now: Date): ExtractionReport`, pure, in the same file. It parses `start_time` with `fromISO` and counts date-only rows with `isSGTMidnight` from `@sg-today/types`. `buildExtractionReport` becomes read plus classify. Keep the stored key `midnight_utc` (read by `apps/web/app/admin/runs/page.tsx` and `apps/web/app/admin/api/runs/route.ts`) or ADD a `date_only` key and leave the old one at 0. The owner chooses. I chose ADD in the steps because it does not break the admin page.
- steps:
  1. Add a test with a `+00:00` fixture (`2026-04-09T16:00:00+00:00`) that expects one date-only row. It fails today.
  2. Extract `classifyExtraction` with today's predicate (tests green), then switch the predicate and add `date_only`.
- pinned by: `tests/lib/extraction-report.test.ts`, `tests/runner.test.ts`, the admin runs tests in `apps/web/tests/admin-runs-*.test.tsx`
- depends on: none
- size: about 10 lines / 2 files
- risk: low. It changes a stored report, not a rule or a row.
- verdict: this is a defect in itself, filed as #92. Fix it test first on the `fix/92` branch.

### SRUN-09 Source identity is a bare string repeated in five lists
- kind: weak-type
- where: apps/scraper/src/lib/orchestrator.ts:232-258 (`ALL_SOURCES`), apps/scraper/src/lib/scraper-schedule.ts:85-154 (`SCHEDULES`), apps/scraper/src/dedup.ts:18-40 (`SOURCE_PRIORITY`, `sourcePriority`), apps/scraper/src/lib/zero-streaks.ts:31 (`KNOWN_EMPTY_SOURCES`), apps/scraper/src/lib/affiliate.ts:12-13
- now: each list types the source as `string`. A test pins `ALL_SOURCES` to `SCHEDULES`, but nothing pins `SOURCE_PRIORITY`. A new source missing from it gets `sourcePriority = -1` and silently loses every cross-source tie (`tests/dedup.test.ts:1195-1197` pins -1 as intended). `affiliate.ts:13` tags a `klook` source that does not exist. Example: adding a source means editing four files, and only two of them fail a test when you forget.
- target shape: `scraper-schedule.ts`, which is already web-safe, exports `SOURCE_KEYS` as a const tuple of every key in `SCHEDULES` and `type SourceKey = (typeof SOURCE_KEYS)[number]`. `ALL_SOURCES` is typed `{ source: SourceKey, fn }`. `SOURCE_PRIORITY: readonly SourceKey[]`. `KNOWN_EMPTY_SOURCES: ReadonlySet<SourceKey>`. `ScraperEvent.source` stays `string`, because it crosses into `packages/types`.
- steps:
  1. Add a test that `SOURCE_PRIORITY` is a permutation of the enabled and disabled `SCHEDULES` keys. It passes today, and it catches the next omission.
  2. Add `SOURCE_KEYS` and `SourceKey`, and type the four lists.
  3. The `klook` branch has no matching source. It is frozen: it stays where it is, and P8 decides.
- pinned by: `tests/scraper-schedule.test.ts`, `tests/dedup.test.ts`, `apps/web/tests/lib/scraper-schedule.test.ts`
- depends on: none
- size: about 10 lines / 5 files
- risk: low. Types plus one test.
- verdict: maybe. Step 1 alone buys most of the value. Step 2 is cheap but optional.

### SRUN-10 Group the flat `src/lib/` directory by job
- kind: module-layout
- where: apps/scraper/src/lib/ (74 files plus `handlers/`), apps/web/lib/scraper-schedule.ts:15
- now: 74 files sit side by side. A reader cannot tell from the listing that `fetch-failure-stats.ts`, `structure-warnings.ts`, `zero-streaks.ts` and `health-history.ts` are one subsystem, or that `deepseek-cache.ts`, `deepseek-category-cache.ts` and `deepseek-onsale-cache.ts` share key and TTL semantics. Per-run stores, DB writers, pure parsers and migration flags interleave alphabetically. The three module docs had to invent the grouping in prose.
- target shape: the tree in `## Target layout` below. 16 directories, basenames unchanged, `handlers/` unchanged plus `kallang-detail.ts`.
- steps:
  1. Leave frozen files out of `lib-moves.json`. `partition.ts` (PIPE-13), `inline-rule-learning.ts` (DATE-04) and `seed-tech-keywords.ts` (OPS-10) stay in `lib/` and get only their import paths rewritten, the one mechanical edit frozen code allows.
  2. Write `scripts/refactor/move-lib.mjs` with a checked-in `lib-moves.json` (old path to new path). It runs `git mv` for each file, then rewrites every relative specifier in `apps/scraper/{src,tests,scripts}` and `apps/web/lib/scraper-schedule.ts`. That covers `from "…"`, `import("…")`, `vi.mock("…")`, `vi.doMock("…")`, `vi.importActual("…")` and `vi.unmock("…")`. Each specifier is resolved against the importer's old location, mapped through the table, and re-relativised from the importer's new location, keeping `.js`.
  3. In the same script, fail if any relative specifier in those trees does not resolve to an existing file. `tsc` checks static imports but not `vi.mock` strings, and a `vi.mock` of a path nothing imports silently mocks nothing.
  4. Rewrite `lib/<name>.ts` references in `docs/**/*.md`, `CLAUDE.md`, `.claude/**`, `.agents/**` and code comments with the same table. Line anchors stay valid because file contents do not change. `docs/scraper-workflow.md` and `.zh-CN.md` go in the same commit.
  5. Gate: `pnpm lint`, `tsc --noEmit` in scraper and web, the full scraper vitest suite, the web unit tests, and `build:cf` (web imports `scraper-schedule.ts`).
  6. Optional second pass with the same tool: mirror `tests/lib/` (140 files) into the same directories.
- pinned by: the whole suite. The resolver check in step 3 is the guard tests cannot provide.
- depends on: none. It lands as one mechanical commit before the other SRUN findings (#150, #156, #157) and before the PIPE content changes. Reason: a move after content work forces every open branch to rebase across a rewrite of about 1,340 specifiers. A move first costs one rerun of the codemod. No other refactor branch may be open while it lands.
- size: 71 files moved (3 frozen files stay), about 1,340 specifiers rewritten (measured with `rg`: 667 static imports, 358 `vi.mock` or `vi.doMock`, 316 dynamic imports, with some overlap), about 80 doc files with `lib/*.ts` references, 1 file in `apps/web`
- risk: medium. Zero logic change, but `vi.mock` paths can silently stop matching, which step 3 exists to catch. It is a large diff that is reviewed by rerunning the tool, not by reading.
- verdict: do, with the tool, never by hand

### SRUN-11 The Supabase client is untyped, so every row is cast at the boundary
- kind: missing-boundary-parse
- where: apps/scraper/src/lib/supabase.ts:1-12, apps/scraper/src/lib/upsert.ts:105-116, apps/scraper/src/dedup.ts:136, apps/scraper/src/lib/abandoned-rows.ts:133, apps/scraper/src/lib/health-history.ts:275-277, apps/scraper/src/lib/ended-rows.ts:103
- now: `createClient(url, key)` has no `Database` generic. Every read is cast (`data as ActiveEvent[]`, `e as { id: string, image_url: … }`, `row.signals as HealthSignal[]`). `rg` finds 18 `data … as` casts in the scraper. A renamed column compiles and returns `undefined` at run time. `scrape_health_snapshots.signals` is JSON and is cast without any shape check, so a malformed stored row reads as a signal with `key: undefined`.
- target shape: generate `packages/types/src/database.ts` with `supabase gen types typescript` from the migrations, and type the client as `createClient<Database>`. Keep a small `parseHealthSignals(json: unknown): HealthSignal[]` guard for the JSON column only.
- steps:
  1. Add the `parseHealthSignals` guard and its test (independent, small).
  2. Generate the types and type the client. Fix the compile errors file by file, deleting casts.
- pinned by: `tsc`, `tests/lib/health-history.test.ts`
- depends on: SRUN-10, so the paths are stable
- size: 18 casts removed / about 12 files, plus one generated file
- risk: low for step 1. Step 2 needs the Supabase CLI against a local or linked database, which is a tooling decision, and it spans the web app if shared.
- verdict: maybe. Do step 1 now. Step 2 needs the owner's decision on type generation.

### SRUN-12 `runScraper` ignores the errors of its own `scraper_runs` writes
- kind: other
- where: apps/scraper/src/runner.ts:28-34, :52-63, :71-83
- now: the insert keeps `inserted.data ?? null` and drops `inserted.error`. The two `update` calls are awaited without reading `error`. A rejected insert (for example a schema drift) leaves the run with no row. `zero-streaks.ts` then treats the day as "no run" rather than dry, and `/admin/runs` shows nothing, while the console says "Done".
- target shape: read `error` on all three writes and record it through one recorder (`recordRunWriteFailure(source, step, message)`) whose output SRUN-02 shows as a watch item. The run's own status is unchanged.
- steps:
  1. Add a test where the insert returns `{ error }`, and the digest must name it.
  2. Add the recorder and the checks. This is an intended new signal and changes no existing output. It gets its own commit, and the PR description lists the new lines.
- pinned by: `tests/runner.test.ts`
- depends on: SRUN-03
- size: about 15 lines / 2 files
- risk: low. It ADDs a digest line.
- verdict: maybe. This is a real silent path, but it is rare.

## Target layout

Basenames stay unchanged, so `rg <name>` and the docs keep working and only the directory prefix changes. Splits named in SRUN-01, SRUN-03, SRUN-04 and SRUN-05 create their new files directly inside these directories.

```
apps/scraper/src/lib/
  run/            one daily run: inventory, sequencing, lifecycle, CLI step
    orchestrator.ts           source inventory, run loop, digest assembly
    run-daily.ts              scrape then dedup, dedup survives a scrape failure
    scraper-schedule.ts       cron strings and the /admin/scrapers inventory (web imports it)
    parse-step-mode.ts        --mode argv parsing
    scrape-session-dedup.ts   share in-flight DeepSeek promises within one run
    (run-context.ts, session.ts, post-scrape.ts: new, SRUN-03 and SRUN-07)
  store/          writes to the events table and the row lifecycle
    supabase.ts               service-role client
    upsert.ts                 batch upsert of events and occurrences
    upsert-error.ts           error that carries the fetched count
    well-formed-text.ts       lone-surrogate repair and safe truncation
    affiliate.ts              UTM and affiliate params on outbound URLs
    ended-rows.ts             ended rows a detail scraper may skip
    abandoned-rows.ts         future rows the listing stopped naming
    cleanup-eventbrite.ts     ToS purge and 404 soft-cancel
    (upsert-plan.ts: new, SRUN-04)
  dedup/          cross-source duplicate marking helpers
    dedup-utils.ts            title normalise, Jaccard, canonical URL
    (plan.ts: new, SRUN-05)
  health/         per-run failure signals and their run-to-run memory
    fetch-failure-stats.ts    refused fetches per run
    structure-warnings.ts     markup breaks and truncations per run
    occurrence-fallback-stats.ts  non-atomic occurrence write counter
    zero-streaks.ts           consecutive dry SGT days from scraper_runs
    health-history.ts         days running, new and cleared, scrape_health_snapshots
    extraction-report.ts      per-run date-only and needs-review counts
  digest/         the daily email
    email.ts                  split by SRUN-01 into report.ts, health-summary.ts, render-text.ts, render-html.ts, send.ts
    upcoming-releases.ts      releases section renderer
    upcoming-releases-query.ts  releases section query
  fetch/          HTTP and markup helpers that sources share
    fetch.ts                  politeFetch, User-Agent, timeout
    html-utils.ts             tag strip, URL resolve, slug
    sitemap-parser.ts         <loc> extraction, natgallery URL filter
    map-with-concurrency.ts   bounded-parallel map that returns errors
  jsonld/         JSON-LD reading
    jsonld-extractor.ts       first Event node from a page
    jsonld-event-safe.ts      placeholder-date predicate, typed parser
    json-ld-authoritative-sources.ts  sources the audit keeps out of autofix
  dates/          the date chain and its shared parsers
    date-handler.ts           handler chain and source registry
    date-utils.ts             ISO fast path, month table, time and range helpers
    sgt-time.ts               Luxon wrapper for every SGT conversion
    schedule-parser.ts        recurring and multi-session prose to one date
  occurrences/    recurring-event rows
    occurrence-classifier.ts  is this text recurring
    occurrence-text-parser.ts session prose to occurrences
    occurrence-generator.ts   expand weekdays into rows
    persist-occurrences.ts    per-event fault-isolated write
  rules/          learned date_format_rules
    rule-engine.ts            load, run, save rules, count throws
    rule-safety.ts            node:vm sandbox
    rule-validator.ts         checks before a rule is saved
    active-rules.ts           active rule count for the digest
  autofix/        DeepSeek-backed repair of scraped fields
    auto-fix.ts               two-phase date fix with cache and learning
    inline-autofix.ts         date, price and occurrence backstops
    autofix-buffer.ts         per-run log of autofix outcomes
  deepseek/       transport, call policy, accounting, answer caches
    deepseek.ts               HTTP transport, throttle, retry, prompts
    deepseek-answer-policy.ts write gate and read meaning for the date cache
    date-thinking-policy.ts   which date calls keep thinking mode
    deepseek-stats.ts         call counters, call log, token buckets
    reasoning-usage.ts        reasoning-token sum
    deepseek-cache.ts         deepseek_date_cache and the shared key hash
    deepseek-category-cache.ts  deepseek_category_cache
    deepseek-onsale-cache.ts  deepseek_onsale_cache
  category/       categorisation and its repair loop
    categorize.ts             pure classifier
    category-fix.ts           suspicious check, prompt, apply, learn
    category-fix-buffer.ts    batches suspicious events by 20
    category-keyword-cache.ts paged load of category_keywords
    category-title-key.ts     title key for the cache fallback
    backfill-category.ts      add-only recompute for the backfill script
  price/          price patterns and the DeepSeek price fix
    price-runner.ts           load, run, save price_patterns
    price-auto-fix.ts         DeepSeek price answer to applied price
    price-ask-state.ts        price_asked_at hydration
    price-prose.ts            price snippet from a description
  onsale/         ticket release times
    onsale-parse.ts           regex release-ladder parser
    onsale-extract.ts         cache, regex, DeepSeek fallback
    on-sale-state.ts          SISTIC ids that already hold on_sale_at
    on-sale-column.ts         ON_SALE_COLUMN flag
    on-sale-tiers-column.ts   ON_SALE_TIERS_COLUMN flag
  audit/          local shadow audit only
    audit-db.ts               SQLite schema and access
    validator.ts              midnight, inverted, expired checks (PIPE-16 may delete)
  handlers/       per-source handlers, unchanged
    kallang-detail.ts         moved in: a per-source detail-page handler
  (lib/ root)     frozen, not moved, P8 decides
    inline-rule-learning.ts   DATE-04
    partition.ts              PIPE-13
    seed-tech-keywords.ts     OPS-10
```

Two calls I made. `date-thinking-policy.ts` goes to `deepseek/`, not `dates/`, because it decides the request shape of a DeepSeek call, like `deepseek-answer-policy.ts`. `map-with-concurrency.ts` goes to `fetch/`, because PIPE-04 makes ten fetch loops its callers, and its `DEEPSEEK_CONCURRENCY` constant should move to `deepseek/deepseek.ts` in the same commit.

| Current path (under `apps/scraper/src/lib/`) | New path |
| --- | --- |
| abandoned-rows.ts | store/abandoned-rows.ts |
| active-rules.ts | rules/active-rules.ts |
| affiliate.ts | store/affiliate.ts |
| audit-db.ts | audit/audit-db.ts |
| auto-fix.ts | autofix/auto-fix.ts |
| autofix-buffer.ts | autofix/autofix-buffer.ts |
| backfill-category.ts | category/backfill-category.ts |
| categorize.ts | category/categorize.ts |
| category-fix-buffer.ts | category/category-fix-buffer.ts |
| category-fix.ts | category/category-fix.ts |
| category-keyword-cache.ts | category/category-keyword-cache.ts |
| category-title-key.ts | category/category-title-key.ts |
| cleanup-eventbrite.ts | store/cleanup-eventbrite.ts |
| date-handler.ts | dates/date-handler.ts |
| date-thinking-policy.ts | deepseek/date-thinking-policy.ts |
| date-utils.ts | dates/date-utils.ts |
| dedup-utils.ts | dedup/dedup-utils.ts |
| deepseek-answer-policy.ts | deepseek/deepseek-answer-policy.ts |
| deepseek-cache.ts | deepseek/deepseek-cache.ts |
| deepseek-category-cache.ts | deepseek/deepseek-category-cache.ts |
| deepseek-onsale-cache.ts | deepseek/deepseek-onsale-cache.ts |
| deepseek-stats.ts | deepseek/deepseek-stats.ts |
| deepseek.ts | deepseek/deepseek.ts |
| email.ts | digest/email.ts (then split per SRUN-01) |
| ended-rows.ts | store/ended-rows.ts |
| extraction-report.ts | health/extraction-report.ts |
| fetch-failure-stats.ts | health/fetch-failure-stats.ts |
| fetch.ts | fetch/fetch.ts |
| health-history.ts | health/health-history.ts |
| html-utils.ts | fetch/html-utils.ts |
| inline-autofix.ts | autofix/inline-autofix.ts |
| inline-rule-learning.ts | (frozen, DATE-04, stays) |
| json-ld-authoritative-sources.ts | jsonld/json-ld-authoritative-sources.ts |
| jsonld-event-safe.ts | jsonld/jsonld-event-safe.ts |
| jsonld-extractor.ts | jsonld/jsonld-extractor.ts |
| kallang-detail.ts | handlers/kallang-detail.ts |
| map-with-concurrency.ts | fetch/map-with-concurrency.ts |
| occurrence-classifier.ts | occurrences/occurrence-classifier.ts |
| occurrence-fallback-stats.ts | health/occurrence-fallback-stats.ts |
| occurrence-generator.ts | occurrences/occurrence-generator.ts |
| occurrence-text-parser.ts | occurrences/occurrence-text-parser.ts |
| on-sale-column.ts | onsale/on-sale-column.ts |
| on-sale-state.ts | onsale/on-sale-state.ts |
| on-sale-tiers-column.ts | onsale/on-sale-tiers-column.ts |
| onsale-extract.ts | onsale/onsale-extract.ts |
| onsale-parse.ts | onsale/onsale-parse.ts |
| orchestrator.ts | run/orchestrator.ts |
| parse-step-mode.ts | run/parse-step-mode.ts |
| partition.ts | (frozen, PIPE-13, stays) |
| persist-occurrences.ts | occurrences/persist-occurrences.ts |
| price-ask-state.ts | price/price-ask-state.ts |
| price-auto-fix.ts | price/price-auto-fix.ts |
| price-prose.ts | price/price-prose.ts |
| price-runner.ts | price/price-runner.ts |
| reasoning-usage.ts | deepseek/reasoning-usage.ts |
| rule-engine.ts | rules/rule-engine.ts |
| rule-safety.ts | rules/rule-safety.ts |
| rule-validator.ts | rules/rule-validator.ts |
| run-daily.ts | run/run-daily.ts |
| schedule-parser.ts | dates/schedule-parser.ts |
| scrape-session-dedup.ts | run/scrape-session-dedup.ts |
| scraper-schedule.ts | run/scraper-schedule.ts |
| seed-tech-keywords.ts | (frozen, OPS-10, stays) |
| sgt-time.ts | dates/sgt-time.ts |
| sitemap-parser.ts | fetch/sitemap-parser.ts |
| structure-warnings.ts | health/structure-warnings.ts |
| supabase.ts | store/supabase.ts |
| upcoming-releases-query.ts | digest/upcoming-releases-query.ts |
| upcoming-releases.ts | digest/upcoming-releases.ts |
| upsert-error.ts | store/upsert-error.ts |
| upsert.ts | store/upsert.ts |
| validator.ts | audit/validator.ts |
| well-formed-text.ts | store/well-formed-text.ts |
| zero-streaks.ts | health/zero-streaks.ts |

Cost, stated plainly. The move rewrites about 1,340 relative specifiers across `src`, `tests` and `scripts` (667 static imports, 358 `vi.mock` or `vi.doMock` paths, 316 dynamic `import()` paths, measured with `rg`), plus one import in `apps/web/lib/scraper-schedule.ts`, plus about 80 doc and skill files that cite `lib/<name>.ts`. No content changes. The risk is a `vi.mock` path that no longer matches anything, which `tsc` cannot see, hence the resolver gate in SRUN-10 step 3. Order: this move as one commit with no other refactor branch open, then SRUN-02, SRUN-01, SRUN-03, SRUN-04, SRUN-05 and the rest, each landing in its new directory. Moving `src/runner.ts` into `lib/run/` is a natural follow-up with the same tool, but it is outside the `lib/` scope I was given.

## Leave as is

- `lib/health-history.ts` (363 lines, longest function 72): pure core (`computeSignalHistory`, `clearedSignals`) plus an IO shell with injected `deps`. It never throws. Only the JSON cast is a gap (SRUN-11 step 1).
- `lib/zero-streaks.ts`: pure `computeStreaksFromRows` plus a lazy-import shell. The `+8h` `sgtDay` is PIPE-11's.
- `src/runner.ts` `runScraper` (75 lines): linear, one job, already never throws. Only the ignored write errors (SRUN-12).
- `lib/run-daily.ts` `runScrapeThenDedup`: small, explicit result type, already pinned.
- `lib/fetch-failure-stats.ts`, `lib/structure-warnings.ts`: the aggregation logic is fine. Only their lifecycle moves (SRUN-03).
- `lib/map-with-concurrency.ts`, `lib/fetch.ts`, `lib/well-formed-text.ts`, `lib/upsert-error.ts`, `lib/sitemap-parser.ts`, `lib/html-utils.ts`: small, single-purpose. Callers are PIPE-04, PIPE-08 and PIPE-10's concern.
- `lib/scraper-schedule.ts`: a data table pinned by parity tests. SRUN-09 only adds a key type.
- `lib/dedup-utils.ts` `areDuplicates`: a short, well-tested predicate.
- `lib/abandoned-rows.ts` `findAbandonedRows`, `pairAbandonedRows`, `retireAbandonedRows`: clear guards, count-driven paging. Only the report kind changes (SRUN-06).
- `lib/ended-rows.ts`: pure `hasEndedPastGrace` plus a paged read that fails open with a loud log.
- `lib/email.ts` `highlightBody` (185 lines, 15 branches): a linear regex pipeline with a documented escape-first security order. SRUN-01 shrinks its input but keeps it.
- `lib/email.ts` `renderCallLog`, `renderTokenUsage`, `renderBatchDetail`, `durationOf`, `historyNote`, `renderTable`: text and table formatters that survive SRUN-01 unchanged, reading report rows.
- `lib/upsert.ts` `upsertOccurrences`: linear, with an RPC fallback that is already counted.
- `src/audit.ts` `main` (89 lines): linear sequencing. PIPE-16 covers its extra validation pass and PIPE-05 its stride.
- `src/scripts/audit-rules.ts` `main` (148 lines, depth 7) and the other four unreferenced scripts: they are frozen under PIPE-13 and P8 decides, so I did not propose a shape.
- `src/scripts/delete-all-events.ts`: a 44-line one-job script used by the reset-db skill.
- `lib/audit-db.ts`: small SQLite accessors for a local tool.

## Could not check

- I read only the state declarations, resets and exports of `deepseek-stats.ts`, `autofix-buffer.ts`, `category-fix-buffer.ts`, `rule-engine.ts`, `price-runner.ts` and `category-keyword-cache.ts` (other slices), not every writer's body. The writer lists in SRUN-03 come from `rg -l` on each recorder name.
- `src/scripts/latest-run-audit.ts`, `backfill-eventbrite-images.ts`, `export-events.ts`, `audit-dates.ts`, and the bodies of `lib/validator.ts` and `lib/partition.ts` were not reopened. PIPE-13 and PIPE-16 cover them.
- Test files were opened only for imports, sizes and the specific assertions cited. The "pinned by" lists come from those reads and from file names.
- The only code I ran was a stubbed-`fetch` call to `sendScrapeDigest` (no network) to count the duplicate text blocks and the `truncated` colouring for SRUN-01. No vitest run.
