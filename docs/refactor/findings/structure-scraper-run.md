# Structure findings: scraper run, storage, health, and digest

Slice: `apps/scraper/src/{index,runner,dedup,audit}.ts`, `src/scripts/*.ts`, and 26 files in `src/lib/` (run plumbing, upsert, cleanup, health signals, digest). It also owns the layout of the whole flat `src/lib/` directory (74 files plus `handlers/`).

Metrics, from `functions.tsv` and `files.tsv` filtered to the slice: 36 files, 8,148 lines, 222 functions. Two files are over 500 lines (`lib/digest/email.ts`, 2,868 lines, 94 functions; `lib/store/upsert.ts`, 525 lines). 13 functions are over 80 lines and 8 of them are in `email.ts`. 9 functions have more than 25 branches. None has more than 5 parameters. The deepest nesting is 7 (`scripts/audit-rules.ts:main`, frozen under PIPE-13, P8 decides), then 5 (`dedup`).

The three structural problems that matter most:

1. The HTML digest is built by re-parsing the text digest. `renderHtml` matches heading strings, deletes text blocks by prefix, and regex-colours the remaining lines, while a second set of functions rebuilds the same lists from the raw stats as tables. Health is classified three separate times. The fix is one typed report model rendered twice (SRUN-01, SRUN-02).
2. Eleven per-run stores live in module-level variables. Each has its own reset point (start of run, at drain, after send), and three entry points (`runScrapers`, `--source`, `audit.ts`) each clear a different subset. One explicit run context with one lifecycle replaces them, keeping today's reset points and each entry point's tail, only written down in one place (SRUN-03).
3. The two biggest write paths mix pure decisions with IO. `upsertEvents` has 382 lines and 65 branches, `dedup` 217 lines and 51 branches. To answer "why was this row written like this", a reader has to trace a long list of shared locals (SRUN-04, SRUN-05).

