# Structural findings: scraper extraction (dates, rules, price, category, on-sale, DeepSeek)

Slice: `apps/scraper/src/lib/` date-handler, date-thinking-policy, date-utils, sgt-time, schedule-parser, occurrence-*, persist-occurrences, parse-step-mode, auto-fix, autofix-buffer, inline-autofix, inline-rule-learning, active-rules, rule-engine, rule-safety, rule-validator, jsonld-*, json-ld-authoritative-sources, kallang-detail, deepseek*, reasoning-usage, categorize, category-*, backfill-category, seed-tech-keywords, price-*, on-sale-*, onsale-*, upcoming-releases*, and `lib/handlers/*` except `onepa-sessions.ts` and `onepa-price.ts`. Counted from `functions.tsv` and `files.tsv` with one grep filter: 75 files, 14,439 lines, 4 files over 500 lines (`deepseek.ts` 952, `category-fix.ts` 721, `occurrence-text-parser.ts` 667, `categorize.ts` 557), 373 functions, 23 over 80 lines, 7 over 25 branches, 1 over 5 parameters (`categorizeEvent`, 8). The counts include `handlers/onepa.ts`, `inline-rule-learning.ts`, and `handlers/heritage-fest-date.ts`. The first two are frozen (DATE-01, DATE-04) and P8 decides them. The third belongs to a disabled source. None of the three is edited here.

The three structural problems that matter most:

1. One DeepSeek question is asked by hand in many places. Five call types build their own request (PCD-02), and four call sites wrap the date call in their own cache read, threshold, and cache write (`auto-fix.ts`, `inline-autofix.ts`, `sources/sistic.ts`, `sources/eventbrite.ts`). The answer comes back as `DeepSeekResponse | null` cast from `unknown`, so "skipped", "failed", "no date", and "dated" are told apart by proxies (`answered`, `deepseekResponse !== null`) that two files document as already misread once. SEXT-01, SEXT-02, SEXT-04.
2. Category is computed twice and the first answer is thrown away. Twenty source call sites pass a category hint to `categorizeEvent`, and `upsertEvents` then recomputes from the bare title and overwrites it. Measured: the #63 sportshub arena rule returns `music` at the source and `others` at upsert for the same card. SEXT-03, filed as #86.
3. The "fix" layer is split by mechanism (inline vs batch vs audit) instead of by domain. `inline-autofix.ts` holds three unrelated appliers, `category-fix.ts` holds pure anchor rules next to Supabase writes, and the price-prose pipeline is pasted into two sources with a "hydrate before apply" rule that nothing enforces. SEXT-07, SEXT-08, SEXT-09.

Answers to the kickoff questions, by finding: (1) the chain order is one function but the acceptance rule and the DeepSeek layer are spread over five files, SEXT-06. (2) one rule-runner interface over all three paths is not worth it, a shared sandboxed runner plus one candidate gate for date and price is, SEXT-05. (3) a typed call descriptor with a required ceiling, SEXT-01. (4) the unparsed boundaries and their parse functions, SEXT-04. (5) the call graph and the modules I would write today, SEXT-07.

Every `where` below was opened. "Measured" means I ran it with `pnpm exec tsx` on a pure function, no network and no DeepSeek. "Inferred" means read but not run.

### SEXT-01 A typed DeepSeek call descriptor so a call cannot ship without a ceiling
- kind: missing-boundary-parse
- where: apps/scraper/src/lib/deepseek.ts:744-841 (`callDeepSeekWithFailure`, date, occurrence, learn), apps/scraper/src/lib/deepseek.ts:914-952 (`callDeepSeekPrice`), apps/scraper/src/lib/category-fix.ts:379-525 (`callDeepSeekCategory`), apps/scraper/src/lib/onsale-extract.ts:275-322 (inline in `extractOnSale`), the call kind union at apps/scraper/src/lib/deepseek-stats.ts:23, the flag bag at apps/scraper/src/lib/deepseek.ts:612-638 (`DeepSeekCallContext`)
- now: `fetchDeepSeekJsonWithUsage(body: unknown, ...)` takes any body, so a ceiling is a convention each caller must remember. The price call forgot it (PCD-01, defect #72). Three call types live in one function selected by flags: `learnRule: true` switches the prompt, the ceiling (3000 vs 2400), the deadline, the timeout retries, the thinking choice, the log tag, the outcome rule (`learnOutcomeFor` vs `outcomeFor`), and the logged kind. `ctx.kind` and `ctx.learnRule` can contradict (`{ kind: "occurrence", learnRule: true }` type-checks and logs as `learn`). `callDeepSeekWithFailure` is 98 lines, 19 branches. The truncation re-ask is written twice with different rules (deepseek.ts:809-822 raises the ceiling, category-fix.ts:453-473 drops the anchor task), and the second copy drops `reasoning` (PCD-04, defect #77). PCD-02 proposes one request builder. That removes the body literal but still lets a caller pass `maxTokens: undefined`, and it keeps the flag bag.
- target shape: one spec object per call type, and one function that runs a spec. The ceiling and the thinking choice are required fields, so a new call type does not compile without them.

  ```ts
  // apps/scraper/src/lib/deepseek-call.ts (placement follows the target layout in #144)
  export interface DeepSeekCallSpec<I, A> {
    readonly kind: DeepSeekCallKind
    readonly tag: string
    readonly system: string
    readonly prompt: (input: I) => string
    readonly maxTokens: (input: I) => number
    readonly thinking: (input: I) => "on" | "off"
    readonly deadline?: { ms: () => number, timeoutRetries: number }
    readonly parse: (raw: unknown) => A | null            // SEXT-04
    readonly onTruncated?: (input: I) => I | null          // date: raise ceiling, category: drop anchors
    readonly outcome: (answer: A | null, failure: DeepSeekFailureKind | undefined, input: I) => DeepSeekCallOutcome
  }
  export type DeepSeekResult<A> =
    | { status: "skipped", reason: "SKIP_DEEPSEEK" | "no-api-key" }
    | { status: "failed", failure: DeepSeekFailureKind }
    | { status: "answered", answer: A }
  export function askDeepSeek<I, A>(
    spec: DeepSeekCallSpec<I, A>,
    input: I,
    log: { source: string, label: string, extra?: Partial<DeepSeekCallRecord> },
  ): Promise<DeepSeekResult<A>>
  ```

  `askDeepSeek` owns the `SKIP_DEEPSEEK` and key gates (the onsale gate is added first by #76), the per-kind counter, the body, the one re-ask with summed usage (the `addUsage` from #77's fix), the parse (a null parse becomes `failure: "unparseable"`), and `recordCallDetail`. Six specs replace the flags: `DATE_SPEC`, `OCCURRENCE_SPEC`, `LEARN_SPEC` next to the date prompt (today deepseek.ts:539-592), `PRICE_SPEC` (deepseek.ts:885-912), `CATEGORY_SPEC` in category-fix.ts (`buildCategoryPrompt`, `categoryMaxTokens`), `ONSALE_SPEC` in onsale-extract.ts. `needsThinkingForCall` collapses into the three date specs' `thinking` fields. `DeepSeekCallContext` keeps only `title` and `applyFloor`. `deepseek.ts` keeps transport (`fetchDeepSeekJsonWithUsage`, throttle, `readUsage`), `sanitizeUntrusted`, and `UNTRUSTED_NOTE`. The cache stays out of the spec: the date family has its own wrapper (SEXT-02), the category cache is read per event before batching (`lib/upsert.ts:302-341`), and the on-sale cache keys on a signature the spec never sees.
- steps: (1) Add `deepseek-call.ts` with `askDeepSeek` and `ONSALE_SPEC`, switch `extractOnSale`, keep its tests green. (2) Move `callDeepSeekPrice` onto `PRICE_SPEC` with the ceiling chosen in #72. (3) Move `callDeepSeekCategory` onto `CATEGORY_SPEC` with `onTruncated` dropping the anchor task. (4) Split `callDeepSeekWithFailure` into the three date specs, keep `callDeepSeekWithFailure` and `callDeepSeek` as thin adapters until SEXT-02 removes their callers. The frozen `inline-rule-learning.ts` (DATE-04) also calls `callDeepSeek`, so that adapter stays until P8. (5) Add an architecture test that only `deepseek-call.ts` imports `fetchDeepSeekJsonWithUsage` and that every exported `*_SPEC` returns a finite `maxTokens`.
- pinned by: tests/lib/deepseek-date-thinking-routing.test.ts, deepseek-truncation-escalation.test.ts, deepseek-date-ceiling-calibration.test.ts, deepseek-split-rule-learning.test.ts, deepseek-learn-accounting.test.ts, deepseek-failure-kinds.test.ts, deepseek-call-kind-buckets.test.ts, deepseek-timeout-policy.test.ts, category-fix-thinking-disabled.test.ts, category-fix-output-ceiling.test.ts, category-fix-stats.test.ts, onsale-extract.test.ts, deepseek-onsale-stats.test.ts. They mock `fetchDeepSeekJsonWithUsage`, which stays the seam. Add first: a request-body snapshot per call type (one test file, six cases) so step 4 proves byte-identical bodies.
- depends on: #72 (price ceiling value, was PCD-01), #76 (onsale ignores `SKIP_DEEPSEEK`, was PCD-03), #77 (the re-ask drops `reasoning`; `addUsage` lands with its fix). Each defect lands first on its own `fix/N` branch. This finding does not change behavior. Supersedes PCD-02.
- size: about 150 lines removed, 120 added / 6 files plus 1 test file
- risk: medium. No rule, regex, or handler changes, so not MODIFY in the CLAUDE.md sense. The risk is a drifted body field (`thinking`, `temperature`), which the snapshot test catches.
- verdict: do. It turns the CLAUDE.md "every call sets `max_tokens`" rule from a convention into a type error, and deletes the `learnRule` flag that selects a different call.

### SEXT-02 One date-answer path: `askDate` and a `DateAnswer` union, and `processAutoFix` split in two
- kind: long-function
- where: apps/scraper/src/lib/auto-fix.ts:32-59 (`AutoFixResult`), apps/scraper/src/lib/auto-fix.ts:61-348 (`processAutoFix`), apps/scraper/src/lib/inline-autofix.ts:267-424 (`applyOccurrenceAutoFix`), apps/scraper/src/lib/inline-autofix.ts:73-110 (the reader of `answered`), apps/scraper/src/audit.ts:99-119, and in the sources slice apps/scraper/src/sources/sistic.ts:478-620 and apps/scraper/src/sources/eventbrite.ts:508-720
- now: `processAutoFix` is 288 lines, 34 branches, depth 6. It does four jobs in sequence with shared mutable locals (`ruleSaved`, `ruleSavedActive`, `ruleSaveError`): read the cache, ask phase 1, decide and cache, then run phase 2 with four gates and a save. `applyOccurrenceAutoFix` (158 lines, 24 branches) repeats the read-classify-call-build-ISO-`answerToCache`-write sequence, and so do the sistic and eventbrite blocks. Each copy differs only by a policy row:

  | site | cache key | applies at | cache floor | kind |
  | --- | --- | --- | --- | --- |
  | `processAutoFix` | `source` | 70 | 80 | date |
  | `applyOccurrenceAutoFix` | `occurrence:${source}` | 80 | 0 | occurrence |
  | sistic detail | `sistic` | 80 | 0 | date |
  | eventbrite description | `eventbrite` | 80 | 0 | date |

  The result type cannot say which of four outcomes happened. `answered` is derived at auto-fix.ts:110 as `classifyCachedDate(cached) === "answer" || cached.confidence > TRUNCATED_CONFIDENCE`. `ruleSavedActive` is always equal to `ruleSaved` because `shouldBeActive` is the constant `true` (auto-fix.ts:271). Example of the difficulty: `audit.ts:110-117` writes `needs_review` whenever `resolved` is false, which includes a skipped call, the exact reading `inline-autofix.ts:91-98` documents as the bug the `answered` field was added to fix.
- target shape:

  ```ts
  // apps/scraper/src/lib/date-answer.ts
  export type DateAnswer =
    | { kind: "skipped" }
    | { kind: "unanswered", failure: DeepSeekFailureKind, from: "cache" | "call" }
    | { kind: "no-date", confidence: number, from: "cache" | "call" }
    | { kind: "dated", confidence: number, start: string, end: string | null, from: "cache" | "call", response: DeepSeekResponse | null }
  export interface DateAskPolicy {
    cacheKey: string          // "sistic", "occurrence:gbtb"
    cacheFloor: number        // 80 or 0
    kind: "date" | "occurrence"
    applyFloor?: number       // the call-log label floor
  }
  export function askDate(text: string, policy: DateAskPolicy, ctx: { source: string, title?: string }): Promise<DateAnswer>

  // apps/scraper/src/lib/date-rule-learning.ts
  export type LearnOutcome =
    | { kind: "not-attempted", why: "below-threshold" | "not-feasible" | "covered" }
    | { kind: "no-rule" }
    | { kind: "rejected", reason: LearnRejectReason }
    | { kind: "saved", patternName: string }
  export function learnDateRule(source: string, text: string, response: DeepSeekResponse, ctx: DeepSeekCallContext): Promise<LearnOutcome>
  ```

  `askDate` is the only reader and writer of `deepseek_date_cache` on the date path, and builds ISO through `formatSgtIso` (DATE-05). `processAutoFix` becomes about 30 lines: `askDate`, then `learnDateRule` when the answer is `dated`, fresh, and at 80 or more. `AutoFixResult` becomes `{ answer: DateAnswer, learn: LearnOutcome | null }`, and `resolved` becomes a helper `isApplicable(answer, 70)`. `applyOccurrenceAutoFix` keeps its two Supabase lookups and its apply step and calls `askDate`. The sistic and eventbrite blocks call `askDate` with their policy rows (done by PIPE-09 in #170).
- steps: (1) Add `askDate` with the policy table and pin it with its own tests built from `deepseek-negative-answer-cache.test.ts` cases. (2) Move `processAutoFix` lines 97-157 and 307-347 onto it, keep `AutoFixResult` as an adapter so `inline-autofix.ts` and `audit.ts` are untouched. (3) Extract `learnDateRule` from lines 159-305 as a pure move. (4) Switch `applyOccurrenceAutoFix` to `askDate`. (5) Replace `AutoFixResult` with the union and update `applyDateAutoFix` and `audit.ts`. (6) Moving the sistic and eventbrite blocks onto `askDate` is PIPE-09 in #170 (optional). This finding leaves them alone.
- pinned by: tests/lib/auto-fix.test.ts, auto-fix-two-phase.test.ts, auto-fix-covered-skip.test.ts, auto-fix-learn-outcome.test.ts, auto-fix-rule-feasible-gate.test.ts, inline-autofix.test.ts, inline-autofix-cached-negative.test.ts, occurrence-backstop-truncation.test.ts, deepseek-negative-answer-cache.test.ts, deepseek-answer-policy.test.ts. Add first: a table test that runs each of the four policy rows through `askDate` with a mocked cache and asserts what is written.
- depends on: SEXT-01 (the date specs), DATE-04 (`inline-rule-learning.ts` is frozen until P8. It has its own gates and does not call `learnDateRule`, so it needs no edit), DATE-05 (`formatSgtIso` in `sgt-time.ts`)
- size: about 220 lines removed from lib and about 150 from two sources, about 140 added / 5 files
- risk: medium. No rule, regex, or handler changes. Thresholds and floors move into a table with the same values. The `audit.ts` needs-review write for a skipped call is a behavior change and gets its own commit and test. This step changes existing output. It waits for decision D10 in #69 and is not done by default.
- verdict: do. It is the longest function in the slice and the copy count is four.

### SEXT-03 Category is computed twice and the source's answer, with its hint, is overwritten
- kind: misplaced-logic
- where: apps/scraper/src/lib/upsert.ts:132-160 (recompute), apps/scraper/src/lib/categorize.ts:423-557 (`categorizeEvent`), the source calls at apps/scraper/src/sources/sports-hub.ts:222 and 345, apps/scraper/src/sources/stb.ts:224, apps/scraper/src/sources/nparks.ts:295, apps/scraper/src/sources/sistic.ts:1075, apps/scraper/src/sources/esplanade.ts:216 and 289, apps/scraper/src/sources/national-gallery.ts:278, apps/scraper/src/sources/nlb.ts:159, and 11 more listed by `rg -n "categorizeEvent\(" apps/scraper/src/sources`
- now: 20 source call sites compute `category`. Most pass a hint that is not the title: sportshub prefixes the CMS tag (`${tagName} ${title}`), stb and natgallery and esplanade pass `categoryHint` as the title argument, nparks passes `eventType`, sistic passes `genre` as the description. `upsertEvents` then calls `categorizeEvent(insert.title, insert.description, ...)` and writes the result over the source value (upsert.ts:157-160), so every source-side value is a dead store and every hint is lost. git blame: the recompute is 56ce9ea2 (2026-04-25, "recalculate category and is_free on every upsert"). Measured: `categorizeEvent("Entertainment Maroon 5 Asia 2027", "<desc> (National Stadium)", false, "sportshub")` returns `["music"]`, and the upsert-side call with title `"Maroon 5 Asia 2027"` returns `["others"]`. The #63 arena rule (categorize.ts:530-537) needs `Entertainment` in the title text, which only the source call carries, and its tests (tests/lib/categorize.test.ts:661-720) call `categorizeEvent` directly, so they pass while the rule never reaches a stored row. The `others` result then makes the event suspicious and pays for a DeepSeek category batch.
- target shape: compute once, at upsert, from a hint the source declares. Add `category_hint?: string | null` to `ScraperEvent` (`packages/types/src/event.ts:233`), the text the source wants classified ahead of the title. `toEventInsert` drops it. `upsertEvents` calls `categorizeEvent({ title: hintedTitle(insert, ev.category_hint), ... })`. Sources set `category_hint` and stop calling `categorizeEvent`. `EventInsert.category` becomes optional for `ScraperEvent` construction, since upsert always fills it.
- steps: (1) Add a failing upsert test: a sportshub card with tag `Entertainment` at `National Stadium` lands as `music`. (2) Add `category_hint` and use it in the upsert recompute. Green. (3) Move each source from `category: categorizeEvent(hint, ...)` to `category_hint: hint`, one source per commit with its source test. (4) Make `category` optional on `ScraperEvent` and delete the 20 source calls.
- pinned by: tests/lib/upsert.test.ts, tests/lib/upsert-keyword-usage.test.ts, tests/lib/categorize.test.ts, tests/sources/sports-hub-aem.test.ts, tests/sources/sistic.test.ts, tests/sources/nparks.test.ts, tests/sources/meetup.test.ts. The source tests assert the source-side `category`, which is the dead store, so they move to asserting `category_hint`.
- depends on: SEXT-11 (options object) makes step 2 shorter but is not required
- size: about 40 lines changed in lib, 20 source lines changed / 22 files
- risk: high. Stored categories change for every source with a hint, which is the point, and it changes what the category batch sees. It is a MODIFY of the category pipeline's input and needs the four-step audit. Step 1 is done above (56ce9ea2). Before step 3, replay `categorizeEvent` over the stored active events with and without their hint (a read-only script, no DeepSeek) to size the change per source.
- verdict: this is a defect, filed as #86. Fix it with TDD on a `fix/86` branch. The state and steps above stay as background, because SEXT-11 depends on them.

### SEXT-04 Parse external answers at the boundary: DeepSeek, sandbox output, JSON-LD
- kind: missing-boundary-parse
- where:
  - apps/scraper/src/lib/deepseek.ts:601-605 and 825: `hasExtracted` checks that `extracted` is an object and `confidence` is a key, then `parsed as DeepSeekResponse`. Consumers concatenate the fields into ISO strings unchecked: apps/scraper/src/lib/auto-fix.ts:148-157, apps/scraper/src/lib/inline-autofix.ts:363-370 and 417-422 (written into `_pendingOccurrences[].start_time`), apps/scraper/src/sources/eventbrite.ts:637-645, apps/scraper/src/sources/sistic.ts:572-578. `rule.extract_function` reaches `isRuleBodySafe` at auto-fix.ts:276 with no string check.
  - apps/scraper/src/lib/deepseek.ts:945: `parsed as DeepSeekPriceResponse`. `extracted.min`, `max`, `isFree` go to `events.price_min`, `price_max`, `is_free` at apps/scraper/src/lib/price-auto-fix.ts:106-116 and apps/scraper/src/lib/inline-autofix.ts:206-210 with no number or boolean check.
  - apps/scraper/src/lib/category-fix.ts:505-516: a parse exists inline, but `r.id` is only truthy-checked and `anchor` is checked later in `processBatch` (category-fix.ts:685).
  - apps/scraper/src/lib/onsale-extract.ts:330-370: a careful parse (`asParts`, label and showDate checks), inline in a 155-line function, so it is only testable through mocked transport.
  - apps/scraper/src/lib/rule-engine.ts:103: `runExtractSandboxed<RuleResult | null>` is a cast. Only `result.date` truthiness is checked. A rule returning `date: 20261220` (number) or `start: "7pm"` passes. `rule-safety.ts:90-118` guarantees primitives, not shapes. apps/scraper/src/lib/price-runner.ts:57-69 checks `min` and `max` but not `currency` or `isFree`.
  - apps/scraper/src/lib/jsonld-extractor.ts:48: `obj as unknown as JsonLdEvent` types `startDate` as `string` with no check. Consumers do not trust it and each re-parse with `new Date(String(ld.startDate))`: apps/scraper/src/sources/luma.ts:402-410, apps/scraper/src/sources/meetup.ts:241-252, and `looksLikePlaceholderInstant` at apps/scraper/src/sources/national-gallery.ts:256.
  - apps/scraper/src/lib/date-handler.ts:72 and 91, apps/scraper/src/lib/handlers/sistic.ts:136-137: handler `context` is `Record<string, unknown>` read with `as string`. Internal, but the only fields ever passed are sistic's `startDate` and `endDate` (sources/sistic.ts:1007-1010). No caller passes `eventDate`.
- now: each consumer decides for itself how much to trust a field, and a malformed field becomes a wrong value downstream instead of a counted `unparseable`. Example: a model answer with `start_time: "7pm"` builds `2026-12-20T7pm:00+08:00` at auto-fix.ts:149, which is written to the cache and the event.
- target shape: one parse function per boundary, returning the existing type or null.
  - `parseDateAnswer(raw: unknown): DeepSeekResponse | null` checks `start_date` and `end_date` against `/^\d{4}-\d{2}-\d{2}$/` or null, times against `/^\d{2}:\d{2}$/` or null, `confidence` a finite number in 0..100, `is_reusable` and `rule_feasible` booleans or absent, `rule` null or four strings plus a string array.
  - `parsePriceAnswer(raw: unknown): DeepSeekPriceResponse | null` checks finite numbers or null and a boolean `isFree`.
  - `parseCategoryAnswer(raw: unknown, ids: ReadonlySet<string>): CategoryFixResult[]` moves category-fix.ts:505-516 and the anchor check out of `processBatch`.
  - `parseOnSaleAnswer(raw: unknown): { tiers: OnSaleTier[], confidence: number } | null` moves onsale-extract.ts:330-370 out as a pure move.
  - `parseRuleSchedule(raw: unknown): ScheduleResult | null` and `parsePriceRuleOutput(raw: unknown): PriceResult | null` run on sandbox output (SEXT-05).
  - `extractEventJsonLd` narrows `name`, `startDate`, `endDate` to `string | undefined` with a `readString` helper, and `jsonLdInstant(v: unknown): string | null` (via `fromISO` and `looksLikePlaceholderInstant`) replaces the five `new Date(String(...))` re-parses. This small part is live and is not in DATE-03's frozen range.
  - `DateHints = { structuredStart?: string, structuredEnd?: string }` replaces `Record<string, unknown>` on `extractDateTime` and `SourceHandler` (SEXT-06).
  The DeepSeek parse functions plug into the spec `parse` field (SEXT-01). DB rows are the other boundary in this slice: `lib/supabase.ts:10` builds an untyped client, so rows are cast at rule-engine.ts:29, price-runner.ts:44, rule-validator.ts:226, category-keyword-cache.ts:56, upcoming-releases-query.ts:39, and deepseek-onsale-cache.ts:106. A typed client from generated `Database` types is SRUN-11's change (optional, same work unit).
- steps: (1) Extract `parseOnSaleAnswer` and `parseCategoryAnswer` as pure moves with unit tests. (2) Add `parseDateAnswer` and `parsePriceAnswer` behind `hasExtracted`, with tests for each malformed field. (3) Add `parseRuleSchedule` in `tryRules`. (4) Narrow `JsonLdEvent` and add `jsonLdInstant`. The five consumer sites change with the per-source splits in #155. (5) Type the handler hints.
- pinned by: tests/lib/deepseek.test.ts, deepseek-failure-kinds.test.ts, onsale-extract.test.ts, category-fix.test.ts, category-anchor-learning.test.ts, rule-engine.test.ts, rule-sandbox-function-expression.test.ts, price-runner.test.ts, jsonld-extractor.test.ts, date-handler.test.ts. Add first: one test per malformed DeepSeek field that asserts today's output, so the change in step 2 is visible.
- depends on: SEXT-01 for wiring. The JSON-LD part edits only `jsonld-extractor.ts`. DATE-03's `jsonld-event-safe.ts` is frozen until P8 and is not edited.
- size: about 140 lines added, 60 removed / 9 files
- risk: medium. Steps 1 and 5 are pure moves. Steps 2-4 reject inputs that are accepted today. Step 3 changes what a learned rule may return, which is a MODIFY of rule acceptance and needs the four-step audit: replay the active `date_format_rules` on their own `example_input` (read-only, no DeepSeek) and confirm none newly fails. The luma and meetup JSON-LD reads are MODIFY for offsetless timestamps, because `new Date` reads those in host time and `fromISO` with `SGT` reads them in SGT.
- verdict: do. Steps 1, 2, and 5 at least. They are the smallest changes that make "where does this value come from" answerable at one line.

### SEXT-05 Learned rules: a shared sandboxed runner and one candidate gate, not one interface for all three
- kind: other
- where: apps/scraper/src/lib/rule-engine.ts:16-41 and 93-117 (`loadRules`, `tryRules`), apps/scraper/src/lib/price-runner.ts:34-73 and 117-133 (`loadPricePatterns`, `runExtract`, `tryPricePatterns`), the candidate gates at apps/scraper/src/lib/auto-fix.ts:276-285 and apps/scraper/src/lib/price-auto-fix.ts:84-88, the saves at apps/scraper/src/lib/rule-engine.ts:131-205 and apps/scraper/src/lib/price-runner.ts:82-115, the category path at apps/scraper/src/lib/category-keyword-cache.ts:41-66, apps/scraper/src/lib/categorize.ts:459-481, apps/scraper/src/lib/category-fix.ts:680-704
- now: the three paths share the words load, match, record, learn, but not the mechanics. Date and price run DeepSeek-written code in the sandbox behind a regex pre-filter, with a per-source `Map` cache. Category keywords are plain strings matched with `matchesKeyword`, never executed, loaded once in pages. The date and price runners are parallel copies that already drifted: date counts a throwing rule (`recordRuleFailure`, rule-engine.ts:113), price swallows it (`catch { return null }`, price-runner.ts:70-72), which CLAUDE.md's never-silent rule forbids. The date count does not reach the digest either: `getRuleFailureStats` has no production caller (#91). The candidate gate (`isRuleBodySafe` then `isRegexPatternSafe`) is written twice with the same error strings and a third time in `inline-rule-learning.ts` (DATE-04). Saves differ on purpose: date upserts on `source,regex_pattern` with a collision retry, price upserts on `source,pattern_name`, which is the key the date path left because the model renames formats (rule-engine.ts:156-164). That conflict key is defect #84.
- target shape: share the two things that are identical, keep the rest apart.

  ```ts
  // apps/scraper/src/lib/learned-rules.ts
  export interface SandboxedRule { source: string, pattern_name: string, regex_pattern: string, extract_logic: string }
  export function runSandboxedRules<Out>(
    rules: readonly SandboxedRule[],
    text: string,
    parse: (raw: unknown) => Out | null,       // parseRuleSchedule or parsePriceRuleOutput (SEXT-04)
  ): Out | null                                  // a throw goes to recordRuleFailure for both kinds
  export function checkRuleCandidate(rule: { regex_pattern: string, extract_function: string }):
    null | { reason: "unsafe-body" | "unsafe-regex", message: string }
  ```

  `tryRules` and `tryPricePatterns` become three-line callers. `processAutoFix` (or `learnDateRule`, SEXT-02) and `processPriceAutoFix` call `checkRuleCandidate`. Loaders, savers, conflict targets, the validator, and the coverage gate stay per table, because they change for different reasons. Category keywords stay out: a single interface over a code-executing rule and a keyword row would add a layer with two branches inside every method.
- steps: (1) Add a failing test that a throwing price rule is counted in `getRuleFailureStats` (an ADD). The count does not reach the digest until #91 is fixed. (2) Add `runSandboxedRules` and move `tryRules` onto it. (3) Move `tryPricePatterns` onto it, which makes step 1 green. (4) Add `checkRuleCandidate` and call it from both learners.
- pinned by: tests/lib/rule-engine.test.ts, rule-engine-failure-visibility.test.ts, rule-safety.test.ts, rule-sandbox-function-expression.test.ts, price-runner.test.ts, price-autofix-rule-independence.test.ts, price-auto-fix.test.ts, auto-fix-learn-outcome.test.ts
- depends on: SEXT-04 for the `parse` functions. Replaces PCD-14.
- size: about 45 lines removed, 35 added / 5 files
- risk: medium. Moving execution is a pure move. Counting price failures is an ADD to reporting. Moving price saves to `source,regex_pattern` would be a MODIFY with a migration and is out of this finding. See defect #84.
- verdict: do for the runner and the gate. Leave a three-way interface undone.

### SEXT-06 The date chain as data, typed hints, and handlers that can say "I fell back"
- kind: implicit-contract
- where: apps/scraper/src/lib/date-handler.ts:18-98 (`SourceHandler`, `sourceHandlers`, `extractDateTime`), apps/scraper/src/lib/handlers/gbtb.ts:48-160 (`parseDateRangeDetailed`, `parseDateRange`, `handle`), apps/scraper/src/lib/handlers/nparks.ts:56-61, the acceptance and backstop code in the sources at apps/scraper/src/sources/sports-hub.ts:474-478, apps/scraper/src/sources/nparks.ts:362-378, apps/scraper/src/sources/gardens-by-the-bay.ts:144-153 and 218-222, apps/scraper/src/sources/sistic.ts:1007-1010 and 1240
- now: Layers 0 to 3.5 are one 50-line function, so a reader can see the order. The layers do not share a contract. Layer 1 and Layers 2 and 3.5 require a `date`, Layer 3 returns any non-null handler result. Layers 1 and 3 swallow errors in a bare `catch {}` (date-handler.ts:62-64 and 84-86), so in production a failed `date_format_rules` read silently disables every learned rule for the run. The real end of the chain is spread over five files: each source decides whether a pipeline result is good enough (sportshub needs a clock time, nparks rejects `00:00`, gbtb accepts anything), then defers DeepSeek and runs it later in its own `mapWithConcurrency`. The handler type cannot say "fell back": `parseDateRangeDetailed` returns `kind: "fallback"` with today's date, the tuple wrapper `parseDateRange` drops `kind`, and gbtb `handle` returns today as a real result. Measured: `handle("Daily 9.00am - 9.00pm Flower Dome")` returns `{ date: "2026-12-20", start: "09:00", end: "21:00" }`, and `parseMultiSessionNotes` returns null for the same text, so the chain answers UTC today and the gbtb source never queues the DeepSeek backstop (`needsAutoFix` stays false). At the 03:00 SGT run that date is the SGT day before, so the row has already ended when it is written (#88, reproduced). nparks detects the same fallback by comparing to a freshly computed today string (nparks.ts:58-61). git blame: gbtb `handle` lines 148-151 are 9bc298d8, 3a124b51, e65f1b4e (2026-04-07 to 04-14).
- target shape:

  ```ts
  // apps/scraper/src/lib/date-handler.ts
  export type DateLayerName = "iso" | "learned-rule" | "shared-undated" | "source-handler" | "shared-dated"
  export interface DateHints { structuredStart?: string, structuredEnd?: string }
  interface DateLayer {
    readonly name: DateLayerName
    readonly when?: (text: string) => boolean
    readonly run: (text: string, source: string, hints: DateHints) => ScheduleResult | null | Promise<ScheduleResult | null>
  }
  const DATE_CHAIN: readonly DateLayer[] = [
    { name: "iso", run: (t) => parseISODateTime(t) },
    { name: "learned-rule", run: async (t, s) => tryRules(await loadRules(s), t) },
    { name: "shared-undated", when: (t) => !hasExplicitDate(t), run: (t) => parseMultiSessionNotes(t) },
    { name: "source-handler", run: runSourceHandler },
    { name: "shared-dated", when: hasExplicitDate, run: (t) => parseMultiSessionNotes(t) },
  ]
  export async function extractDateTime(text: string, source: string, hints: DateHints = {}): Promise<ScheduleResult | null>
  ```

  `extractDateTime` loops over `DATE_CHAIN`, accepts a result only when `r.date` is set, and sends a thrown layer to a `recordDateLayerFailure(layer, source, err)` counter that the digest reads. Note that `getRuleFailureStats` has no production caller today and the digest does not read it (#91), so this counter is wired into the digest together with #91's fix. The DeepSeek backstop stays outside the array, because it is batched and deferred by design. What moves into one place is each source's acceptance rule: `SOURCE_DATE_PROFILES: Record<string, { load: () => Promise<{ handle: SourceHandler }>, accept: (r: ScheduleResult) => boolean }>`, with `accept` for sportshub `r.start !== null` and for nparks `r.start !== "00:00"`. A source then calls `resolveDate(text, source, hints): Promise<{ kind: "resolved", iso: [string, string | null] } | { kind: "needs-backstop" }>` instead of `extractDateTime` plus `scheduleToISO` plus its own check. gbtb `handle` calls `parseDateRangeDetailed` and returns null on `kind: "fallback"`.
- steps: (1) Replace the body of `extractDateTime` with the array and loop, a pure move. `date-handler.test.ts` stays green. (2) Type `DateHints` and drop the dead `eventDate` read. (3) Record layer failures instead of `catch {}`. The layer that swallows a failed `date_format_rules` read is the fix for #134. It lands first on its own `fix/134` branch. The other layers are a deliberate new signal: their own commit, with the new lines listed in the PR description. (4) Add `accept` per source and `resolveDate`, migrate the four sources one per commit. (5) gbtb `handle` returns null on fallback. This is the fix for #88. It lands first on its own `fix/88` branch. This finding does not change behavior.
- pinned by: tests/lib/date-handler.test.ts, tests/lib/handlers/gbtb.test.ts, tests/lib/handlers/nparks.test.ts, tests/lib/handlers/sistic.test.ts, tests/lib/handlers/sportshub.test.ts, tests/lib/schedule-parser.test.ts, tests/sources/nparks.test.ts, tests/sources/sistic.test.ts, tests/sources/sports-hub.test.ts. #88's fix adds a gbtb source test for a dateless `info` field that asserts the event is queued for the backstop.
- depends on: DATE-05. DATE-01's six dead registry keys (onepa, mandai, sentosa, esplanade, national-gallery, stb) are frozen until P8, and step 1 carries them into the new array unchanged.
- size: about 30 lines removed from `date-handler.ts`, about 40 lines removed across four sources, 30 added / 7 files
- risk: steps 1-3 low (the loop's uniform `date` check is a no-op for the four live handlers, none of which returns a dateless result). Step 4 is a move of four predicates. Step 5 moves to #88, and the four-step audit goes in #88's PR: the blame is above, the tests are listed, and the ADD alternative is a gbtb-only guard in `gardens-by-the-bay.ts`, which keeps the trap for the next caller.
- verdict: do for steps 1-3. Step 5 is #88. maybe for step 4, since four sources with four different predicates is the honest shape and a profile table only pays if a fifth chain source arrives.

### SEXT-07 Re-split the five fix modules by domain
- kind: module-layout
- where: apps/scraper/src/lib/auto-fix.ts:1-348, apps/scraper/src/lib/inline-autofix.ts:1-424, apps/scraper/src/lib/autofix-buffer.ts:1-103, apps/scraper/src/lib/price-auto-fix.ts:1-226, apps/scraper/src/lib/category-fix.ts:1-721, apps/scraper/src/lib/category-fix-buffer.ts:1-96
- now: the actual call graph (every edge opened):

  ```
  sources/nparks.ts:378, gardens-by-the-bay.ts:221, sports-hub.ts:935, sistic.ts:1240
    -> inline-autofix.applyDateAutoFix (:41) -> scrape-session-dedup.dedupedDeepSeekCall
       -> auto-fix.processAutoFix (:61)
          -> deepseek-cache get/put, deepseek-answer-policy
          -> deepseek.callDeepSeekWithFailure (phase 1), deepseek.callDeepSeek learnRule (phase 2)
          -> rule-engine.isCoveredByActiveRule, rule-validator, rule-safety, rule-engine.saveRule
       -> autofix-buffer.recordDateAutoResolved | recordDateNeedsReview
  src/audit.ts:99 -> auto-fix.processAutoFix -> supabase update        (skips inline-autofix)
  sources/stb.ts:256-288 and sources/mandai.ts:32-60 (same code)
    -> price-prose, price-ask-state.hydratePriceAskState, price-runner.tryPricePatterns
    -> inline-autofix.applyPriceAutoFix (:164) -> price-auto-fix.processPriceAutoFix (:48)
          -> deepseek.callDeepSeekPrice, rule-safety, price-runner.savePricePattern
       -> autofix-buffer.recordPriceFix
  lib/upsert.ts:257 -> inline-autofix.applyOccurrenceAutoFix (:267)
    -> supabase events + event_occurrences, deepseek-cache, deepseek.callDeepSeekWithFailure(kind occurrence)
    -> autofix-buffer.recordDateNeedsReview
  lib/upsert.ts:302-341 -> category-fix.isSuspiciousCategory, deepseek-category-cache, category-fix-buffer.enqueueSuspicious
  lib/orchestrator.ts:284 -> category-fix-buffer.flushAll -> category-fix.processBatch (:620)
    -> callDeepSeekCategory -> deepseek.fetchDeepSeekJsonWithUsage   (skips the date/price wrappers)
    -> supabase events update + category_keywords upsert, deepseek-category-cache put, category-keyword-cache clear
    -> autofix-buffer.recordCategoryFix
  src/audit.ts:260, 263 -> category-fix.runCategoryFix, price-auto-fix.runPriceFix
  sources/sistic.ts:478-620, sources/eventbrite.ts:508-720
    -> deepseek.callDeepSeekWithFailure + deepseek-cache + deepseek-answer-policy + autofix-buffer   (skip every fix module)
  lib/orchestrator.ts:181 -> autofix-buffer.drainAutoFix, src/runner.ts:39 -> recordTotalProcessed
  seed-tech-keywords.ts (frozen, not edited) -> category-fix (pure helpers only, but the import loads supabase.ts)
  ```

  The modules are cut by when they run (inline, batch, audit) and not by what they decide. `inline-autofix.ts` holds a date applier, a price applier with its migration flag, and an occurrence backstop with two Supabase reads, three jobs with nothing shared but the file. `category-fix.ts` holds seven pure anchor functions, the prompt, the call, the parse, the apply-cache-learn loop, and the audit sweep. Tests for the pure anchor rules have to `vi.mock("../../src/lib/supabase.js")` (tests/lib/category-fix.test.ts:4, tests/lib/seed-tech-keywords.test.ts:22) because importing `category-fix.ts` loads the Supabase client.
- target shape: three domains, each a ladder of pure policy, then the ask, then apply-and-report. File names are provisional, and placement follows the target layout in #144.
  - Date: `date-answer.ts` (`askDate`, `DateAnswer`, SEXT-02), `date-rule-learning.ts` (`learnDateRule`), `date-backstop.ts` (`applyDateAutoFix`, `applyOccurrenceAutoFix`, from inline-autofix.ts:41-111 and 250-424). `auto-fix.ts` reduces to `processAutoFix` as a 30-line composition, or is deleted once `applyDateAutoFix` and `audit.ts` call the two parts.
  - Price: `price-backstop.ts` with `enrichPriceFromProse` (SEXT-08), `applyPriceAutoFix` (inline-autofix.ts:132-227), and `processPriceAutoFix`.
  - Category: `category-anchor.ts` (pure: `extractCategoryKeyword`, `isUsableCategoryKeyword`, `chooseAnchor`, `buildKeywordRules`, `needsAnchorSuggestion`, `chunkCategoryBatches`, `isSuspiciousCategory`, category-fix.ts:16-211), `category-batch.ts` (`CATEGORY_SPEC`, `processBatch`, `cacheAnswer`), `category-fix-buffer.ts` unchanged.
  - Audit sweeps: `runCategoryFix` and `runPriceFix` move next to `src/audit.ts`, their only caller (SEXT-09).
  - `autofix-buffer.ts` stays as the digest accumulator. It imports its item types from `email.ts` (autofix-buffer.ts:19), the renderer. SRUN-01 and SRUN-02 in #157 invert that dependency.
- steps: (1) Move the pure anchor functions to `category-anchor.ts` and re-export from `category-fix.ts`, then drop the supabase mock from `category-fix.test.ts` (`seed-tech-keywords.test.ts` tests frozen code and is not edited). (2) Split `inline-autofix.ts` into the date and price backstop files with re-exports. (3) Move the audit sweeps (SEXT-09). (4) Update importers (`upsert.ts`, the six sources, and the frozen `seed-tech-keywords.ts`, which gets only its import path changed) and delete the re-exports in the same wave.
- pinned by: every suite named in SEXT-02, plus tests/lib/category-fix*.test.ts (11 files), category-anchor-*.test.ts, category-keyword-guard.test.ts, seed-tech-keywords.test.ts (frozen, not edited), price-auto-fix.test.ts, price-enrich-hydrates.test.ts. Pure moves, so no new test first.
- depends on: SEXT-02 for the date half. The category and price halves can go first.
- size: about 1,400 lines moved, about 30 removed / 12 files
- risk: low. Pure moves with re-exports for one wave. The `vi.mock` paths in tests change with the files, which is the main churn.
- verdict: do, category first. It is the move that lets each later finding land in a file that has one job.

### SEXT-08 The price-prose pipeline lives in two sources and its order rule is unenforced
- kind: implicit-contract
- where: apps/scraper/src/sources/stb.ts:256-288 (`enrichPriceFromPatterns`), apps/scraper/src/sources/mandai.ts:32-60 (`enrichMandaiPriceFromPatterns`), apps/scraper/src/lib/price-ask-state.ts:36-78, apps/scraper/src/lib/inline-autofix.ts:144-175 (`priceAskedColumnEnabled`, `alreadyAsked`)
- now: the two source functions are the same 28 lines with only the source id changed. They encode the lib's price chain (snippet, then learned patterns, then DeepSeek) and its contract that `hydratePriceAskState` must run before `applyPriceAutoFix`, or the skip in `alreadyAsked` can never fire and the same card is re-billed every run. The module doc lists that order as an invariant held only by two tests (`price-enrich-hydrates.test.ts`, `price-fix-respects-asked.test.ts`). A third source that wires prose price would have to copy the block and remember the order.
- target shape: `export async function enrichPriceFromProse(source: string, events: Array<ScraperEvent | EventInsert>): Promise<void>` in the price backstop module (SEXT-07). It selects targets, hydrates once, then runs `tryPricePatterns` or `applyPriceAutoFix` under `mapWithConcurrency(..., DEEPSEEK_CONCURRENCY, ...)`. `hydratePriceAskState` and `applyPriceAutoFix` stop being exported to sources, so the order cannot be broken from outside. `stb.ts` and `mandai.ts` each call it in one line.
- steps: (1) Add `enrichPriceFromProse` in lib with the stb body and a lib test. (2) Point `enrichPriceFromPatterns` and `enrichMandaiPriceFromPatterns` at it and keep their tests green. (3) Inline the two wrappers at their call sites and narrow the exports.
- pinned by: tests/lib/price-enrich-hydrates.test.ts, price-fix-respects-asked.test.ts, price-asked-hydrate.test.ts, price-asked-state.test.ts, tests/sources/stb-price-fallback.test.ts, tests/sources/mandai-price-fallback.test.ts
- depends on: none
- size: about 50 lines removed, 30 added / 4 files
- risk: low. A pure move. Nothing a parser accepts changes.
- verdict: do.

### SEXT-09 The audit sweeps read 1,000 rows and live in the wrong module
- kind: misplaced-logic
- where: apps/scraper/src/lib/category-fix.ts:531-573 (`runCategoryFix`), apps/scraper/src/lib/price-auto-fix.ts:145-226 (`runPriceFix`), callers at apps/scraper/src/audit.ts:259-263
- now: both are audit-only jobs (fetch rows, loop, write) sitting in domain modules, which is why `price-auto-fix.ts` imports `supabase` and `category-fix.ts` cannot be imported without credentials. Both read `events` with one unpaged select (category-fix.ts:532-535, price-auto-fix.ts:170-180). PostgREST clamps a response at 1,000 rows (CLAUDE.md, admin rule), and `categorize.ts:284` cites 1,459 live events, so `runCategoryFix` sees at most the first 1,000 active events. `runPriceFix` ignores the update error at price-auto-fix.ts:195-203 and counts the row as fixed. `processBatch` drops an update error with a bare `continue` (category-fix.ts:665), so a failed category write is neither logged nor reported.
- target shape: move both sweeps beside `src/audit.ts` (for example `src/audit-sweeps.ts`), read through the shared pager PCD-06 proposes (`fetchAllRows`), and log plus count a failed update in both sweeps and in `processBatch`. The domain modules keep `processBatch` and `processPriceAutoFix`.
- steps: (1) Add a failing test that `runCategoryFix` reads past 1,000 rows. (2) Move both functions to the audit module, a pure move. (3) Page the reads. (4) Log and count the three ignored update errors. This is a deliberate new signal and changes no existing output. Its own commit, with the new lines listed in the PR description.
- pinned by: tests/lib/category-fix.test.ts, price-auto-fix.test.ts, price-fix-respects-asked.test.ts. Add first: the paging test in step 1 and a test that a failed update is not counted as fixed.
- depends on: PCD-06, SEXT-07
- size: about 130 lines moved, 15 changed / 4 files
- risk: low. Audit-only. Paging and error logging change what the audit sees, not what a parser accepts.
- verdict: do.

### SEXT-10 `tryParseRecurring` is six copies of one loop over a pattern table, and its result type allows impossible states
- kind: long-function
- where: apps/scraper/src/lib/occurrence-text-parser.ts:298-482 (`tryParseRecurring`), apps/scraper/src/lib/occurrence-text-parser.ts:35-49 (`OccurrenceTextResult`), apps/scraper/src/lib/occurrence-text-parser.ts:584-667 (`parseOccurrenceText`)
- now: 185 lines, 46 branches, the highest branch count in the slice. Six regexes run in sequence. Each loop body repeats the same steps (skip when the day part names a month, `extractWeekdaysFromDaysPart`, set `found`, keep the first time pair, union the weekdays) against four shared mutable locals. The only real differences are the regex, the start-time parser (`parseTimeToHHMM` vs `parseTimeLoose`), whether the month guard applies, and whether the pattern runs only when nothing matched yet. Pattern 4 returns early with `weekdays: []`, which is the one exit that skips Patterns 5 and 6, so the order of the last three is load-bearing and invisible. `OccurrenceTextResult` makes every field optional, so `{ occurrences, weekdays }` and `{}` type-check, and every caller has to branch on which fields are set (DATE-02 counts eight copies of that branching).
- target shape:

  ```ts
  interface RecurringPattern {
    readonly re: () => RegExp
    readonly phase: "cumulative" | "fallback"     // fallback runs only when nothing matched
    readonly rejectMonthNames: boolean
    readonly parseStart: (s: string) => string | null
    readonly emptyWeekdaysOk?: boolean           // Pattern 4 (time-only)
  }
  const RECURRING_PATTERNS: readonly RecurringPattern[] = [ /* the six, in today's order */ ]
  function tryParseRecurring(text: string): RecurringMatch | null   // one loop, no shared locals

  export type OccurrenceTextResult =
    | { kind: "sessions", occurrences: OccurrenceInsert[] }
    | { kind: "weekly", weekdays: number[], startTime?: string, endTime?: string, startDate?: string, endDate?: string, schedulePattern?: SchedulePattern }
    | { kind: "cadence-only", schedulePattern: SchedulePattern }
  ```

  Pattern 5's "find a time anywhere" tail becomes its own `fallbackTime(text)`.
- steps: (1) Add a characterization test that runs every case from `occurrence-text-parser.test.ts` and the source fixtures through `parseOccurrenceText` and snapshots the output. (2) Convert Patterns 1-3 to the table, then 4-6. (3) Add `kind` to the result while keeping the optional fields, migrate callers, then drop the optional shape.
- pinned by: tests/lib/occurrence-text-parser.test.ts, occurrence-generator.test.ts, persist-occurrences.test.ts, tests/lib/upsert.test.ts (schedule_pattern), and the source suites listed in DATE-02
- depends on: DATE-09 (if the owner chooses to fold `parseMultiSessionNotes` into this parser, do this first so the merge lands on the table), DATE-02 (its `buildPendingOccurrences` should take the union)
- size: about 90 lines removed, 40 added / 1 file, plus caller updates under DATE-02
- risk: medium. A parser restructure with no intended change in what it accepts. Pattern order and the Pattern 4 early return must survive, which the snapshot proves. Not MODIFY if the snapshot is unchanged.
- verdict: maybe. It is the densest function in the slice, but it is pure and well tested today. Do it only together with DATE-09 or DATE-02.

### SEXT-11 `categorizeEvent` has eight positional parameters and an out-parameter
- kind: flag-argument
- where: apps/scraper/src/lib/categorize.ts:423-557, callers at apps/scraper/src/lib/upsert.ts:141-150, apps/scraper/src/lib/backfill-category.ts:63, apps/scraper/scripts/seed-tech-keywords.ts:76 (frozen, not edited), 20 source sites, and 173 calls in 6 test files
- now: `categorizeEvent(title, description?, isFree?, source?, priceMin?, priceMax?, dbKeywords?, firedKeywords?)`. Sources pass 2 to 4 arguments, so `source` is silently absent at 8 sites (sentosa, sistic, gbtb, eventbrite, mandai, reddit, nlb), and the source rules (`ARTS_SOURCES` has `gbtb`, `MUSIC_SOURCES` has `sistic`) never fire there. That is hidden today only because upsert recomputes (SEXT-03, #86). `firedKeywords` is a mutable `Set` the function writes into. The title and text preprocessing (punctuation strip plus `FALSE_POSITIVE_PHRASES`) is written twice at lines 438-451.
- target shape:

  ```ts
  export interface CategorizeInput {
    title: string
    description?: string | null
    source: string                        // required
    price?: { isFree?: boolean, min?: number | null, max?: number | null }
    learned?: readonly CategoryKeywordRule[]
  }
  export function categorizeEvent(input: CategorizeInput): { categories: string[], fired: string[] }
  ```

  Extract `normalizeForMatching(text: string): string` for the duplicated preprocessing, `matchLearnedRules(input, title, desc): { categories, fired } | null` for Step 0 (lines 459-481), and `applySourceRules(source, title, text, categories)` for lines 497-537. `upsertEvents` collects `fired` into its batch set.
- steps: (1) Extract the three helpers as pure moves. (2) Add the object signature beside the positional one. (3) Move upsert and backfill to it. The frozen `scripts/seed-tech-keywords.ts` changes its call site only when step 4 deletes the positional form. (4) Move tests with a codemod, then delete the positional form. If #86 is fixed first, the 20 source calls are already gone.
- pinned by: tests/lib/categorize.test.ts, categorize-db-keyword-matching.test.ts, categorize-keyword-usage.test.ts, categorize-tech.test.ts, backfill-category.test.ts, upsert-keyword-usage.test.ts
- depends on: #86 (was SEXT-03)
- size: about 30 lines removed, 30 changed, 173 test calls rewritten / 9 files
- risk: low. No keyword, regex, or source rule changes. Making `source` required is a type change only once #86 removed the source-side calls.
- verdict: do, after #86 is fixed.

### SEXT-12 Ten price shapes for one value
- kind: weak-type
- where: apps/scraper/src/lib/handlers/mandai-price.ts:3-8 (`price_min`, `is_free`), apps/scraper/src/lib/handlers/esplanade-price.ts:33, apps/scraper/src/lib/handlers/meetup-price.ts:199, apps/scraper/src/lib/handlers/nparks-price.ts:23 and 74, apps/scraper/src/lib/handlers/gbtb-price.ts:43, apps/scraper/src/lib/handlers/sportshub-price.ts:125, apps/scraper/src/lib/handlers/sportshub-price-table.ts:51-56, apps/scraper/src/lib/handlers/natgallery-ticket.ts:105-110, apps/scraper/src/lib/handlers/_price-base.ts:79-84, apps/scraper/src/lib/price-runner.ts:25-30, apps/scraper/src/lib/price-auto-fix.ts:41, apps/scraper/src/lib/deepseek.ts:869-874
- now: every extractor declares its own result, in three spellings (`price_min/is_free`, `min/isFree`, `min` with no free flag). `isFree` beside `min` and `max` is a boolean pair that allows `{ isFree: true, min: 50 }`, and mandai's "from $X" returns `price_max: null` while the others return `max: min`. Each source then maps its handler's shape onto `ScraperEvent` by hand, so a reader cannot say what "free" means without opening the handler.
- target shape: one exported type in `_price-base.ts`, `export interface ExtractedPrice { min: number, max: number, currency: string, isFree?: boolean }`, that the nine `{ min, max, currency }` handlers annotate (type-only). Later, if wanted, `type PriceAnswer = { kind: "free" } | { kind: "range", min: number, max: number, currency: string } | { kind: "from", min: number, currency: string }` with one `applyPrice(event, answer)` writer.
- steps: (1) Export `ExtractedPrice` and annotate the handlers that already match it. (2) Leave mandai's snake-case shape until its source is touched.
- pinned by: the handler suites under tests/lib/handlers/*price*.test.ts, tests/lib/price-runner.test.ts
- depends on: PCD-09
- size: about 25 lines / 10 files
- risk: low for step 1, which is types only. The union is a behavior question per source (what "from $X" stores) and would be MODIFY.
- verdict: maybe. Step 1 is cheap and makes the handlers comparable. The union is not worth it until a second writer of price fields appears.

### SEXT-13 Parsers read the wall clock in a dozen places
- kind: other
- where: apps/scraper/src/lib/schedule-parser.ts:40-44, 205, 209-211, 288-290, apps/scraper/src/lib/occurrence-text-parser.ts:176, apps/scraper/src/lib/handlers/gbtb.ts:49-51, apps/scraper/src/lib/handlers/nparks.ts:10 and 58-59, apps/scraper/src/lib/handlers/sistic.ts:56, apps/scraper/src/lib/handlers/mandai.ts:211, apps/scraper/src/lib/handlers/sentosa.ts:44 and 51, apps/scraper/src/lib/date-utils.ts:115 (frozen, not edited), the prompt clocks at apps/scraper/src/lib/deepseek.ts:540 and apps/scraper/src/lib/onsale-extract.ts:146, and the fixed year windows (`2024..2030`) at apps/scraper/src/lib/schedule-parser.ts:356 and :408
- now: "today" is read inside the parsers, each in its own way (UTC midnight, UTC midnight minus 8h, a `toLocaleString` round trip, Luxon). The tests cannot pin it without global fake timers, and `tests/lib/schedule-parser.test.ts` pins none (DATE-05). That is how the wrong-day bug at 03:00 SGT (#70) stayed hidden. The 2024..2030 window in `parseEventDateExplicit` silently rejects every 2031 date from 1 Jan 2031.
- target shape: pass the clock down. The parsers that need it take `now: DateTime` (SGT, from `sgt-time.ts`) as the last argument, defaulting to `DateTime.now().setZone(SGT)` only at the public entry (`extractDateTime`, `parseOccurrenceText`, `parseMultiSessionNotes`). The year window becomes `now.year - 2 .. now.year + 4`. `DateHints` (SEXT-06) carries `now` through the chain.
- steps: (1) Add `now` to `parseMultiSessionNotes` and `parseRecurringSchedule` with a pinned-clock test. Using that clock to get the day right is the fix for #70. It lands first on its own `fix/70` branch. This finding does not change behavior. (2) Add it to gbtb, nparks, mandai, sentosa handlers. (3) Replacing the year window is the fix for #135. It lands first on its own `fix/135` branch. This finding does not change behavior.
- pinned by: tests/lib/schedule-parser.test.ts, occurrence-text-parser.test.ts, handlers/gbtb.test.ts, handlers/nparks.test.ts, handlers/mandai.test.ts, handlers/sentosa.test.ts, date-utils.test.ts (tests frozen code, not edited)
- depends on: #70 first. The rest of DATE-05 (P3 3b) can go in the same change as step 1.
- size: about 40 lines changed / 9 files
- risk: medium. Adding a parameter with the same default is a pure move. The year window is a MODIFY of what a parser accepts, and its four-step audit goes in the #135 PR.
- verdict: maybe. Do step 1 right after #70. The rest is worth it only when each handler is next touched.

### SEXT-14 Every source must remember to call `persistPendingOccurrences` after `upsertEvents`
- kind: implicit-contract
- where: apps/scraper/src/lib/persist-occurrences.ts:1-114, call sites at apps/scraper/src/sources/esplanade.ts:420, eventbrite.ts:773, gardens-by-the-bay.ts:322, heritage.ts:321, luma.ts:484, mandai.ts:408, meetup.ts:349, national-gallery.ts:351, sistic.ts:1247, sports-hub.ts:1043, and the backstop that runs inside upsert at apps/scraper/src/lib/upsert.ts:245-262
- now: `upsertEvents` already runs `applyOccurrenceAutoFix`, which writes `_pendingOccurrences` for any recurring event in any source, but the write of those rows and the demotion of an empty recurring event happen only if the source calls `persistPendingOccurrences` afterwards. Ten sources do, six do not (nlb, nparks, onepa, reddit, sentosa, stb). None of the six sets `is_recurring` today, so nothing is lost now. A seventh source that sets `is_recurring` and forgets the call gets rows that vanish and events that are on neither query path of `getEvents`, with no warning.
- target shape: `upsertEvents(source, events)` calls `persistPendingOccurrences(source, events)` as its last step and the ten source calls are deleted. If SRUN-04 in #156 prefers to keep `upsertEvents` narrow, the alternative is a guard in `upsertEvents` that logs at error level when an event carries `_pendingOccurrences` or `is_recurring` and the caller did not opt in.
- steps: (1) Add a failing test: an `upsertEvents` call with one recurring event persists its occurrence rows. (2) Call `persistPendingOccurrences` at the end of `upsertEvents`. (3) Delete the ten source calls one source per commit.
- pinned by: tests/lib/persist-occurrences.test.ts, persist-occurrences-orphan-guard.test.ts, tests/lib/upsert.test.ts, and the source suites for the ten sources
- depends on: SRUN-04 in #156 (the `upsert.ts` split)
- size: about 30 lines removed / 12 files
- risk: medium. Ten sources pass slightly different arrays (`unique`, `validInserts`, `allEvents`), so step 3 must confirm each passes the same array it upserted. No parser changes.
- verdict: maybe. Decide it together with SRUN-04 in #156.

## Leave as is

- `fetchDeepSeekJsonWithUsage` (deepseek.ts:261-405, 145 lines, 23 branches): one job, a retry loop whose branches each carry a measured reason. SEXT-01 calls it, it does not change.
- `extractOnSale` (onsale-extract.ts:237-391, 155 lines): linear cache, regex, minimise, ask, cache. Only its parse moves (SEXT-04) and its body (SEXT-01). Its header says "Never throws" while `putCachedOnSale` throws on a DB error (deepseek-onsale-cache.ts:106). The one caller catches (sources/sports-hub.ts:976-995), so fix the comment, not the code.
- `processBatch` (category-fix.ts:620-721, 102 lines): a linear per-result loop. It moves in SEXT-07 and gets the error log in SEXT-09, no further split.
- `processPriceAutoFix` (price-auto-fix.ts:48-133): short once SEXT-05 owns the gate.
- `extractKallangDatesPanel` and `parseDateLine` (handlers/sportshub-dates-panel.ts:118-413): long but linear, every miss already raises a structure warning.
- `extractMandaiPrice` (handlers/mandai-price.ts:73-168, 26 branches): a first-match cascade, one job, each branch a production case.
- `generateOccurrences` (occurrence-generator.ts:68-143, 28 branches): three expansion modes behind one hoisted cap. The cap is an invariant the module doc protects.
- `parseDateRangeDetailed` (handlers/gbtb.ts:48-140): already returns a `kind` union. Only its tuple wrapper is a problem (SEXT-06).
- `parseDateField` (handlers/sistic.ts:22-107, 33 branches, depth 7): deep, but every branch is an audit fix with its own test. A split into `parseEventDateRange` and `reconcileWithStructured` is possible as a pure move. I judged it not worth the risk on SISTIC dates until DATE-09 decides what this file keeps.
- `parseRecurringSchedule`, `parseMultiSessionNotes`, `parseEventDateExplicit` (schedule-parser.ts:66-416): DATE-09 may delete most of this file, so restructuring it first is wasted.
- `parseHeritageFestDate` (handlers/heritage-fest-date.ts:107-243): the source is disabled.
- `learnRuleFromInlineCall` (inline-rule-learning.ts:45-127): frozen (DATE-04), P8 decides.
- `rule-safety.ts`, `rule-validator.ts`: each function has one job and the validator's policy is documented line by line.
- `category-fix-buffer.ts`, `autofix-buffer.ts`: small module-level buffers with one job each. The pass-one note on why they stay apart holds.
- `deepseek-stats.ts` (483 lines, longest function 42): PCD-15 covers the double ledger.
- `parse-step-mode.ts`: in this slice by name only. Placement follows the target layout in #144.

## Could not check

- `handlers/esplanade-event.ts:80-329` (`__NEXT_DATA__` reader), `handlers/mandai.ts` `dateLabels` input, `kallang-detail.ts:60-294`: read by export and header only. They read source JSON and HTML and may hold more unparsed boundaries for SEXT-04.
- `deepseek-stats.ts`, `deepseek-cache.ts`, `deepseek-category-cache.ts`, `date-thinking-policy.ts` bodies past their exported signatures.
- How many stored events SEXT-03 would re-categorize. That needs the read-only replay named in its risk line.
- No test suite was run. The two `tsx` runs above were pure function calls with no network.