### SRUN-01 Build the digest once as a typed report, render text and HTML from it
- kind: mixed-responsibility
- where: apps/scraper/src/lib/digest/email.ts:63-212 (`ScrapeDigest`), :218-305 (date, category, price text), :562-716 (`renderDeepSeekSection`), :1531-1613 (`computeHighlights`), :2037-2087 (`stripTabulatedBlocks`), :2138-2511 (`renderTables`), :2513-2719 (`renderHtml`), :2721-2868 (`sendScrapeDigest`)
- now: the text renderers emit strings, and the HTML part is derived from those strings. `renderHtml` receives the text `sections: string[]`, skips the banner and "AT A GLANCE" by prefix (:2595-2598), deletes promoted list bodies by matching 6 heading prefixes and 5 regexes (`stripTabulatedBlocks`, :2039-2055), picks each section's tables by substring on the heading (`tablesFor`, :2583-2592), and colours what remains with 20 regex passes (`highlightBody`, :1727-1913). Meanwhile `renderTables` (374 lines, 32 branches) rebuilds the same lists from the raw stats. So every list is derived twice from `DeepSeekStats`, and the two derivations already disagree.
  - The token rows are flattened and sorted twice (:531-536 and :2268-2272). Batch members are expanded twice (:395-422 and :2474-2483). Cache totals are summed in three places (:624-630, :669-675 and :2736-2741). The attempts and escalation marker is decided twice (:358-359 and :2253-2258).
  - Outcome colouring differs. The table marks `truncated` red (:2237). The text highlighter's verdict regex (:1816-1818) has no `truncated`, so the same call renders uncoloured. Measured with a stubbed `fetch` on one digest.
  - The text body prints "Price (N calls) by source:" twice (the `perKind` loop at :639-651 and again at :703-708) and the category batch count twice (:655-660 and :693-701). Measured: 2 and 2 occurrences in one text body. `stripTabulatedBlocks` hides both duplicates from the HTML part, which is why nobody saw them.
  - Renaming a text heading silently changes the HTML. The comment at :2030-2034 accepts this ("a heading rename makes the HTML show a duplicate").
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

  - `verdict` is decided once. The table decides it from today's outcome table (with `truncated`), and the text highlighter keeps today's regex. Making the two agree would turn a truncated call red in the HTML body, which would change existing output and is not done (D10 in #69).
- steps:
  1. #140's T5 governs: it builds the digest golden file (healthy, zero-streak and fetch-failure runs, text and HTML each). This step adds only: in the same file, `tests/lib/email-golden.test.ts`, the three fixture digests T5 lacks (silent run that sends nothing, cache-only run, healthy run with calls), driving `sendScrapeDigest` with a stubbed `fetch` and pinning `text` and `html` with `toMatchFileSnapshot`.
  2. Add `buildDigestReport` and make `computeHighlights`, `renderDeepSeekSection` and `renderTables` read the report rows instead of re-aggregating `DeepSeekStats`. Goldens unchanged.
  3. Split each text section renderer into counters and lists. Make `renderHtml` take the report and render counters plus tables per section. Delete `stripTabulatedBlocks` and `tablesFor`. The HTML golden must not change: a difference means this step changed the output, and the step is reworked until there is none.
  4. Move `readDigestEnv` and the Resend post into `send.ts` and the renderers into their files. Re-point the test imports of `renderDigestTime` and `unaccountedPaidCalls`, then delete the re-exports. Move `AutoResolvedItem`, `NeedsReviewItem`, `CategoryFixItem` and `PriceFixItem` from `email.ts` to `lib/digest/report.ts`, and have `autofix-buffer.ts` (autofix-buffer.ts:19) import them from there, so the accumulator no longer depends on the renderer.
- pinned by: 10 test files with 4,963 lines that drive `sendScrapeDigest` with a stubbed `fetch` (`tests/lib/email*.test.ts`). They assert behaviour, not internals. `renderHealthDigest` in `tests/lib/render-digest.ts` (added for #237) renders a health-only digest through the same Resend path, the `ended-rows`, `fetch-failure-stats` and sentosa tests use it, T5's golden sends through it, and the step 1 fixtures can reuse it. T5's golden and the step 1 fixtures must land first, because no current test pins the whole HTML body.
- depends on: SRUN-02 (the health part of the model). #275, fixed first. It changes what `getActiveRuleCount` returns when its read fails, and the "Active rules in DB" line of the digest's date part (email.ts:226-230), which is `date.activeRules` in the model. It lands first on its own `fix/275` branch. This finding does not change behavior. Record the goldens step 1 adds after it lands. PIPE-14 proposed "split email.ts". This finding replaces that split with named pieces.
- size: about 300 lines removed (strip and tables-for logic, duplicate aggregation, duplicate classification), about 2,400 moved / 6 new files, 10 test files re-pointed
- risk: medium. Text output is byte-pinned by tests. HTML has no full pin until T5 and step 1. No output changes: the text still prints the "Price (N calls) by source" block and the category batch block twice, because dropping the duplicates would change existing output and is not done (D10 in #69). No scraper rule changes. This is not MODIFY in the CLAUDE.md sense.
- verdict: do. It removes the string-parsing coupling between the two renderers, which is the reason the HTML part is hard to change.

### SRUN-02 Classify health once and derive tiers, headline and escalation from that one result
- kind: implicit-contract
- where: apps/scraper/src/lib/digest/email.ts:796-798 (`needsAction`), :801-803 (`isParserBreak`), :810-838 (`hasEscalatedHealth`), :1010-1268 (`classifyHealth`), :1283-1501 (`renderHealthSection`), :1539-1601 (the headline ladder in `computeHighlights`), :2748-2758 (`hasContent` renders the section to test for null)
- now: three functions each walk `health` and decide what is urgent. `hasEscalatedHealth` has 8 rules (failed sources, fetch failures to act on, structure breaks, learned rules that threw, failed rule reads, a failed `scraper_runs` read, failed Eventbrite cleanup, zero streaks). `classifyHealth` (259 lines, 55 branches) splits items into act, watch and fine, and its comment says "act is exactly the set that escalates" (:1005), which a test pins. `computeHighlights` has a 14-step if/else ladder that picks the headline from its own filters. The blocked-versus-scattered-versus-404 split has a helper, `needsAction` (`status !== 404 && !scattered`), used by `hasEscalatedHealth`, `classifyHealth`, `renderHealthSection` and the ladder (:813, :1033, :1423, :1546). The scattered and 404 lists, though, are split once in `renderHealthSection` and again in the ladder (:1424-1425, :1547-1548), and `status === 404` is written 3 times (:1233, :1425, :1547). The three structure-warning flags (`truncation`, `skippedCheck` and the `kind: "database"` #237 added) are tested 17 times on 14 lines of `email.ts`, and `isParserBreak` wraps "none of the three" in a helper that is called twice more. Example: on 2026-10-13 the headline named a 1-day zero as "dry 3+ days" because the ladder filtered sources differently from the tiers (comment at :1549-1552). `renderHealthSection` (219 lines, 66 branches) also re-tests 13 emptiness conditions to decide whether the section exists (:1297-1312), and `sendScrapeDigest` renders the whole section only to compare it with null.
- target shape: `lib/digest/health-summary.ts` exports `classifyHealth(health): HealthReport | null`, which is pure.

```ts
type HealthCause =
  | "failed" | "dry" | "zero" | "blocked" | "scattered" | "break" | "budget" | "skipped-check"
  | "database" | "runs-read" | "rule-read" | "rule-threw" | "cleanup-failed" | "cleanup-done"
  | "ceiling" | "not-found" | "occurrence-fallback" | "history-save" | "expected-empty"

interface HealthItem { cause: HealthCause, sources: string[], line: string, fix?: string, days: number, count?: number }

interface HealthReport {
  preface: { kind: "read-error", error: string } | { kind: "first-run" } | null
  act: HealthItem[]
  watch: HealthItem[]
  fine: HealthItem[]
  cleared: string[]
  details: { breaks: StructureDetail[], database: StructureDetail[], truncations: StructureDetail[], blocked: FetchDetail[], scattered: FetchDetail[], notFound: FetchDetail[] }
  headline: string | null   // first cause in HEADLINE_ORDER present in the items
  escalated: boolean        // act.length > 0
}
```

  `HEADLINE_ORDER: readonly HealthCause[] = ["failed", "dry", "blocked", "break", "database", "budget", "rule-read", "runs-read", "cleanup-failed", "rule-threw", "zero", "scattered", "ceiling", "not-found"]` replaces the ladder, in the ladder's current order. `hasEscalatedHealth(health)` becomes `classifyHealth(health)?.escalated ?? false`. `renderHealthSection` only formats a `HealthReport`. A null report means no section and no health content.
- steps:
  1. Add a test that, for every fixture in `email-health-summary.test.ts`, the headline equals the first `HEADLINE_ORDER` cause. It must pass against today's code.
  2. Add `cause` and `sources` to `HealthItem` inside today's `classifyHealth`. The top already splits the blocked list with `needsAction` (:1033). Split the scattered and not-found lists in the same place. `renderHealthSection` already splits its details by the same rule (:1423-1425, with the scattered block #240 added), so this step only moves the three lists to one producer in `classifyHealth` and makes `renderHealthSection` read them. No output change.
  3. Derive `escalated` and `headline` from the items. Delete the ladder in `computeHighlights` and the rules in `hasEscalatedHealth`.
  4. Make `classifyHealth` return null for an empty health block and the `details` groups. `renderHealthSection` and `hasContent` read them.
- pinned by: `tests/lib/email-health-summary.test.ts`, `email-escalation-markers.test.ts`, `email-warning-history.test.ts`, `email-highlights.test.ts`
- depends on: land it before SRUN-01. #295 (fix first). It changes the heading and the grouping of the fetch-failure block in the digest details (email.ts:796-798, 1084-1100, 1448-1451), so a network error with no HTTP status and a 5xx are no longer listed under "upstream rejected the request", and step 2 moves those lists into `classifyHealth`; it lands on a fix/295 branch and merges into the integration branch before this finding. This finding changes no behavior.
- size: about 110 lines removed / 1 file, then moved by SRUN-01
- risk: low. The text is pinned line by line by the health tests.
- verdict: do

### SRUN-03 Replace the eleven module-level run stores with one run context and one lifecycle
- kind: implicit-contract
- where: apps/scraper/src/lib/health/fetch-failure-stats.ts:66-68, apps/scraper/src/lib/health/structure-warnings.ts:66, apps/scraper/src/lib/autofix/autofix-buffer.ts:47, apps/scraper/src/lib/deepseek/deepseek-stats.ts:284-302, apps/scraper/src/lib/run/scrape-session-dedup.ts:23, apps/scraper/src/lib/health/occurrence-fallback-stats.ts:9, apps/scraper/src/lib/category/category-fix-buffer.ts:38-39, apps/scraper/src/lib/rules/rule-engine.ts:39-119 (`ruleTableReads` and the date instance), :147-167, apps/scraper/src/lib/price/price-runner.ts:33, apps/scraper/src/lib/category/category-keyword-cache.ts:42, apps/scraper/src/lib/run/orchestrator.ts:299-342, apps/scraper/src/lib/run/run-daily.ts:91-115, apps/scraper/src/index.ts:80-96, :143-146, apps/scraper/src/audit.ts:53-63
- now: a run fills module-level variables and `runScrapers` reads them at the end. Each store is reset at a different point, and nothing ties the resets together.

| Store | Writers | Reader | Reset | The next run in the same process |
| --- | --- | --- | --- | --- |
| `failures`, `urlsByKey` (fetch-failure-stats.ts:66-68) | `recordFetchFailure` in 13 source files, `recordSweepFailures` in `cleanup-eventbrite.ts`, `luma.ts`, `meetup.ts` and `stb.ts` | `drainFetchFailures` in `buildHealth` (orchestrator.ts:172) | at drain only | when this run throws before the drain, its failures reach the next digest |
| `warnings` (structure-warnings.ts:66) | 12 sources, `kallang-detail.ts`, 2 handlers, `abandoned-rows.ts`, `ended-rows.ts` | `drainStructureWarnings` (orchestrator.ts:173) | at drain only | same as above |
| `state` (autofix-buffer.ts:47) | `runner.ts:39` (`recordTotalProcessed`), `inline-autofix.ts`, `category-fix.ts`, `sources/eventbrite.ts` | `drainAutoFix` (orchestrator.ts:213) | at drain only | same as above, `totalProcessed` and every item list merge across runs |
| 18 `let` counters (deepseek-stats.ts:284-302) | `deepseek.ts`, `category-fix.ts`, `onsale-extract.ts`, `auto-fix.ts`, `inline-rule-learning.ts`, `upsert.ts`, `sources/eventbrite.ts`, `sources/sistic.ts` | `getStats` (orchestrator.ts:233, audit.ts:304) | `resetStats` AFTER the send (orchestrator.ts:336) | a throw before :336 carries spend into the next digest |
| `dedupMap` (scrape-session-dedup.ts:23) | `dedupedDeepSeekCall` in `inline-autofix.ts` | same | at START of `runScrapers` (:303) | no effect |
| `hits` (occurrence-fallback-stats.ts:9) | `upsertOccurrences` (upsert.ts:516) | `buildHealth` (orchestrator.ts:192) | at START (:304) | no effect |
| `buffer`, `inFlight` (category-fix-buffer.ts:38-39) | `enqueueSuspicious` (upsert.ts:440) | `flushAll` (orchestrator.ts:331) | emptied by `flushAll`, `_resetBuffer` in tests | on a throw before the flush, the next run sends the leftover events and their stats land in the next digest |
| `ruleFailures`, `loggedFailures`, `ruleReadFailures` (rule-engine.ts:147-167) | `recordRuleFailure` (`tryRules`, `price-runner.ts`), the read in `ruleTableReads` (a failed read of any of the three rule tables lands here, apart by `kind`) | `drainRuleFailures`, `drainRuleReadFailures` in `buildHealth` (orchestrator.ts:174-175) | at drain only | same as the first row |
| `cache`, `failedReads` (rule-engine.ts:45-46, one pair per `ruleTableReads` instance), date instance `dateRuleReads` (rule-engine.ts:88) | `loadRules` | the `tryRules` call in `date-handler.ts` | `clearRuleCache` at the start of `runScrapers` (orchestrator.ts:310, #239), also called by `audit.ts:63` and `scripts/audit-rules.ts:138` | no effect |
| price instance `priceRuleReads` (price-runner.ts:33) | `loadPricePatterns` (through `tryPricePatterns`, called by mandai and stb) | `tryPricePatterns` | `clearPricePatternCache` at the start of `runScrapers` (orchestrator.ts:311, #239), also called by audit's `runPriceFix` after it fixes rows (price-auto-fix.ts:228) | no effect |
| category instance `keywordReads` (category-keyword-cache.ts:42) | `loadCategoryKeywords` (upsert.ts:167) | categorization in `upsertEvents` | `clearCategoryKeywordCache` at the start of `runScrapers` (orchestrator.ts:312, #253), also called after `processBatch` learns keywords (category-fix.ts:719) | no effect |

  Two runs do share a process. `--cron` mode starts a run at startup and another every day at 03:00. `startDailyCron` (run-daily.ts:91-115, added for #90) skips a tick while the previous run is still going, so runs do not overlap, but they run one after another in the same process. `--cron` is used only by a long-running local process; production runs `--mode all`. The entry points also disagree on the tail. `runScrapers` starts by clearing session dedup, the fallback counter and the three rule-table caches, and ends by flushing the category buffer, draining everything and resetting stats. `--source` mode (index.ts:80-96) calls `runScraper` once per name, one after another, and does none of that, so a residual of fewer than 20 suspicious events waits for the next daily run, which queues it again (B23b checked this: true, not a defect, and handed the uneven tail to this finding to write down). `runAuditScrapers` (audit.ts:53-59) also skips the flush and the session-dedup clear, and `runValidationAndAutoFix` clears only the date rule cache (audit.ts:63). The rule "after `runScraper`, flush the category buffer and drain the stores" lives only in `runScrapers`. Rows 1 to 4, 7 and 8 matter only in cron mode after a run throws. The other five rows are cleared at the start of every run.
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
  readonly ruleFailures: RuleFailureLog         // ruleFailures, loggedFailures, ruleReadFailures
  readonly ruleReads: { date: RuleTableReads<DateFormatRule>, price: RuleTableReads<PricePattern>, category: RuleTableReads<CategoryKeyword> }   // the three ruleTableReads instances
  occurrenceFallbackHits: number
}
export function beginRun(): RunContext          // throws RunInProgressError when one is open
export function currentRun(): RunContext        // throws when none is open
export async function endRun(run: RunContext): Promise<RunSignals>   // flushAll and snapshot every log in today's order, then close
```

  The existing `record*` functions keep their signatures and become one-line delegates (`currentRun().fetchFailures.record(f)`), so the roughly 110 call sites in sources and lib (measured with `rg`) do not change. Every store keeps today's reset point: `beginRun` does the clears `runScrapers` does at its start today (session dedup, the fallback counter, the three rule-table caches), and `endRun` flushes and drains in today's order, resetting stats only after the send. The mid-run clears at `category-fix.ts:719` and `price-auto-fix.ts:228` stay and clear the matching instance in `currentRun().ruleReads`. `lib/run/session.ts` exports `runSources(sources: readonly SourceEntry[], opts: RunOpts): Promise<RunOutcome>`, and `runScrapers`, the `--source` branch and `runAuditScrapers` all call it. `opts` states each entry point's tail and run order as they are today (`--source` runs the sources one after another, and neither `--source` nor audit flushes or clears session dedup), so the difference between the tails is written in one place. Audit's `main` runs from `runAuditScrapers` to `getStats()` (audit.ts:268-304) inside one run: `beginRun` comes before `runAuditScrapers`, `endRun` comes after `getStats()` is read, and the audit entry of `runSources` does not close the run. `runValidationAndAutoFix`, `runCategoryFix` and `runPriceFix` run after the scrape, call DeepSeek and record stats, so a run that closed when the scrape ended would make `currentRun()` throw. Making `--source` and audit flush the category buffer too would send more DeepSeek calls and rewrite stored categories, which would change existing output and is not done (D10 in #69). When a run throws, `endRun` does not drain, so what was not drained still reaches the next digest in the same process, and `runSources` uses try/finally only to close the run marker. Emptying every store after a throw would change the next digest in cron mode, which would change existing output and is not done (D10 in #69). `startDailyCron` already keeps runs from overlapping, so `RunInProgressError` is only a backstop assertion. `AsyncLocalStorage` isolation is not needed for this. Add it only if runs must ever overlap on purpose.
- steps:
  1. Add `tests/lib/run-lifecycle.test.ts`. It records into every store, runs `runScrapers`, and asserts each store is emptied at today's reset point (at start, at drain, after the send), and that when `runScrapers` throws before its tail (for example a stubbed `flushCategoryBuffer` that throws, orchestrator.ts:331) the stores it did not drain still hold their data. It also pins that `--source` and `runAuditScrapers` do not flush and do not clear session dedup today, and that the DeepSeek stats audit records after the scrape still show in the `getStats()` it reads. It must pass against today's code.
  2. Add `run-context.ts` with the logs as classes holding today's logic, and make the module functions delegate to `currentRun()`. Keep the test-only reset helpers as `beginRun` and `endRun` wrappers.
  3. Add `runSources`. Port `runScrapers`, then the `--source` branch, then `runAuditScrapers`. #239 and #253 already clear the three rule-table caches per run (orchestrator.ts:310-312). This step moves the three `ruleTableReads` instances into `RunContext.ruleReads`, with no behaviour change.
- pinned by: `tests/lib/orchestrator.test.ts`, `tests/lib/fetch-failure-stats.test.ts`, `tests/lib/structure-warnings.test.ts`, `tests/lib/scrape-session-dedup.test.ts`, `tests/lib/rule-engine-failure-visibility.test.ts`, `tests/lib/rule-engine-read-failure.test.ts`, `tests/lib/price-runner-read-failure.test.ts`, `tests/lib/category-keyword-cache-read-failure.test.ts`, `tests/runner.test.ts`, `tests/run-daily.test.ts`, `tests/audit.test.ts`. The lifecycle test in step 1 is new.
- depends on: #276, fixed first. It changes the line where `recordRuleFailure` turns a thrown value into a string (rule-engine.ts:215, which converts for both `tryRules` and price-runner.ts:71), and this finding moves the body of `recordRuleFailure` into `RuleFailureLog`. It lands first on its own `fix/276` branch. This finding does not change behavior. Also land this finding before SRUN-07, whose result joins its `RunSignals`.
- size: about 60 lines removed (scattered resets), about 300 moved / 12 files
- risk: medium. Many test files call the reset helpers directly, and a delegate that throws with no open run would break tests that record outside a run. Step 2 needs a test-only ambient run. Production code records outside a run too: `scripts/backfill-category.ts:72` calls `loadCategoryKeywords`, and so do the frozen `scripts/seed-tech-keywords.ts` (`loadCategoryKeywords`) and `scripts/migrate-residual-flags.ts` (`processAutoFix`, which records DeepSeek stats). The frozen scripts cannot change, so before step 2 switches the delegates it must settle what these calls do with no open run (for example fall back to a process-level run) instead of having `currentRun()` throw. No behaviour changes. No scraper rule changes.
- verdict: do for one context and one lifecycle. leave for `AsyncLocalStorage`.

### SRUN-04 Split `upsertEvents` into a pure plan and a thin IO shell
- kind: long-function
- where: apps/scraper/src/lib/store/upsert.ts:89-470
- now: 382 lines, 65 branches, depth 3. It does 13 jobs in order with shared locals (`existingMap`, `firedKeywords`, `hintLifted`, `skippedEnded`, `nowMs`, `writtenIds`, `failures`):
  1. Return early when empty (:93).
  2. Take `source = events[0].source` (:95). Every caller must pass a single-source batch, and nothing checks that.
  3. Dedup by `source_id` (:97-104). Pure.
  4. Read stored rows for the no-clobber fallbacks, 50 ids at a time, and throw `UpsertEventsError` when any chunk fails (:106-158, the fix for #89 and the chunked read #178 added). IO.
  5. Load category keywords (:167). IO, cached, and a failed read leaves the batch with the built-in keywords alone (#253).
  6. Build each row (:182-279): strip `_` keys and repair UTF-16, recompute `is_free`, write empty prices on a free row, categorize with the source's category hint (mutates `firedKeywords` and `hintLifted`), derive the schedule pattern, add the currency and sold-out defaults, tag affiliate URLs, apply no-clobber patches. All of this is pure given the stored rows, the keywords and the column flag.
  7. Select the occurrence-backstop targets and count the ended skips (:302-318). Pure given `nowMs`.
  8. Run the occurrence backstop through `mapWithConcurrency` (:319-336). DeepSeek IO that mutates `_pendingOccurrences` on the caller's objects. The source later reads that mutation in `persistPendingOccurrences`, called from its `afterWrite` callback, which is an unwritten contract between two modules.
  9. Group the rows by key set and send one upsert-and-select per group, recording a failed group and going on to the next (:357-378, #186). IO.
  10. Touch the fired keywords (:383). IO.
  11. For each suspicious returned row, or a row the hint lifted (:399-449): read the category cache, apply the cached answer (merged with the hint's categories for a lifted row) or enqueue into the global buffer, record a stat. IO plus two global stores.
  12. Call `afterWrite` with the events whose rows were written (:451-453).
  13. Count created and updated, and when a group failed, throw `UpsertEventsError` with the written counts last (:455-469). Pure plus a throw.
  Example of the difficulty: to answer "why did this row lose a column's value" a reader must know that step 6 adds the no-clobber patch only to rows whose stored state is known, and that step 9 groups by key set exactly so a row writes only the columns it carries.
- target shape:
  - `lib/store/upsert-plan.ts`, all pure and testable without mocks:
    - `planUpsert(events: EventInsert[], ctx: { stored: ReadonlyMap<string, StoredRow>, keywords: CategoryKeyword[], onSaleColumns: boolean, nowMs: number }): UpsertPlan`
    - `interface UpsertPlan { source: string, rows: EventRow[], firedKeywords: ReadonlySet<string>, hintLifted: ReadonlySet<string>, backstopTargets: ScraperEvent[], skippedEnded: number }`
    - `interface StoredRow { id: string, image_url: string | null, on_sale_at?: string | null, is_sold_out?: boolean, is_sold_out_known?: boolean }`
    - Helpers: `singleSource(events): string` (throws on a mixed batch), `dedupeBySourceId`, `toUpsertRow(insert, ctx)`, `applyNoClobber(row, stored, onSaleColumns)`, `selectBackstopTargets(events, nowMs)`, `groupByKeySet(rows)`
  - `lib/store/upsert.ts` keeps the shell: `readStoredRows(source, ids): Promise<Map<string, StoredRow>>` (today's chunked read, throwing `UpsertEventsError` on an error), then `planUpsert`, `runOccurrenceBackstop(plan.backstopTargets)`, `writeByKeySet(groupByKeySet(plan.rows))` (returns the written rows, the written ids and the failures), `touchCategoryKeywords`, `routeSuspiciousCategories(written, plan.hintLifted)`, `afterWrite`, then the counts, throwing when a group failed. `routeSuspiciousCategories` holds step 11 and lives beside `category-fix-buffer.ts`, because it is category logic.
  - `deriveSchedulePattern`, `toEventInsert` and `mergeCachedCategory` move into the plan file unchanged. `upsertOccurrences` stays where it is.
  - The `_pendingOccurrences` mutation stays (it goes once SSRC-01's `defineSource` owns occurrence persistence), but `runOccurrenceBackstop` names it in its signature: `(targets: ScraperEvent[]) => Promise<void>  // writes target._pendingOccurrences`.
- steps:
  1. Extract `planUpsert` and its helpers with today's logic. `upsertEvents` calls it. No test changes.
  2. Add direct unit tests for `planUpsert` (no-clobber matrix, a free row clearing prices, the category hint, grouping by key set, the ended skip) and drop the equivalent mocked-Supabase cases only where they duplicate.
  3. Move step 11 into `routeSuspiciousCategories`.
  4. Add `singleSource` with a test for a mixed batch.
- pinned by: `tests/lib/upsert.test.ts`, `tests/sources/sports-hub-category-upsert.test.ts`, and every source test that mocks `upsertEvents`
- depends on: #272, fixed first. It either drops the explicit `review_status: null` that sistic and onepa put on every row, or adds a no-clobber rule to `upsertEvents` (no null written over a stored `confirmed`). The second way changes exactly the stored columns step 4 reads and the no-clobber patch of step 6, and the owner picks one of the two. It lands first on its own `fix/272` branch. This finding does not change behavior. After SSRC-01, `defineSource` in `lib/run/source-run.ts` calls `upsertEvents`.
- size: about 20 lines removed, about 280 moved / 3 files
- risk: medium. All pure moves, not MODIFY. Two invariants must hold: one request per key set (a merged request writes a row's missing column as NULL, #186), and a failed stored-row read throws for the whole batch and writes nothing. `tests/lib/upsert.test.ts` pins both.
- verdict: do

### SRUN-05 Make `dedup` a pure decision over rows plus an idempotent apply step
- kind: long-function
- where: apps/scraper/src/dedup.ts:86-302, :305-320 (`writeStatus`)
- now: 217 lines, 51 branches, depth 5. In order: page through every `active` and `duplicate` row (:116-131, a failed read throws and writes nothing), mark by canonical URL across sources (:152-175), bucket by `dateKey` and compare every pair (:178-284) with a same-source branch (venue variant or same-time fuzzy, keeper chosen by `staleOfPair` and the last run's status) and a cross-source branch (URL or title, keep by priority), then diff against the statuses read and write only the rows that change, hiding before reviving (:287-297). All decisions push into one mutable `toMark: string[]`, which is also read inside the pair loop (`toMark.includes`, :248, linear per pair), and only becomes a `Set` after the loop (:287).
  - The apply step is already idempotent: it reads before it writes, `writeStatus` matches the status it read, and a failed write throws (the fixes for #78 and #129). What is left is that the decision and the IO share one function.
  - Example of the difficulty: to know why a row is a duplicate, a reader traces which of three passes pushed its id and whether an earlier pass already pushed its pair. The decision keeps no reason, only a log line.
- target shape: `lib/dedup/plan.ts`, pure:
  - `type DuplicateReason = "canonical-url" | "same-day-url" | "title-match" | "same-source-series" | "same-source-republish"`
  - `interface DuplicateMark { id: string, keeperId: string, reason: DuplicateReason, date?: string }`
  - `planDuplicates(rows: DedupRow[]): DuplicateMark[]` calls `markByCanonicalUrl(rows)`, then `markSameDay(rows, marked: ReadonlySet<string>)`, which calls `sameSourcePair(a, b)` or `crossSourcePair(a, b)` per pair, each returning `DuplicateMark | null`.
  - `diffDuplicates(rows: DedupRow[], marks: DuplicateMark[]): { hide: string[], show: string[] }`, which is the diff at :287-293.
  - `src/dedup.ts` keeps the shell: today's paged read as it is, then plan, diff, then `writeStatus` in chunks, logging from the marks. That read stops on `count ?? 0` (dedup.ts:131), which is not the exit rule of `fetchAllPages`, and neither PWD-01 nor PIPE-05 in #147 migrates it. Moving it to `fetchAllPages` would change its exit behaviour, which would change existing output and is not done (D10 in #69).
  - `sourcePriority`, `staleOfPair` and `dateKey` move into the plan file. `SOURCE_PRIORITY` see SRUN-09.
- steps:
  1. Extract `planDuplicates` with the three passes and push order. `tests/dedup.test.ts` stays green.
  2. Extract the diff at :287-293 as `diffDuplicates`.
  3. Replace `toMark.includes` with the `marked` set.
- pinned by: `tests/dedup.test.ts` (1,347 lines), `tests/dedup-pagination.test.ts`, `tests/lib/dedup-utils.test.ts`
- depends on: PIPE-17's `stripVenueSuffix` reuse (P3 group 3g). #183 (fix first). Its fix (sportshub's UTC-midnight placeholder, PR #233) changes how `dateKey` buckets and is not merged. This finding lands after it.
- size: about 20 lines removed, about 180 moved / 3 files
- risk: low. The decision logic is a move, and tests already pin the apply order (`tests/dedup.test.ts` has cancelled-row and failed-write cases).
- verdict: do

### SRUN-06 Replace the structure warning's three optional flags with one kind union
- kind: weak-type
- where: apps/scraper/src/lib/store/abandoned-rows.ts:82-132 (`recordStructureWarning({ selector: ABANDONED_ROWS_SELECTOR })` at :115), apps/scraper/src/lib/store/ended-rows.ts:134-161 (`recordStructureWarning` with `kind: "database"` at :146), apps/scraper/src/sources/sentosa.ts:83, apps/scraper/src/lib/health/structure-warnings.ts:25-63, apps/scraper/src/lib/digest/email.ts:128-211, :801-803, :1121-1157, :1359-1361, :1555-1560, apps/scraper/src/lib/health/health-history.ts:125-133, :318-340
- now: `StructureWarning` encodes five kinds in three optional fields: `truncation?: "upstream" | "budget"`, `skippedCheck?: string` (a check that did not run, which `reportAbandonedRows` files when it read only part of the listing, :87-97), and the `kind?: "database"` #237 added (the page parsed and a later Supabase read or write failed, used by `loadUnendedRowIds` and sentosa's stale-row sweep). None of the three means a parser break. `email.ts` tests the three fields 17 times on 14 lines as `!w.truncation`, `=== "budget"`, `!== "upstream"`, `!w.skippedCheck` or `w.kind === "database"`, `isParserBreak` (:801-803) wraps "none of the three" in a helper, and `health-history.ts:330` tests `skippedCheck` once more. `reportAbandonedRows` files a stale-row signal as a parser break (with no flag), so `classifyHealth` gives it "the page loaded, but the parser could not read it" and "Re-read a live page and update the parser; do not loosen it" (:1150-1155), the headline says "parser structure changed: sportshub" (:1568), and the details print it under "Parser structure changed" with `expected: abandonedRows` (:1365, :1375). The real fix is `scripts/retire-abandoned-rows.ts`, which the digest never names. In `ScrapeDigest.health`, `ruleFailures`, `ruleReadFailures` and `eventbriteCleanup` are already written as `X & { history?: SignalHistory }`, while `fetchFailures`, `structureWarnings` and the `zeroStreaksReadFailure` #238 added still declare `history` inline (:139, :141-156, :164-179).
- target shape: keep the recording API as it is (its callers are in sources). Normalise at drain.

```ts
// lib/health/structure-warnings.ts
export type HealthWarning =
  | { kind: "break", source: string, selector: string, detail: string, url?: string, sample?: string, count: number }
  | { kind: "database", source: string, step: string, detail: string, sample?: string, count: number }
  | { kind: "truncation", by: "upstream" | "budget", source: string, selector: string, detail: string, url?: string, count: number }
  | { kind: "skipped-check", check: string, source: string, detail: string }
export function drainStructureWarnings(): HealthWarning[]
```

  `ScrapeDigest.health` uses `WithHistory<FetchFailure>[]` and `WithHistory<HealthWarning>[]` (export `WithHistory<T> = T & { history?: SignalHistory }` from `health-history.ts`, and use it for the other fields). Abandoned rows are still recorded as `break` and still render under "Parser structure changed". Giving them their own kind (`abandoned-rows`), `recordAbandonedRows` and new classifier lines (such as the fix "Run `pnpm retire:abandoned` for this source") would change the digest's wording, which is existing output, and is not done (D10 in #69). `structureWarningSignal` must keep emitting today's key for each kind (`structure|<source>|break|…` for abandoned rows and for `database`, which #237 kept on the parser-break key on purpose so that running day counts carry on), and `carriedSignals` (health-history.ts:318-340) must keep holding the last warnings of a skipped check, or every open warning reads NEW the day this lands.
- steps:
  1. Add the union and normalise inside `drainStructureWarnings`. Switch these 17 tests and `isParserBreak` in `email.ts` to `kind`. Abandoned rows still render as `break`, so the output does not change. Pin the health-history key with a test.
- pinned by: `tests/lib/abandoned-rows.test.ts` (asserts `selector: "abandonedRows"`, which stays), `tests/lib/structure-warnings.test.ts`, `tests/lib/health-history.test.ts`, `tests/lib/email-health-summary.test.ts`, `tests/lib/ended-rows.test.ts`, `tests/sources/sentosa.test.ts`
- depends on: SRUN-02
- size: about 20 lines removed / 3 source files (`structure-warnings.ts`, `email.ts`, `health-history.ts`) plus tests
- risk: low. No output change. The snapshot key must not change.
- verdict: do, the typing only. Abandoned rows still read as a parser break in the digest, because changing that wording would change existing output and is not done (D10 in #69).

### SRUN-07 Extract the Eventbrite cleanup assembly into `runPostScrape`
- kind: missing-boundary-parse
- where: apps/scraper/src/lib/store/cleanup-eventbrite.ts:17 (`PRUNE_LIMIT`), :63-126 (`pruneCancelledEventbriteEvents`), apps/scraper/src/lib/run/orchestrator.ts:314-330
- now: the purge and the 404 sweep both reach the digest. Each step returns `EventbriteCleanupFailure`s, and `runScrapers` assembles them into one `EventbriteCleanup` (orchestrator.ts:325-330) for `buildHealth`: a failure is a Needs action item, and the counts are one line under No action needed. HEAD failures go through `recordSweepFailures`, where scattered failures only watch and a 403 or more than a tenth of the pages escalates (the fixes for #116 and #115). What is left: the sweep reads at most `PRUNE_LIMIT = 500` rows with no order (:17, :69-75), so the database decides which 500 get checked, and the cap is never reported, which is defect #288. With more than 500 active Eventbrite rows, the extra rows may never be checked. The cleanup assembly sits in the middle of `runScrapers` (:314-330) with no function of its own.
- target shape: `lib/run/post-scrape.ts` exports `runPostScrape(): Promise<EventbriteCleanup>`, which takes orchestrator.ts:314-330, and its result joins `RunSignals` (SRUN-03). Reporting the cap is not added here: it is defect #288 and comes with its fix, and this finding moves the assembly as fixed. The query keeps no order. Ordering by `updated_at` ascending would rotate the cap through the rows, but it changes which rows are checked each day, which would change existing output and is not done (D10 in #69).
- steps:
  1. Extract `runPostScrape` and call it from `runScrapers`. No behaviour change.
- pinned by: `tests/lib/cleanup-eventbrite.test.ts`, `tests/lib/orchestrator.test.ts`
- depends on: SRUN-03. #288 (fix first). It makes the 404 sweep report that it reached its cap (cleanup-eventbrite.ts:17, 69-75, 124-125), and the report passes through the assembly this finding moves (orchestrator.ts:314-330); it lands on a fix/288 branch and merges into the integration branch before this finding. This finding changes no behavior.
- size: about 17 lines moved / 2 files (1 new)
- risk: low. A pure move, no behaviour change. The unreported cap is defect #288, whose body says how to decide that the cap was reached.
- verdict: do, only the `runPostScrape` extraction is left. Reporting the cap would change existing output and is not done (D10 in #69).

### SRUN-08 The extraction report compares timestamps as strings in a shape the database never returns
- kind: missing-boundary-parse
- where: apps/scraper/src/lib/health/extraction-report.ts:36-87 (`buildExtractionReport`, the check at :69)
- now: date-only rows are counted with `isSGTMidnight` from `@sg-today/types`, and they are counted only, never added to `failed_events`. The stored key is still `midnight_utc`. The admin runs page labels it "date only" (apps/web/app/admin/runs/page.tsx:190, :435, :501), and the AI Audit table's label is "Date-only (00:00 SGT)" (:758, #244), which matches the count. sportshub's UTC-midnight placeholder is not SGT midnight, so it still counts as timed. That belongs to #183 (PR #233, not merged).
- verdict: fixed by #92 (PR #179), no refactoring work left.

### SRUN-09 Source identity is a bare string repeated in five lists
- kind: weak-type
- where: apps/scraper/src/lib/run/orchestrator.ts:264-290 (`ALL_SOURCES`), apps/scraper/src/lib/run/scraper-schedule.ts:85-154 (`SCHEDULES`), apps/scraper/src/dedup.ts:18-40 (`SOURCE_PRIORITY`, `sourcePriority`), apps/scraper/src/lib/health/zero-streaks.ts:31 (`KNOWN_EMPTY_SOURCES`), apps/scraper/src/lib/store/affiliate.ts:12-13
- now: each list types the source as `string`. A test pins `ALL_SOURCES` to `SCHEDULES`, but nothing pins `SOURCE_PRIORITY`. A new source missing from it gets `sourcePriority = -1` and silently loses every cross-source tie (`tests/dedup.test.ts:1298-1300` pins -1 as intended). `affiliate.ts:13` tags a `klook` source that does not exist. Example: adding a source means editing four files, and only two of them fail a test when you forget.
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
- where: apps/scraper/src/lib/ (74 files plus `handlers/`), apps/web/lib/scraper-schedule.ts:15 (`apps/web/lib/admin/scraper-schedule.ts` once SWL-17 in #145 has landed)
- now: 74 files sit side by side. A reader cannot tell from the listing that `fetch-failure-stats.ts`, `structure-warnings.ts`, `zero-streaks.ts` and `health-history.ts` are one subsystem, or that `deepseek-cache.ts`, `deepseek-category-cache.ts` and `deepseek-onsale-cache.ts` share key and TTL semantics. Per-run stores, DB writers, pure parsers and migration flags interleave alphabetically. The three module docs had to invent the grouping in prose.
- target shape: the tree in `## Target layout` below. 16 directories, basenames unchanged, `handlers/` unchanged plus `kallang-detail.ts`.
- steps:
  1. Leave frozen files out of `lib-moves.json`. `partition.ts` (PIPE-13), `inline-rule-learning.ts` (DATE-04) and `seed-tech-keywords.ts` (OPS-10) stay in `lib/` and get only their import paths rewritten. Frozen code allows only the mechanical edits the build needs. The rule is in the dead-code work unit.
  2. Write `scripts/refactor/move-lib.mjs` with a checked-in `lib-moves.json` (old path to new path). It runs `git mv` for each file, then rewrites every relative specifier in `apps/scraper/{src,tests,scripts}` and in the web re-export. The web re-export is `apps/web/lib/scraper-schedule.ts` today and `apps/web/lib/admin/scraper-schedule.ts` once SWL-17 in #145 has landed, and then its specifier has one more `../`. That covers `from "…"`, `import("…")`, `vi.mock("…")`, `vi.doMock("…")`, `vi.importActual("…")` and `vi.unmock("…")`. Each specifier is resolved against the importer's old location, mapped through the table, and re-relativised from the importer's new location, keeping `.js`.
  3. In the same script, fail if any relative specifier in those trees does not resolve to an existing file. `tsc` checks static imports but not `vi.mock` strings, and a `vi.mock` of a path nothing imports silently mocks nothing.
  4. Rewrite `lib/<name>.ts` references in `docs/**/*.md`, `CLAUDE.md`, `.claude/**`, `.agents/**` and code comments with the same table. Line anchors stay valid because file contents do not change. `docs/scraper-workflow.md` and `.zh-CN.md` go in the same commit.
  5. Gate: `pnpm lint`, `tsc --noEmit` in scraper and web, the full scraper vitest suite, the web unit tests, and `build:cf` (web imports `scraper-schedule.ts`).
  6. Optional second pass with the same tool: mirror the 146 top-level test files in `tests/lib/` into the same directories, leaving `tests/lib/handlers/` as it is.
- pinned by: the whole suite. The resolver check in step 3 is the guard tests cannot provide.
- depends on: every open scraper defect, fixed first (those already fixed on the integration branch no longer count): #183 (PR #233, changes `src/dedup.ts` and `sources/sports-hub.ts`), #259 (`sources/sports-hub.ts`), #260 (`lib/category/categorize.ts`), #261 (`lib/handlers/stb.ts`, `sources/stb.ts`), #262 (`sources/gardens-by-the-bay.ts`, `nparks.ts`, `nlb.ts`), #263 and #264 (`sources/stb.ts`), #265, #268 and #270 (`lib/dates/schedule-parser.ts`), #266 (`sources/eventbrite.ts`), #267 (`lib/occurrences/occurrence-text-parser.ts`), #269 (`lib/occurrences/occurrence-text-parser.ts`, `lib/dates/schedule-parser.ts`), #271 (`lib/handlers/nparks.ts`, `sources/nparks.ts`), #272 (`sources/sistic.ts`, `sources/onepa.ts`, or `lib/store/upsert.ts`), #273 (`lib/occurrences/persist-occurrences.ts`), #274 (`lib/autofix/inline-autofix.ts`), #275 (`lib/rules/active-rules.ts`, `lib/digest/email.ts`), #276 (`lib/rules/rule-engine.ts`, `lib/price/price-runner.ts`, `lib/rules/rule-safety.ts`), #277 (`lib/audit/validator.ts`, `src/audit.ts`), #280 (`sources/luma.ts`), #281 (`sources/sports-hub.ts`), #282 and #283 (`lib/category/category-fix.ts`), #284 (`lib/price/price-auto-fix.ts`), #285 (`lib/autofix/auto-fix.ts`, `lib/deepseek/deepseek.ts`, `lib/autofix/inline-autofix.ts`, `sources/sistic.ts`, `sources/eventbrite.ts`), #288 (`lib/store/cleanup-eventbrite.ts`), #289 (`sources/eventbrite.ts`), #292 (`lib/dates/date-handler.ts`), #293 and #294 (`sources/sports-hub.ts`), #295 (`lib/digest/email.ts`), #329 to #331 (`lib/rules/rule-safety.ts`), #332 (`lib/dates/schedule-parser.ts`, `lib/dates/date-utils.ts`), #333 and #335 (`lib/occurrences/occurrence-text-parser.ts`), #334 (`lib/dates/schedule-parser.ts`), #336 (`lib/dates/schedule-parser.ts`, `lib/occurrences/occurrence-text-parser.ts`). The `lib/` files they change are all in the move table, and the source files they change and the tests they add import `lib/`, so those specifiers get rewritten. Each lands first on its own `fix/N` branch. This finding does not change behavior. No branch that changes `apps/scraper/` may be open while it lands, refactor and `fix/*` branches alike, so it needs a window of its own. It goes before the method refactors (D6 in #69): once the defect fixes above are in the integration branch, it lands first as one mechanical commit, before the other SRUN findings (#150, #156, #157) and the PIPE content changes. New files that later findings create go straight into their subdirectory in the target layout. Reason: a move after content work forces every open branch to rebase across a rewrite of about 1,340 specifiers. A move first costs one rerun of the codemod.
- size: 71 files moved (3 frozen files stay), about 1,340 specifiers rewritten (measured with `rg`: 667 static imports, 358 `vi.mock` or `vi.doMock`, 316 dynamic imports, with some overlap), about 80 doc files with `lib/*.ts` references, 1 file in `apps/web`
- risk: medium. Zero logic change, but `vi.mock` paths can silently stop matching, which step 3 exists to catch. It is a large diff that is reviewed by rerunning the tool, not by reading.
- verdict: do, with the tool, never by hand

### SRUN-11 The Supabase client is untyped, so every row is cast at the boundary
- kind: missing-boundary-parse
- where: apps/scraper/src/lib/store/supabase.ts:1-12, apps/scraper/src/lib/store/upsert.ts:147-158, apps/scraper/src/dedup.ts:130, apps/scraper/src/lib/store/abandoned-rows.ts:173, apps/scraper/src/lib/health/health-history.ts:378-380, apps/scraper/src/lib/store/ended-rows.ts:104, :170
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
- where: apps/scraper/src/runner.ts:28-34, :52-63, :71-87
- now: the insert keeps `inserted.data ?? null` and drops `inserted.error`. The two `update` calls are awaited without reading `error`. A rejected insert (for example a schema drift) leaves the run with no row. `zero-streaks.ts` then treats the day as "no run" rather than dry, and `/admin/runs` shows nothing, while the console says "Done".
- target shape: read `error` on all three writes and record it through one recorder (`recordRunWriteFailure(source, step, message)`) whose output SRUN-02 shows as a watch item. The run's own status is unchanged.
- steps:
  1. Add a test where the insert returns `{ error }`, and the digest must name it.
  2. Add the recorder and the checks. The new line appears only under the existing `⚠️ Watch` section, whose heading count goes up by one. It does not enter `hasEscalatedHealth` (email.ts:810-837) or the headline, so the subject line does not change. It gets its own commit, and the PR description lists the new lines.
- pinned by: `tests/runner.test.ts`
- depends on: SRUN-03, and SRUN-02 in #157 (its `HealthReport` renders the watch item)
- size: about 15 lines / 2 files
- risk: low. It ADDs a digest line under `⚠️ Watch`; the subject and the headline do not change.
- verdict: maybe. This is a real silent path, but it is rare.

## Target layout

Basenames stay unchanged, so `rg <name>` and the docs keep working and only the directory prefix changes. Splits named in SRUN-01, SRUN-03, SRUN-04 and SRUN-05, and the files other findings create, go directly inside these directories. A file in parentheses marked "new" does not exist yet, and the parentheses name the finding that creates it; the file count given for `src/lib/` (74 files) counts only the files that exist today.

```
apps/scraper/src/lib/
  run/            one daily run: inventory, sequencing, lifecycle, CLI step
    orchestrator.ts           source inventory, run loop, digest assembly
    run-daily.ts              scrape then dedup, dedup survives a scrape failure; the --cron overlap guard
    scraper-schedule.ts       cron strings and the /admin/scrapers inventory (web imports it)
    parse-step-mode.ts        --mode argv parsing
    scrape-session-dedup.ts   share in-flight DeepSeek promises within one run
    (run-context.ts, session.ts, post-scrape.ts: new, SRUN-03 and SRUN-07)
    (source-run.ts: new, SSRC-01)
  store/          writes to the events table and the row lifecycle
    supabase.ts               service-role client
    upsert.ts                 batch upsert of events and occurrences
    upsert-error.ts           error that carries the fetched count
    well-formed-text.ts       lone-surrogate repair and safe truncation
    affiliate.ts              UTM and affiliate params on outbound URLs
    ended-rows.ts             ended rows: those a detail scraper may skip, and those sistic still writes back
    abandoned-rows.ts         future rows the listing stopped naming
    cleanup-eventbrite.ts     ToS purge and 404 soft-cancel
    (upsert-plan.ts: new, SRUN-04)
  dedup/          cross-source duplicate marking helpers
    dedup-utils.ts            title normalise, Jaccard, canonical URL
    (plan.ts: new, SRUN-05)
  health/         per-run failure signals and their run-to-run memory
    fetch-failure-stats.ts    refused fetches per run
    listing-failure.ts        a rejected listing request, filed by its status
    structure-warnings.ts     markup breaks, truncations and database-step failures per run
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
    (detail-override.ts: new, PIPE-07)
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
    rule-engine.ts            load, run, save rules, count throws; `ruleTableReads` also serves price rules and category keywords
    rule-safety.ts            node:vm sandbox
    rule-validator.ts         checks before a rule is saved
    active-rules.ts           active rule count for the digest
    (learned-rules.ts: new, SEXT-05; date-rule-learning.ts: new, SEXT-02)
  autofix/        DeepSeek-backed repair of scraped fields
    auto-fix.ts               two-phase date fix with cache and learning
    inline-autofix.ts         date, price and occurrence backstops
    autofix-buffer.ts         per-run log of autofix outcomes
    (date-backstop.ts: new, SEXT-07)
  deepseek/       transport, call policy, accounting, answer caches
    deepseek.ts               HTTP transport, throttle, retry, prompts
    deepseek-answer-policy.ts write gate and read meaning for the date cache
    date-thinking-policy.ts   which date calls keep thinking mode
    deepseek-stats.ts         call counters, call log, token buckets
    reasoning-usage.ts        reasoning-token sum
    deepseek-cache.ts         deepseek_date_cache and the shared key hash
    deepseek-category-cache.ts  deepseek_category_cache
    deepseek-onsale-cache.ts  deepseek_onsale_cache
    (deepseek-call.ts: new, SEXT-01; date-answer.ts: new, SEXT-02; date-cached-ask.ts: new, PIPE-09)
  category/       categorisation and its repair loop
    categorize.ts             pure classifier
    category-fix.ts           suspicious check, prompt, apply, learn
    category-fix-buffer.ts    batches suspicious events by 20
    category-keyword-cache.ts paged load of category_keywords
    category-title-key.ts     title key for the cache fallback
    backfill-category.ts      add-only recompute for the backfill script
    (category-anchor.ts, category-batch.ts: new, SEXT-07)
  price/          price patterns and the DeepSeek price fix
    price-runner.ts           load, run, save price_patterns
    price-auto-fix.ts         DeepSeek price answer to applied price
    price-ask-state.ts        price_asked_at hydration
    price-prose.ts            price snippet from a description
    (price-backstop.ts: new, SEXT-07)
  onsale/         ticket release times
    onsale-parse.ts           regex release-ladder parser
    onsale-extract.ts         cache, regex, DeepSeek fallback
    on-sale-state.ts          SISTIC ids that already hold on_sale_at
    on-sale-column.ts         ON_SALE_COLUMN flag
    on-sale-tiers-column.ts   ON_SALE_TIERS_COLUMN flag
  audit/          local shadow audit only
    audit-db.ts               SQLite schema and access
    validator.ts              midnight, inverted, expired checks
    (price-verify.ts, price-verify-io.ts: new, SSOC-06; audit-retry.ts: new, SSOC-08)
  handlers/       per-source handlers, unchanged
    kallang-detail.ts         moved in: a per-source detail-page handler
    (sportshub-listing.ts, visitsg-cards.ts and the other per-source handlers: new, see the target layout in structure-scraper-sources.md)
  (lib/ root)     frozen, not moved, P8 decides
    inline-rule-learning.ts   DATE-04
    partition.ts              PIPE-13
    seed-tech-keywords.ts     OPS-10
```

Two calls I made. `date-thinking-policy.ts` goes to `deepseek/`, not `dates/`, because it decides the request shape of a DeepSeek call, like `deepseek-answer-policy.ts`. `map-with-concurrency.ts` goes to `fetch/`, because PIPE-04 makes ten fetch loops its callers. Its `DEEPSEEK_CONCURRENCY` constant stays in that file as it is: the move commit changes paths only, not file contents.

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
| listing-failure.ts | health/listing-failure.ts |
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

For the cost and the prerequisites, see SRUN-10's size, risk and depends on. Order: this move first, then SRUN-02, SRUN-01, SRUN-03, SRUN-04, SRUN-05 and the rest, each landing in its new directory. Moving `src/runner.ts` into `lib/run/` is a natural follow-up with the same tool, and it is outside this ticket's scope.

## Leave as is

- `lib/health/health-history.ts` (511 lines, longest function 80): pure core (`computeSignalHistory`, `clearedSignals`) plus an IO shell with injected `deps`. It never throws. Only the JSON cast is a gap (SRUN-11 step 1).
- `lib/health/zero-streaks.ts`: pure `computeStreaksFromRows` plus a lazy-import shell. The `+8h` `sgtDay` is PIPE-11's.
- `src/runner.ts` `runScraper` (79 lines): linear, one job, already never throws. Only the ignored write errors (SRUN-12).
- `lib/run/run-daily.ts` `runScrapeThenDedup` and `startDailyCron`: small, explicit result type, already pinned.
- `lib/health/fetch-failure-stats.ts`, `lib/health/structure-warnings.ts`: the aggregation logic is fine. Only their lifecycle moves (SRUN-03).
- `lib/fetch/map-with-concurrency.ts`, `lib/fetch/fetch.ts`, `lib/store/well-formed-text.ts`, `lib/store/upsert-error.ts`, `lib/fetch/sitemap-parser.ts`, `lib/fetch/html-utils.ts`: small, single-purpose. Callers are PIPE-04, PIPE-08 and PIPE-10's concern.
- `lib/run/scraper-schedule.ts`: a data table pinned by parity tests. SRUN-09 only adds a key type.
- `lib/dedup/dedup-utils.ts` `areDuplicates`: a short, well-tested predicate.
- `lib/store/abandoned-rows.ts` `findAbandonedRows`, `pairAbandonedRows`, `retireAbandonedRows`: clear guards, count-driven paging. No change: SRUN-06 normalises at drain only, and abandoned rows stay `break`.
- `lib/store/ended-rows.ts`: pure `hasEndedPastGrace` plus two reads. `loadEndedRowIds` is a paged read that fails open with a loud log. `loadUnendedRowIds` reads in chunks of 50 ids and files a structure warning with `kind: "database"` on a failed read (#237), which the digest gives its own heading.
- `lib/digest/email.ts` `highlightBody` (187 lines, 15 branches): a linear regex pipeline with a documented escape-first security order. SRUN-01 shrinks its input but keeps it.
- `lib/digest/email.ts` `renderCallLog`, `renderTokenUsage`, `renderBatchDetail`, `durationOf`, `historyNote`, `renderTable`: text and table formatters that survive SRUN-01 unchanged, reading report rows.
- `lib/store/upsert.ts` `upsertOccurrences`: linear, with an RPC fallback that is already counted.
- `src/audit.ts` `main` (89 lines): linear sequencing. Its extra validation pass stays as it is, and PIPE-16 only writes that down in the file header and the docs; PIPE-05 covers its stride.
- `src/scripts/audit-rules.ts` `main` (148 lines, depth 7) and the other four unreferenced scripts: they are frozen under PIPE-13 and P8 decides, so I did not propose a shape.
- `src/scripts/delete-all-events.ts`: a 44-line one-job script used by the reset-db skill.
- `lib/audit/audit-db.ts`: small SQLite accessors for a local tool.

## Could not check

- I read only the state declarations, resets and exports of `deepseek-stats.ts`, `autofix-buffer.ts`, `category-fix-buffer.ts`, `rule-engine.ts`, `price-runner.ts` and `category-keyword-cache.ts` (other slices), not every writer's body. The writer lists in SRUN-03 come from `rg -l` on each recorder name.
- `src/scripts/latest-run-audit.ts`, `backfill-eventbrite-images.ts`, `export-events.ts`, `audit-dates.ts`, and the bodies of `lib/audit/validator.ts` and `lib/partition.ts` were not reopened. PIPE-13 and PIPE-16 cover them.
- Test files were opened only for imports, sizes and the specific assertions cited. The "pinned by" lists come from those reads and from file names.
- The only code I ran was a stubbed-`fetch` call to `sendScrapeDigest` (no network) to count the duplicate text blocks and the `truncated` colouring for SRUN-01. No vitest run.
