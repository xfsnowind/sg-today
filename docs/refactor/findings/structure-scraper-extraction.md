# Structural findings: scraper extraction (dates, rules, price, category, on-sale, DeepSeek)

Slice: `apps/scraper/src/lib/` date-handler, date-thinking-policy, date-utils, sgt-time, schedule-parser, occurrence-*, persist-occurrences, parse-step-mode, auto-fix, autofix-buffer, inline-autofix, inline-rule-learning, active-rules, rule-engine, rule-safety, rule-validator, jsonld-*, json-ld-authoritative-sources, kallang-detail, deepseek*, reasoning-usage, categorize, category-*, backfill-category, seed-tech-keywords, price-*, on-sale-*, onsale-*, upcoming-releases*, and `lib/handlers/*` except `onepa-sessions.ts` and `onepa-price.ts`. Counted from `functions.tsv` and `files.tsv` with one grep filter: 75 files, 14,844 lines, 5 files over 500 lines (`deepseek.ts` 977, `category-fix.ts` 723, `occurrence-text-parser.ts` 674, `schedule-parser.ts` 582, `categorize.ts` 557), 384 functions, 23 over 80 lines, 8 over 25 branches, 1 over 5 parameters (`categorizeEvent`, 8). The counts include `handlers/onepa.ts`, `inline-rule-learning.ts`, and `handlers/heritage-fest-date.ts`. The first two are frozen (DATE-01, DATE-04) and P8 decides them. The third belongs to a disabled source. None of the three is edited here.

The three structural problems that matter most:

1. One DeepSeek question is asked by hand in many places. Five call types build their own request (PCD-02), and four call sites wrap the date call in their own cache read, threshold, and cache write (`auto-fix.ts`, `inline-autofix.ts`, `sources/sistic.ts`, `sources/eventbrite.ts`). The answer comes back as `DeepSeekResponse | null` cast from `unknown`, so "skipped", "failed", "no date", and "dated" are told apart by proxies (`answered`, `deepseekResponse !== null`) that two files document as already misread once. SEXT-01, SEXT-02, SEXT-04.
2. Category is computed twice and the first answer is thrown away. Twenty source call sites each call `categorizeEvent`, and `upsertEvents` computes again and writes over the source value. #86's fix (PR #112) carries the source's label into the upsert recompute through `ScraperEvent._categoryHint`, so stored categories use the hint. Of the 20 source-side calls, 18 are dead stores, and sportshub's two still pick the on-sale targets. SEXT-11 removes the 18 dead stores.
3. The "fix" layer is split by mechanism (inline vs batch vs audit) instead of by domain. `inline-autofix.ts` holds three unrelated appliers, `category-fix.ts` holds pure anchor rules next to Supabase writes, and the price-prose pipeline is pasted into two sources with a "hydrate before apply" rule that nothing enforces. SEXT-07, SEXT-08, SEXT-09.

Answers to the kickoff questions, by finding: (1) the chain order is one function but the acceptance rule and the DeepSeek layer are spread over five files, SEXT-06. (2) one rule-runner interface over all three paths is not worth it, a shared sandboxed runner plus one candidate gate for date and price is, SEXT-05. (3) a typed call descriptor with a required ceiling, SEXT-01. (4) the unparsed boundaries and their parse functions, SEXT-04. (5) the call graph and the modules I would write today, SEXT-07.

Every `where` below was opened. "Measured" means I ran it with `pnpm exec tsx` on a pure function, no network and no DeepSeek. "Inferred" means read but not run.

### SEXT-01 A typed DeepSeek call descriptor so a call cannot ship without a ceiling
- kind: missing-boundary-parse
- where: apps/scraper/src/lib/deepseek/deepseek.ts:744-841 (`callDeepSeekWithFailure`, date, occurrence, learn), apps/scraper/src/lib/deepseek/deepseek.ts:938-977 (`callDeepSeekPrice`), apps/scraper/src/lib/category/category-fix.ts:380-527 (`callDeepSeekCategory`), apps/scraper/src/lib/onsale/onsale-extract.ts:279-326 (inline in `extractOnSale`), the call kind union at apps/scraper/src/lib/deepseek/deepseek-stats.ts:24, the flag bag at apps/scraper/src/lib/deepseek/deepseek.ts:612-638 (`DeepSeekCallContext`)
- now: `fetchDeepSeekJsonWithUsage(body: unknown, ...)` takes any body, so a ceiling is a convention each caller must remember. The price call missed it once (#72, whose fix added `PRICE_MAX_TOKENS`). It also sends no `thinking` field, and that thinking is on is written only in a comment. Three call types live in one function selected by flags: `learnRule: true` switches the prompt, the ceiling (3000 vs 2400), the deadline, the timeout retries, the thinking choice, the log tag, the outcome rule (`learnOutcomeFor` vs `outcomeFor`), and the logged kind. `ctx.kind` and `ctx.learnRule` can contradict (`{ kind: "occurrence", learnRule: true }` type-checks and logs as `learn`). `callDeepSeekWithFailure` is 98 lines, 19 branches. The truncation re-ask is written twice with different rules (deepseek.ts:809-822 raises the ceiling, category-fix.ts:454-474 drops the anchor task), and each copy folds usage by hand (PCD-04). PCD-02 proposes one request builder. That removes the body literal but still lets a caller pass `maxTokens: undefined`, and it keeps the flag bag. The two web admin date routes use a separate client: `askDateAnswer` in `apps/web/lib/admin-deepseek.ts`, which builds its own body with `max_tokens: ADMIN_DATE_MAX_TOKENS` (3600) and leaves thinking on by default. It does not go through `fetchDeepSeekJsonWithUsage`, and WEB-04 owns it.
- target shape: one spec object per call type, and one function that runs a spec. The ceiling and the thinking choice are required fields, so a new call type does not compile without them.

  ```ts
  // apps/scraper/src/lib/deepseek/deepseek-call.ts (the target layout in #144, which lands first)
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

  `askDeepSeek` owns the `SKIP_DEEPSEEK` and key gates, the per-kind counter, the body, the one re-ask with summed usage (through PCD-04's `addUsage`), the parse (a null parse becomes `failure: "unparseable"`), and `recordCallDetail`. Six specs replace the flags: `DATE_SPEC`, `OCCURRENCE_SPEC`, `LEARN_SPEC` next to the date prompt (today deepseek.ts:539-592), `PRICE_SPEC` (deepseek.ts:885-930, `PRICE_MAX_TOKENS` and `buildPricePrompt`), `CATEGORY_SPEC` in category-fix.ts (`buildCategoryPrompt`, `categoryMaxTokens`), `ONSALE_SPEC` in onsale-extract.ts. `needsThinkingForCall` collapses into the three date specs' `thinking` fields. `DeepSeekCallContext` keeps only `title` and `applyFloor`. `deepseek.ts` keeps transport (`fetchDeepSeekJsonWithUsage`, throttle, `readUsage`), `sanitizeUntrusted`, and `UNTRUSTED_NOTE`. The cache stays out of the spec: the date family has its own wrapper (SEXT-02), the category cache is read per event before batching (`lib/store/upsert.ts:399-449`), and the on-sale cache keys on a signature the spec never sees. The web `askDateAnswer` stays outside the specs, with WEB-04.
- steps: (1) Add `deepseek-call.ts` with `askDeepSeek` and `ONSALE_SPEC`, switch `extractOnSale`, keep its tests green. (2) Move `callDeepSeekPrice` onto `PRICE_SPEC` with `PRICE_MAX_TOKENS` (4000) as the ceiling and thinking stated as on. (3) Move `callDeepSeekCategory` onto `CATEGORY_SPEC` with `onTruncated` dropping the anchor task. (4) Split `callDeepSeekWithFailure` into the three date specs, keep `callDeepSeekWithFailure` and `callDeepSeek` as thin adapters until SEXT-02 removes their callers. The frozen `inline-rule-learning.ts` (DATE-04) also calls `callDeepSeek`, so that adapter stays until P8. (5) Add an architecture test that only `deepseek-call.ts` imports `fetchDeepSeekJsonWithUsage` and that every exported `*_SPEC` returns a finite `maxTokens`.
- pinned by: tests/lib/deepseek-date-thinking-routing.test.ts, deepseek-truncation-escalation.test.ts, deepseek-date-ceiling-calibration.test.ts, deepseek-split-rule-learning.test.ts, deepseek-learn-accounting.test.ts, deepseek-call-kind-buckets.test.ts, deepseek-timeout-policy.test.ts, category-fix-thinking-disabled.test.ts, category-fix-output-ceiling.test.ts, category-fix-stats.test.ts, onsale-extract.test.ts, onsale-extract-skip-deepseek.test.ts, deepseek-onsale-stats.test.ts, deepseek-price-ceiling.test.ts. They mock `fetchDeepSeekJsonWithUsage`, which stays the seam. Add first: a request-body snapshot per call type (one test file, six cases) so step 4 proves byte-identical bodies.
- depends on: #144 (the directory move, SRUN-10) lands first, and `deepseek-call.ts` goes straight into its `deepseek/`. #285, fixed first. It checks the four fields of a DeepSeek date answer before they are joined into a string, treats a malformed answer as no answer, and logs it as a kind of failure in the DeepSeek call log (auto-fix.ts:147-157, deepseek.ts:601-605). Step 4 moves `hasExtracted` and that call log into the date specs and `askDeepSeek`. It lands first on its own `fix/285` branch. This finding does not change behavior. Only step 4 waits. Supersedes PCD-02.
- size: about 150 lines removed, 120 added / 6 files plus 1 test file
- risk: medium. No rule, regex, or handler changes, so not MODIFY in the CLAUDE.md sense. The risk is a drifted body field (`thinking`, `temperature`), which the snapshot test catches.
- verdict: do. It turns the CLAUDE.md "every call sets `max_tokens`" rule from a convention into a type error, and deletes the `learnRule` flag that selects a different call.

### SEXT-02 One date-answer path: `askDate` and a `DateAnswer` union, and `processAutoFix` split in two
- kind: long-function
- where: apps/scraper/src/lib/autofix/auto-fix.ts:32-59 (`AutoFixResult`), apps/scraper/src/lib/autofix/auto-fix.ts:61-348 (`processAutoFix`), apps/scraper/src/lib/autofix/inline-autofix.ts:269-426 (`applyOccurrenceAutoFix`), apps/scraper/src/lib/autofix/inline-autofix.ts:73-110 (the reader of `answered`), apps/scraper/src/audit.ts:127-147, and in the sources slice apps/scraper/src/sources/sistic.ts:517-659 and apps/scraper/src/sources/eventbrite.ts:513-725
- now: `processAutoFix` is 288 lines, 34 branches, depth 6. It does four jobs in sequence with shared mutable locals (`ruleSaved`, `ruleSavedActive`, `ruleSaveError`): read the cache, ask phase 1, decide and cache, then run phase 2 with four gates and a save. `applyOccurrenceAutoFix` (158 lines, 24 branches) repeats the read-classify-call-build-ISO-`answerToCache`-write sequence, and so do the sistic and eventbrite blocks. Each copy differs only by a policy row:

  | site | cache key | applies at | cache floor | kind |
  | --- | --- | --- | --- | --- |
  | `processAutoFix` | `source` | 70 | 80 | date |
  | `applyOccurrenceAutoFix` | `occurrence:${source}` | 80 | 0 | occurrence |
  | sistic detail | `sistic` | 80 | 0 | date |
  | eventbrite description | `eventbrite` | 80 | 0 | date |

  The result type cannot say which of four outcomes happened. `answered` is derived at auto-fix.ts:110 as `classifyCachedDate(cached) === "answer" || cached.confidence > TRUNCATED_CONFIDENCE`. `ruleSavedActive` is always equal to `ruleSaved` because `shouldBeActive` is the constant `true` (auto-fix.ts:271). Example of the difficulty: `audit.ts:138-145` writes `needs_review` whenever `resolved` is false, which includes a skipped call, the exact reading `inline-autofix.ts:91-98` documents as the bug the `answered` field was added to fix.
- target shape:

  ```ts
  // apps/scraper/src/lib/deepseek/date-answer.ts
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

  // apps/scraper/src/lib/rules/date-rule-learning.ts
  export type LearnOutcome =
    | { kind: "not-attempted", why: "below-threshold" | "not-feasible" | "covered" }
    | { kind: "no-rule" }
    | { kind: "rejected", reason: LearnRejectReason }
    | { kind: "saved", patternName: string }
  export function learnDateRule(source: string, text: string, response: DeepSeekResponse, ctx: DeepSeekCallContext): Promise<LearnOutcome>
  ```

  The two new files go where #144's target layout puts their kind: `date-answer.ts` reads and writes `deepseek_date_cache` through `deepseek-answer-policy.ts` and the date specs, so it goes in `deepseek/`; `date-rule-learning.ts` produces and saves a `date_format_rules` row through `rule-validator.ts` and `saveRule`, so it goes in `rules/`. `askDate` is the only reader and writer of `deepseek_date_cache` on the date path, and builds ISO through `formatSgtIso` (DATE-05). `processAutoFix` becomes about 30 lines: `askDate`, then `learnDateRule` when the answer is `dated`, fresh, and at 80 or more. `AutoFixResult` becomes `{ answer: DateAnswer, learn: LearnOutcome | null }`, and `resolved` becomes a helper `isApplicable(answer, 70)`. `applyOccurrenceAutoFix` keeps its two Supabase lookups and its apply step and calls `askDate`. The sistic and eventbrite blocks call `askDate` with their policy rows (done by PIPE-09 in #170).
- steps: (1) Add `askDate` with the policy table and pin it with its own tests built from `deepseek-negative-answer-cache.test.ts` cases. (2) Move `processAutoFix` lines 97-157 and 307-347 onto it, keep `AutoFixResult` as an adapter so `inline-autofix.ts` and `audit.ts` are untouched. (3) Extract `learnDateRule` from lines 159-305 as a pure move. (4) Switch `applyOccurrenceAutoFix` to `askDate`. (5) Replace `AutoFixResult` with the union and update `applyDateAutoFix` and `audit.ts`, which still writes needs-review for a skipped call. (6) Moving the sistic and eventbrite blocks onto `askDate` is PIPE-09 in #170 (optional). This finding leaves them alone.
- pinned by: tests/lib/auto-fix.test.ts, auto-fix-two-phase.test.ts, auto-fix-covered-skip.test.ts, auto-fix-learn-outcome.test.ts, inline-autofix.test.ts, inline-autofix-cached-negative.test.ts, occurrence-backstop-truncation.test.ts, deepseek-negative-answer-cache.test.ts, deepseek-answer-policy.test.ts. Add first: a table test that runs each of the four policy rows through `askDate` with a mocked cache and asserts what is written.
- depends on: SEXT-01 (the date specs), DATE-04 (`inline-rule-learning.ts` is frozen until P8. It has its own gates and does not call `learnDateRule`, so it needs no edit), DATE-05 (`formatSgtIso` in `packages/types/src/time.ts`). #274 (fix first). It makes the two guard reads of `applyOccurrenceAutoFix` (inline-autofix.ts:278-290) skip the backstop when a read fails, on the fix/274 branch, and lands on the integration branch before this finding. This finding changes no behaviour. Step 4 waits for it. #277 (fix first). It changes which rows the local audit sends to `processAutoFix` and what it does with the result (audit.ts:61-151, the fix is the owner's choice), on the fix/277 branch, and lands on the integration branch before this finding. This finding changes no behaviour. Step 5 waits for it. #285, fixed first. It checks the four fields of a DeepSeek date answer before `processAutoFix` joins them into a string (auto-fix.ts:147-157), and its fix also handles the same join at inline-autofix.ts:257-260. Step 2 moves that join into `askDate`, and step 4 switches `applyOccurrenceAutoFix` to `askDate`. It lands first on its own `fix/285` branch. This finding does not change behavior. Steps 2 and 4 wait for it.
- size: about 220 lines removed, about 140 added / 5 files (`auto-fix.ts`, `inline-autofix.ts`, `audit.ts` and 2 new files). The about 150 lines in sistic and eventbrite belong to PIPE-09 in #170 and are not counted here
- risk: medium. No rule, regex, or handler changes. Thresholds and floors move into a table with the same values. `audit.ts` writes needs-review for a skipped call today and keeps doing so on the union. Not writing it for a skipped call would change existing output and is not done (D10 in #69).
- verdict: do. It is the longest function in the slice and the copy count is four.

### SEXT-03 Category is computed twice and the source's answer, with its hint, is overwritten
- kind: misplaced-logic
- where: apps/scraper/src/lib/store/upsert.ts:182-230 (recompute), packages/types/src/event.ts:249-255 (`_categoryHint`), the sources that set the hint at apps/scraper/src/sources/sports-hub.ts:227 and 351, stb.ts:245, nlb.ts:178, sistic.ts:1130, sentosa.ts:556 and 620
- now: `upsertEvents` recomputes the category from `${_categoryHint} ${title}` (upsert.ts:210-211), so the sportshub arena rule reaches the stored row. When the hint lifts a row out of suspicious, the cached DeepSeek answer is merged with the recompute (`mergeCachedCategory`) and the row skips the category batch. esplanade's and natgallery's venue-only hints were dropped on purpose (fa2ad42f). The 20 source-side `category: categorizeEvent(...)` calls remain, and 18 of them are dead stores that SEXT-11 deletes.
- verdict: fixed by #86 (PR #112), nothing left.

### SEXT-04 Lift the on-sale and category answer parses into functions as they are, and leave the other boundaries' checks unchanged
- kind: missing-boundary-parse
- where:
  - apps/scraper/src/lib/deepseek/deepseek.ts:601-605 and 825: `hasExtracted` checks that `extracted` is an object and `confidence` is a key, then `parsed as DeepSeekResponse`. Consumers concatenate the fields into ISO strings unchecked: apps/scraper/src/lib/autofix/auto-fix.ts:148-157, apps/scraper/src/lib/autofix/inline-autofix.ts:365-372 and 419-424 (written into `_pendingOccurrences[].start_time`), apps/scraper/src/sources/eventbrite.ts:642-650, apps/scraper/src/sources/sistic.ts:611-617. `rule.extract_function` reaches `isRuleBodySafe` at auto-fix.ts:276 with no string check.
  - apps/scraper/src/lib/deepseek/deepseek.ts:970: `parsed as DeepSeekPriceResponse`. `extracted.min`, `max`, `isFree` go to `events.price_min`, `price_max`, `is_free` at apps/scraper/src/lib/price/price-auto-fix.ts:109-119 and apps/scraper/src/lib/autofix/inline-autofix.ts:208-212 with no number or boolean check.
  - apps/scraper/src/lib/category/category-fix.ts:507-518: a parse exists inline, but `r.id` is only truthy-checked and `anchor` is checked later in `processBatch` (category-fix.ts:687).
  - apps/scraper/src/lib/onsale/onsale-extract.ts:334-374: a careful parse (`asParts`, label and showDate checks), inline in a 159-line function, so it is only testable through mocked transport.
  - apps/scraper/src/lib/rules/rule-engine.ts:259: `runExtractSandboxed<RuleResult | null>` is a cast. Only `result.date` truthiness is checked. A rule returning `date: 20261220` (number) or `start: "7pm"` passes. `rule-safety.ts:90-118` guarantees primitives, not shapes. apps/scraper/src/lib/price/price-runner.ts:55-67 checks `min` and `max` but not `currency` or `isFree`.
  - apps/scraper/src/lib/jsonld/jsonld-extractor.ts:50: `obj as unknown as JsonLdEvent` types `startDate` as `string` with no check. Consumers do not trust it and each re-parse with `new Date(String(ld.startDate))`: apps/scraper/src/sources/luma.ts:425-433, apps/scraper/src/sources/meetup.ts:280-291, and `looksLikePlaceholderInstant` at apps/scraper/src/sources/national-gallery.ts:289.
  - apps/scraper/src/lib/dates/date-handler.ts:73 and 93, apps/scraper/src/lib/handlers/sistic.ts:136-137: handler `context` is `Record<string, unknown>` read with `as string`. Internal, but the only fields ever passed are sistic's `startDate` and `endDate` (sources/sistic.ts:1061-1064). No caller passes `eventDate`.
- now: each consumer decides for itself how much to trust a field, and a malformed field becomes a wrong value downstream instead of a counted `unparseable`. Example: a model answer with `start_time: "7pm"` builds `2026-12-20T7pm:00+08:00` at auto-fix.ts:149, which is written to the cache and the event. This is defect #285.
- target shape: move the two parses that sit inline in long functions out into functions as they are, returning the existing type or null.
  - `parseCategoryAnswer(raw: unknown, ids: ReadonlySet<string>): CategoryFixResult[]` moves category-fix.ts:507-518 and the anchor check out of `processBatch`.
  - `parseOnSaleAnswer(raw: unknown): { tiers: OnSaleTier[], confidence: number } | null` moves onsale-extract.ts:334-374 out as a pure move.
  - The date and price answers, the output of learned rules and the JSON-LD timestamps keep today's checks, with the date answer's check as the fix for #285 leaves it: SEXT-01's date specs use `hasExtracted` plus the cast as `parse` and the price spec uses the cast; SEXT-05 moves the `result.date` check of `tryRules` and the `min` and `max` check of `runExtract` into `runSandboxedRules` as they are; the sources go on re-parsing JSON-LD `startDate` themselves.
  - `DateHints = { structuredStart?: string, structuredEnd?: string }` replaces `Record<string, unknown>` on `extractDateTime` and `SourceHandler`. Step 2 of SEXT-06 in #158 is the reference for this item, and this finding does not do it.
  The two parse functions plug into the spec `parse` field (SEXT-01). DB rows are the other boundary in this slice: `lib/store/supabase.ts:10` builds an untyped client, so rows are cast at rule-engine.ts:102, price-runner.ts:159, rule-validator.ts:226, category-keyword-cache.ts:56, upcoming-releases-query.ts:39, and deepseek-onsale-cache.ts:106, and price-runner.ts:33-40 hands untyped rows to `ruleTableReads<PricePattern>`, which takes them as `PricePattern[]`. A typed client from generated `Database` types is SRUN-11's change (optional, same work unit).
- steps: (1) Extract `parseOnSaleAnswer` and `parseCategoryAnswer` as pure moves with unit tests. (2) Type the handler hints: step 2 of SEXT-06 in #158 is the reference, and this finding does not do it.
- pinned by: tests/lib/onsale-extract.test.ts, deepseek-onsale-stats.test.ts, category-fix.test.ts, category-anchor-learning.test.ts. Pure moves, so no new test first.
- depends on: SEXT-01 for wiring. #285 (fix first). It adds a format check on the four fields of a DeepSeek date answer (auto-fix.ts:147-157), and this finding moves the check as fixed; it lands on a fix/285 branch and merges into the integration branch before this finding. This finding changes no behavior.
- size: about 60 lines moved / 2 files, plus 2 test files
- risk: low. Pure moves. A format check on the DeepSeek date fields is defect #285, and its fix adds it. Format checks on the DeepSeek price fields and on learned-rule output, and reading the luma and meetup JSON-LD timestamps with `fromISO` in SGT, would reject or re-read input that is accepted today. That would change existing output and is not done (D10 in #69).
- verdict: do. It makes two parses that are only testable through mocked transport testable on their own, and SEXT-01's specs plug straight into them.

### SEXT-05 Learned rules: a shared sandboxed runner and one candidate gate, not one interface for all three
- kind: other
- where: apps/scraper/src/lib/rules/rule-engine.ts:22-119 and 245-275 (`ruleTableReads`, `loadRules`, `tryRules`), the failure record at apps/scraper/src/lib/rules/rule-engine.ts:208-233 (`recordRuleFailure`), apps/scraper/src/lib/price/price-runner.ts:33-74 and 182-201 (`loadPricePatterns`, `runExtract`, `tryPricePatterns`), the candidate gates at apps/scraper/src/lib/autofix/auto-fix.ts:276-285 and apps/scraper/src/lib/price/price-auto-fix.ts:87-91, the saves at apps/scraper/src/lib/rules/rule-engine.ts:289-363 and apps/scraper/src/lib/price/price-runner.ts:76-180, the category path at apps/scraper/src/lib/category/category-keyword-cache.ts:42-77, apps/scraper/src/lib/category/categorize.ts:459-481, apps/scraper/src/lib/category/category-fix.ts:682-706
- now: the three paths share the words load, match, record, learn. Loading is already one piece of code (below); the other mechanics differ. Date and price run DeepSeek-written code in the sandbox behind a regex pre-filter, with a per-source cache. Category keywords are plain strings matched with `matchesKeyword`, never executed, read whole in pages. The date and price run loops are parallel copies (`is_active`, `isRegexPatternSafe`, `safeRegexTest`, `runExtractSandboxed`, record a throw). Both hand a throwing rule to the same `recordRuleFailure(kind, rule, err)` (rule-engine.ts:208-233; price joined with #130, price-runner.ts:68-72), and the orchestrator drains it into the digest with `drainRuleFailures` (orchestrator.ts:174, #91). `tryRules` has one more option, `candidate`: a rule the validator is still trying is logged, not counted. The three tables share one loader, `ruleTableReads(kind, table, query)` (rule-engine.ts:22-86): concurrent callers share one read, a failed read (a returned error or a thrown one) is recorded for the digest (`drainRuleReadFailures`, orchestrator.ts:175), and the table is read again up to `MAX_RULE_READS` times. Dates (#134), prices (#243) and category keywords (#253) each build a cache with it, and the orchestrator clears all three at the start of every run (orchestrator.ts:305-312, #239, #253). It lives in the date module rule-engine.ts, so price-runner.ts and category-keyword-cache.ts both import it from there, and price-runner.ts also imports `recordRuleFailure` and `hashSuffix` from it. The candidate gate (`isRuleBodySafe` then `isRegexPatternSafe`) is written twice with the same error strings and a third time in `inline-rule-learning.ts` (DATE-04). Both saves treat the regex as a format's identity, by different means: date upserts on `source,regex_pattern` and retries with a `hashSuffix` name on a `pattern_name` collision, for the reason at rule-engine.ts:314-322; `price_patterns` has only UNIQUE (source, pattern_name), so price reads the stored rows, updates the body of a row with the same regex, and otherwise inserts under the name or the name plus `hashSuffix` (#84's fix, with `hashSuffix` exported from rule-engine.ts).
- target shape: share the two things that are identical, keep the rest apart.

  ```ts
  // apps/scraper/src/lib/rules/learned-rules.ts
  export interface SandboxedRule { source: string, pattern_name: string, regex_pattern: string, extract_logic: string }
  export function runSandboxedRules<Out>(
    rules: readonly SandboxedRule[],
    text: string,
    parse: (raw: unknown) => Out | null,       // today's acceptance check, moved as is: a set result.date for dates, runExtract's min and max check for prices
  ): Out | null                                  // a throw goes to recordRuleFailure for both kinds
  export function checkRuleCandidate(rule: { regex_pattern: string, extract_function: string }):
    null | { reason: "unsafe-body" | "unsafe-regex", message: string }
  ```

  `tryRules` and `tryPricePatterns` become three-line callers. `processAutoFix` (or `learnDateRule`, SEXT-02) and `processPriceAutoFix` call `checkRuleCandidate`. `runSandboxedRules` carries `tryRules`' `candidate` option. `ruleTableReads` and the two failure records (`recordRuleFailure`, `recordRuleReadFailure`, their two drain functions and the `RuleFailure` and `RuleReadFailure` types) move into `learned-rules.ts` as they are: a reader all three tables share does not belong in the date module, and `runSandboxedRules` records failures, so leaving the records in rule-engine.ts would make the two files import each other. rule-engine.ts keeps only what is the date table's own (`loadRules`, `tryRules`, `isCoveredByActiveRule`, `saveRule`, `hashSuffix`). Each table's query, saver, conflict target, validator, and coverage gate stay per table, because they change for different reasons. Category keywords stay out of the runner: a single interface over a code-executing rule and a keyword row would add a layer with two branches inside every method.
- steps: (1) Add `learned-rules.ts` and move `ruleTableReads` and the two failure records into it as they are, with `rule-engine.ts`, `price-runner.ts`, `category-keyword-cache.ts`, `orchestrator.ts`, `email.ts` and `health-history.ts` importing them from there. (2) Add `runSandboxedRules` and move `tryRules` onto it, keeping the `candidate` option as is. (3) Move `tryPricePatterns` onto it, with the `price-runner.test.ts` case that a throwing price rule reaches the digest staying green. (4) Add `checkRuleCandidate` and call it from both learners.
- pinned by: tests/lib/rule-engine.test.ts, rule-engine-failure-visibility.test.ts, rule-engine-read-failure.test.ts, price-runner-read-failure.test.ts, category-keyword-cache-read-failure.test.ts, rule-safety.test.ts, rule-sandbox-function-expression.test.ts, price-runner.test.ts, price-autofix-rule-independence.test.ts, price-auto-fix.test.ts, auto-fix-learn-outcome.test.ts
- depends on: replaces PCD-14. #276 (fix first). It turns a value a learned rule throws into a string within the sandbox timeout, and changes `String(err)` in `recordRuleFailure` (rule-engine.ts:215), the catch of `tryRules` and `runExtract` (rule-engine.ts:264-272, price-runner.ts:68-72) or `runExtractSandboxed` (rule-safety.ts:71-126), on the fix/276 branch, and lands on the integration branch before this finding. This finding changes no behaviour.
- size: about 45 lines removed, 35 added, and about 185 moved as they are / 9 files
- risk: medium. Moving execution is a pure move. A UNIQUE (source, regex_pattern) on `price_patterns` needs a migration and is out of this finding. Its SQL is in a comment on PR #211 and waits for the owner.
- verdict: do the move of the shared reader and failure records, the runner, and the gate. Leave a three-way run interface undone.

### SEXT-06 The date chain as data, typed hints, and handlers that can say "I fell back"
- kind: implicit-contract
- where: apps/scraper/src/lib/dates/date-handler.ts:18-99 (`SourceHandler`, `sourceHandlers`, `extractDateTime`), apps/scraper/src/lib/handlers/gbtb.ts:50-178 (`parseDateRangeDetailed`, `parseDateRange`, `handle`), apps/scraper/src/lib/handlers/nparks.ts:56-61, the acceptance and backstop code in the sources at apps/scraper/src/sources/sports-hub.ts:503-507, apps/scraper/src/sources/nparks.ts:404-420, apps/scraper/src/sources/gardens-by-the-bay.ts:179-196 and 272-276, apps/scraper/src/sources/sistic.ts:1061-1064 and 1324-1326
- now: Layers 0 to 3.5 are one 55-line function, so a reader can see the order. The layers do not share a contract. Layer 1 and Layers 2 and 3.5 require a `date`, Layer 3 returns any non-null handler result. Layers 1 and 3 are both a bare `catch {}` (date-handler.ts:62-65 and 85-87). A failed Layer 1 read is recorded and reported by `loadRules` (#134), so that catch only makes this text skip the rules. A Layer 3 handler throw leaves no record, which is defect #292. The real end of the chain is spread over five files: each source decides whether a pipeline result is good enough (sportshub needs a clock time, nparks rejects `00:00`, gbtb accepts anything), then defers DeepSeek and runs it later in its own `mapWithConcurrency`. The handler type cannot say "fell back", only return null. gbtb `handle` reads `kind` from `parseDateRangeDetailed` (#88's fix): a day and month it cannot read returns null, for the later layers and the DeepSeek backstop, and text that names no day ("Daily", "Ongoing") returns the scrape's SGT date on purpose. The tuple wrapper `parseDateRange` (gbtb.ts:149-152) drops `kind` and has no production caller left, only two test files. nparks detects a fallback by comparing to a freshly computed UTC-midnight today string (handlers/nparks.ts:58-61).
- target shape:

  ```ts
  // apps/scraper/src/lib/dates/date-handler.ts
  export type DateLayerName = "iso" | "learned-rule" | "shared-undated" | "source-handler" | "shared-dated"
  export interface DateHints { structuredStart?: string, structuredEnd?: string }
  interface DateLayer {
    readonly name: DateLayerName
    readonly when?: (text: string) => boolean
    readonly accept?: (r: ScheduleResult) => boolean
    readonly run: (text: string, source: string, hints: DateHints) => ScheduleResult | null | Promise<ScheduleResult | null>
  }
  const DATE_CHAIN: readonly DateLayer[] = [
    { name: "iso", run: (t) => parseISODateTime(t) },
    { name: "learned-rule", run: async (t, s) => tryRules(await loadRules(s), t) },
    { name: "shared-undated", when: (t) => !hasExplicitDate(t), run: (t) => parseMultiSessionNotes(t), accept: (r) => !!r.date },
    { name: "source-handler", run: runSourceHandler },
    { name: "shared-dated", when: hasExplicitDate, run: (t) => parseMultiSessionNotes(t), accept: (r) => !!r.date },
  ]
  export async function extractDateTime(text: string, source: string, hints: DateHints = {}): Promise<ScheduleResult | null>
  ```

  `extractDateTime` loops over `DATE_CHAIN` and each layer's `accept` decides, as today: the two shared-parser layers need `r.date`, every other layer accepts any non-null result. Layer 3 accepts a handler result without a date today, which #305's `date-handler-layers.test.ts` pins; making every layer require a date would change existing output and is not done (D10 in #69). A thrown layer is skipped, as today. Recording the throw is defect #292 and comes with its fix; this finding moves the `catch` as fixed. The DeepSeek backstop stays outside the array, because it is batched and deferred by design. What moves into one place is each source's acceptance rule: `SOURCE_DATE_PROFILES: Record<string, { load: () => Promise<{ handle: SourceHandler }>, accept: (r: ScheduleResult) => boolean }>`, with `accept` for sportshub `r.start !== null` and for nparks `r.start !== "00:00"`. A source then calls `resolveDate(text, source, hints): Promise<{ kind: "resolved", iso: [string, string | null] } | { kind: "needs-backstop" }>` instead of `extractDateTime` plus `scheduleToISO` plus its own check.
- steps: (1) Replace the body of `extractDateTime` with the array and loop, a pure move. `date-handler.test.ts` stays green. (2) Type `DateHints` and drop the dead `eventDate` read. (3) Add `accept` per source and `resolveDate`, migrate the four sources one per commit.
- pinned by: tests/lib/date-handler.test.ts, tests/lib/handlers/gbtb.test.ts, tests/lib/handlers/nparks.test.ts, tests/lib/handlers/sistic.test.ts, tests/lib/handlers/sportshub.test.ts, tests/lib/schedule-parser.test.ts, tests/sources/nparks.test.ts, tests/sources/sistic.test.ts, tests/sources/sports-hub.test.ts, tests/sources/gbtb.test.ts (#88 added the cases that `info` naming no day stays on the SGT date and an unread date goes to the backstop), tests/lib/rule-engine-read-failure.test.ts.
- depends on: DATE-05. DATE-01's six dead registry keys (onepa, mandai, sentosa, esplanade, national-gallery, stb) are frozen until P8, and step 1 carries them into the new array unchanged. #271 (fix first). It changes where nparks uses a UTC date as "today" and as the "no date parsed" marker (handlers/nparks.ts:10-12 and 57-61, sources/nparks.ts:238-240 and 416-421), on the fix/271 branch, and lands on the integration branch before this finding. This finding changes no behaviour. Only step 3's move of the nparks acceptance check waits for it. #292 (fix first). It makes the Layer 3 `catch` record a handler's throw (date-handler.ts:78-88), and step 1 writes that layer into the array; it lands on a fix/292 branch and merges into the integration branch before this finding. This finding changes no behavior.
- size: about 30 lines removed from `date-handler.ts`, about 40 lines removed across four sources, 30 added / 7 files
- risk: steps 1 and 2 low (the loop's uniform `date` check is a no-op for the four live handlers, none of which returns a dateless result). Step 3 is a move of four predicates.
- verdict: do for steps 1 and 2. maybe for step 3, since four sources with four different predicates is the honest shape and a profile table only pays if a fifth chain source arrives.

### SEXT-07 Re-split the five fix modules by domain
- kind: module-layout
- where: apps/scraper/src/lib/autofix/auto-fix.ts:1-348, apps/scraper/src/lib/autofix/inline-autofix.ts:1-426, apps/scraper/src/lib/autofix/autofix-buffer.ts:1-103, apps/scraper/src/lib/price/price-auto-fix.ts:1-231, apps/scraper/src/lib/category/category-fix.ts:1-723, apps/scraper/src/lib/category/category-fix-buffer.ts:1-96
- now: the actual call graph (every edge opened):

  ```
  sources/nparks.ts:420, gardens-by-the-bay.ts:274, sports-hub.ts:964, sistic.ts:1326
    -> inline-autofix.applyDateAutoFix (:41) -> scrape-session-dedup.dedupedDeepSeekCall
       -> auto-fix.processAutoFix (:61)
          -> deepseek-cache get/put, deepseek-answer-policy
          -> deepseek.callDeepSeekWithFailure (phase 1), deepseek.callDeepSeek learnRule (phase 2)
          -> rule-engine.isCoveredByActiveRule, rule-validator, rule-safety, rule-engine.saveRule
       -> autofix-buffer.recordDateAutoResolved | recordDateNeedsReview
  src/audit.ts:127 -> auto-fix.processAutoFix -> supabase update        (skips inline-autofix)
  sources/stb.ts:284-315 and sources/mandai.ts:33-61 (same code)
    -> price-prose, price-ask-state.hydratePriceAskState, price-runner.tryPricePatterns
    -> inline-autofix.applyPriceAutoFix (:164) -> price-auto-fix.processPriceAutoFix (:50)
          -> deepseek.callDeepSeekPrice, rule-safety, price-runner.savePricePattern
       -> autofix-buffer.recordPriceFix
  lib/store/upsert.ts:328 -> inline-autofix.applyOccurrenceAutoFix (:269)
    -> supabase events + event_occurrences, deepseek-cache, deepseek.callDeepSeekWithFailure(kind occurrence)
    -> autofix-buffer.recordDateNeedsReview
  lib/store/upsert.ts:399-449 -> category-fix.isSuspiciousCategory, deepseek-category-cache, category-fix-buffer.enqueueSuspicious
  lib/run/orchestrator.ts:331 -> category-fix-buffer.flushAll -> category-fix.processBatch (:622)
    -> callDeepSeekCategory -> deepseek.fetchDeepSeekJsonWithUsage   (skips the date/price wrappers)
    -> supabase events update + category_keywords upsert, deepseek-category-cache put, category-keyword-cache clear
    -> autofix-buffer.recordCategoryFix
  src/audit.ts:288, 291 -> category-fix.runCategoryFix, price-auto-fix.runPriceFix
  sources/sistic.ts:517-659, sources/eventbrite.ts:513-725
    -> deepseek.callDeepSeekWithFailure + deepseek-cache + deepseek-answer-policy + autofix-buffer   (skip every fix module)
  lib/run/orchestrator.ts:213 -> autofix-buffer.drainAutoFix, src/runner.ts:39 -> recordTotalProcessed
  seed-tech-keywords.ts (frozen, not edited) -> category-fix (pure helpers only, but the import loads supabase.ts)
  ```

  The modules are cut by when they run (inline, batch, audit) and not by what they decide. `inline-autofix.ts` holds a date applier, a price applier with its migration flag, and an occurrence backstop with two Supabase reads, three jobs with nothing shared but the file. `category-fix.ts` holds seven pure anchor functions, the prompt, the call, the parse, the apply-cache-learn loop, and the audit sweep. Tests for the pure anchor rules have to `vi.mock("../../src/lib/store/supabase.js")` (tests/lib/category-fix.test.ts:4, tests/lib/seed-tech-keywords.test.ts:22) because importing `category-fix.ts` loads the Supabase client.
- target shape: three domains, each a ladder of pure policy, then the ask, then apply-and-report. New files go straight into their subdirectory in #144's target layout.
  - Date: `deepseek/date-answer.ts` (`askDate`, `DateAnswer`, SEXT-02), `rules/date-rule-learning.ts` (`learnDateRule`), `autofix/date-backstop.ts` (`applyDateAutoFix`, `applyOccurrenceAutoFix`, from inline-autofix.ts:41-111 and 252-426). `auto-fix.ts` reduces to `processAutoFix` as a 30-line composition, or is deleted once `applyDateAutoFix` and `audit.ts` call the two parts.
  - Price: `price/price-backstop.ts` with `enrichPriceFromProse` (SEXT-08), `applyPriceAutoFix` (inline-autofix.ts:132-229), and `processPriceAutoFix`.
  - Category: `category/category-anchor.ts` (pure: `extractCategoryKeyword`, `isUsableCategoryKeyword`, `chooseAnchor`, `buildKeywordRules`, `needsAnchorSuggestion`, `chunkCategoryBatches`, `isSuspiciousCategory`, category-fix.ts:17-212), `category/category-batch.ts` (`CATEGORY_SPEC`, `processBatch`, `cacheAnswer`), `category-fix-buffer.ts` unchanged.
  - Audit sweeps: `runCategoryFix` and `runPriceFix` move next to `src/audit.ts`, their only caller (SEXT-09).
  - `autofix-buffer.ts` stays as the digest accumulator. It imports its item types from `email.ts` (autofix-buffer.ts:19), the renderer. Those four types (`AutoResolvedItem`, `NeedsReviewItem`, `CategoryFixItem`, `PriceFixItem`) move to `lib/digest/report.ts` with SRUN-01 in #157, and `autofix-buffer.ts` imports them from there, so the accumulator no longer depends on the renderer.
- steps: (1) Move the pure anchor functions to `category-anchor.ts` and re-export from `category-fix.ts`, then drop the supabase mock from `category-fix.test.ts` (`seed-tech-keywords.test.ts` tests frozen code and is not edited). (2) Split `inline-autofix.ts` into the date and price backstop files with re-exports. (3) Move the audit sweeps (SEXT-09). (4) Update importers (`upsert.ts`, the six sources, and the frozen `seed-tech-keywords.ts`, which gets only its import path changed) and delete the re-exports in the same wave.
- pinned by: every suite named in SEXT-02, plus tests/lib/category-fix*.test.ts (8 files), category-anchor-*.test.ts, category-keyword-guard.test.ts, seed-tech-keywords.test.ts (frozen, not edited), price-auto-fix.test.ts, price-enrich-hydrates.test.ts. Pure moves, so no new test first.
- depends on: SEXT-02 for the date half. The category and price halves can go first. #274 (fix first). It makes the two guard reads of `applyOccurrenceAutoFix` (inline-autofix.ts:278-290) skip the backstop when a read fails, on the fix/274 branch, and lands on the integration branch before this finding. This finding changes no behaviour. Only step 2's move of it into `date-backstop.ts` waits for it. #282, fixed first. It makes `processBatch` log a failed `events.category` write and record a database warning (category-fix.ts:662-667). It lands first on its own `fix/282` branch. This finding does not change behavior. The move of `processBatch` into `category-batch.ts` waits for it. #283 and #284, fixed first. #283 pages the read of `runCategoryFix` (category-fix.ts:534-537), and #284 pages the read of `runPriceFix`, reports a failed read, and stops counting a failed write as fixed (price-auto-fix.ts:175-208). Each lands first on its own `fix/N` branch. This finding does not change behavior. Step 3's move of the audit sweeps waits for them. #285, fixed first. It checks the fields of a DeepSeek date answer, and its fix also handles the same join at inline-autofix.ts:257-260. It lands first on its own `fix/285` branch. This finding does not change behavior. Step 2's split of `inline-autofix.ts` waits for it.
- size: about 1,400 lines moved, about 30 removed / 12 files
- risk: low. Pure moves with re-exports for one wave. The `vi.mock` paths in tests change with the files, which is the main churn.
- verdict: do, category first. It is the move that lets each later finding land in a file that has one job.

### SEXT-08 The price-prose pipeline lives in two sources and its order rule is unenforced
- kind: implicit-contract
- where: apps/scraper/src/sources/stb.ts:284-315 (`enrichPriceFromPatterns`), apps/scraper/src/sources/mandai.ts:33-61 (`enrichMandaiPriceFromPatterns`), apps/scraper/src/lib/price/price-ask-state.ts:36-78, apps/scraper/src/lib/autofix/inline-autofix.ts:144-175 (`priceAskedColumnEnabled`, `alreadyAsked`)
- now: the two source functions are the same 28 lines with only the source id changed. They encode the lib's price chain (snippet, then learned patterns, then DeepSeek) and its contract that `hydratePriceAskState` must run before `applyPriceAutoFix`, or the skip in `alreadyAsked` can never fire and the same card is re-billed every run. The module doc lists that order as an invariant held only by two tests (`price-enrich-hydrates.test.ts`, `price-auto-fix.test.ts`). A third source that wires prose price would have to copy the block and remember the order.
- target shape: `export async function enrichPriceFromProse(source: string, events: Array<ScraperEvent | EventInsert>): Promise<void>` in the module that holds `applyPriceAutoFix`: `inline-autofix.ts` today, and step 2 of SEXT-07 splits it out with `applyPriceAutoFix` into the price backstop module `price/price-backstop.ts`. It selects targets, hydrates once, then runs `tryPricePatterns` or `applyPriceAutoFix` under `mapWithConcurrency(..., DEEPSEEK_CONCURRENCY, ...)`. It does not go in `price-runner.ts`: `inline-autofix.ts` imports `price-auto-fix.ts`, which imports `savePricePattern` and `clearPricePatternCache` from `price-runner.ts`, so `price-runner.ts` importing `applyPriceAutoFix` would close the cycle `price-runner` → `inline-autofix` → `price-auto-fix` → `price-runner` (inline-autofix.ts:16, price-auto-fix.ts:18). In `inline-autofix.ts` it only adds imports of `price-runner.ts`, `price-ask-state.ts`, `price-prose.ts` and `map-with-concurrency.ts`, none of which imports `inline-autofix.ts`. `stb.ts` and `mandai.ts` each call it in one line, and no source imports `hydratePriceAskState` or `applyPriceAutoFix` after that. Both stay exported (`inline-autofix.ts` and the lib tests use them), so an architecture test pins that `src/sources/` imports neither, and the order is set only inside lib.
- steps: (1) Add `enrichPriceFromProse` to `inline-autofix.ts` with the stb body, the source id made a parameter, and a lib test. (2) Point `enrichPriceFromPatterns` and `enrichMandaiPriceFromPatterns` at it and keep their tests green. (3) Inline the two wrappers at their call sites, move the two source tests to calling `enrichPriceFromProse`, and add the architecture test.
- pinned by: tests/lib/price-enrich-hydrates.test.ts, price-auto-fix.test.ts, price-asked-hydrate.test.ts, price-asked-state.test.ts, tests/sources/mandai-price-fallback.test.ts (mandai and visitsg; stb-price-fallback.test.ts merged into it)
- depends on: none. PIPE-06 describes the same pair of functions and is folded into this finding; it adds only the jscpd evidence (mandai.ts:33-42 = stb.ts:284-293).
- size: about 50 lines removed, 30 added / 4 files
- risk: low. A pure move. Nothing a parser accepts changes.
- verdict: do.

### SEXT-09 The two audit sweeps live in the wrong module, and failed updates leave no log
- kind: misplaced-logic
- where: apps/scraper/src/lib/category/category-fix.ts:533-575 (`runCategoryFix`), apps/scraper/src/lib/price/price-auto-fix.ts:150-231 (`runPriceFix`), callers at apps/scraper/src/audit.ts:287-291
- now: both are audit-only jobs (fetch rows, loop, write) sitting in domain modules, which is why `price-auto-fix.ts` imports `supabase` and `category-fix.ts` cannot be imported without credentials. Both read `events` with one unpaged select (category-fix.ts:534-537, price-auto-fix.ts:175-185, #283 and #284). PostgREST clamps a response at 1,000 rows (CLAUDE.md, admin rule), and `categorize.ts:284` cites 1,459 live events, so `runCategoryFix` sees at most the first 1,000 active events. `runPriceFix` ignores the update error at price-auto-fix.ts:200-208 and counts the row as fixed (#284). `processBatch` drops an update error with a bare `continue` (category-fix.ts:667), so a failed category write is neither logged nor reported (#282).
- target shape: move both sweeps beside `src/audit.ts` (for example `src/audit-sweeps.ts`). The domain modules keep `processBatch` and `processPriceAutoFix`. The fixes for #283 and #284 page the two sweeps' reads, make `runPriceFix` report a failed read and stop it counting a failed write as fixed, and this finding moves their fixed code as it is. The fix for #282 makes `processBatch` log a failed write, and this finding does not move `processBatch`.
- steps: (1) Move both functions to the audit module, a pure move.
- pinned by: tests/lib/category-fix.test.ts, price-auto-fix.test.ts. The fixes for #282 and #284 add the test that a failed update is logged.
- depends on: SEXT-07. #282 changes `processBatch` (category-fix.ts:662-667), which stays where it is; this finding does not move it, so it does not wait for #282. #283, fixed first. It pages the read of `runCategoryFix` (category-fix.ts:534-537). It lands first on its own `fix/283` branch. This finding does not change behavior. #284, fixed first. It pages the read of `runPriceFix`, reports a failed read, and stops counting a failed write as fixed (price-auto-fix.ts:175-208). It lands first on its own `fix/284` branch. This finding does not change behavior. Step 1's move of the two sweeps waits for #283 and #284.
- size: about 130 lines moved / 4 files
- risk: low. A pure move, audit-only.
- verdict: do.

### SEXT-10 `tryParseRecurring` is six copies of one loop over a pattern table, and its result type allows impossible states
- kind: long-function
- where: apps/scraper/src/lib/occurrences/occurrence-text-parser.ts:295-479 (`tryParseRecurring`), apps/scraper/src/lib/occurrences/occurrence-text-parser.ts:37-51 (`OccurrenceTextResult`), apps/scraper/src/lib/occurrences/occurrence-text-parser.ts:590-674 (`parseOccurrenceText`)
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
- where: apps/scraper/src/lib/category/categorize.ts:423-557, callers at apps/scraper/src/lib/store/upsert.ts:199-211 (the `categorize` closure, which runs twice for a hinted row), apps/scraper/src/lib/category/backfill-category.ts:63, apps/scraper/scripts/seed-tech-keywords.ts:76 (frozen, not edited), 20 source sites, and 173 calls in 6 test files
- now: `categorizeEvent(title, description?, isFree?, source?, priceMin?, priceMax?, dbKeywords?, firedKeywords?)`. Sources pass 2 to 4 arguments, so `source` is silently absent at 8 sites (sentosa, sistic, gbtb, eventbrite, mandai, reddit, nlb), and the source rules (`ARTS_SOURCES` has `gbtb`, `MUSIC_SOURCES` has `sistic`) never fire there. That is hidden because upsert recomputes with `source` and writes over the source value. Since #86 the source's label reaches the recompute through `_categoryHint`, so 18 of the 20 source calls are dead stores. sportshub's two are still read before the upsert, to pick the on-sale targets (sports-hub.ts:990). `firedKeywords` is a mutable `Set` the function writes into. The title and text preprocessing (punctuation strip plus `FALSE_POSITIVE_PHRASES`) is written twice at lines 438-451.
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
- steps: (1) Extract the three helpers as pure moves. (2) Add the object signature beside the positional one. (3) Move upsert and backfill to it. (4) Delete the 18 dead `category: categorizeEvent(...)` source calls, which changes no stored category, and make `category` optional on `ScraperEvent`, since upsert always fills it. One source per commit, and a source test that asserts the source-side `category` moves to asserting `_categoryHint`. sportshub's two move to the object signature. (5) Move tests with a codemod, then delete the positional form. The frozen `scripts/seed-tech-keywords.ts` and `tests/lib/seed-tech-keywords.test.ts` (2 calls) change their call sites only in this step, the build-needed edit that the #171 freeze rule allows.
- pinned by: tests/lib/categorize.test.ts, categorize-db-keyword-matching.test.ts, categorize-keyword-usage.test.ts, categorize-tech.test.ts, category-sticky-loop.test.ts, backfill-category.test.ts, upsert.test.ts, and for step 4 tests/sources/sports-hub-aem.test.ts, tests/sources/sistic.test.ts, tests/sources/nparks.test.ts, tests/sources/meetup.test.ts
- depends on: #183 (fix first). It rewrites the date-only `start_time` and `end_time` in sports-hub.ts `cardToEvent` (:224-225), on the fix/183 branch, and lands on the integration branch before this finding. This finding changes no behaviour. Only step 4's edit at sports-hub.ts:226 waits for it. The other steps do not. #259 (fix first). It changes how sportshub joins a card's description and venue name (sports-hub.ts:194-198 and 334-336), and may put the venue into `_categoryHint`, on the fix/259 branch, and lands on the integration branch before this finding. This finding changes no behaviour. Only step 4's two edits at sports-hub.ts:226 and 350 wait for it.
- size: about 50 lines removed, 30 changed, 173 test calls rewritten / 24 files
- risk: low. No keyword, regex, or source rule changes. Every value step 4 deletes is overwritten by upsert, so stored categories do not change and making `source` required is a type change only.
- verdict: do.

### SEXT-12 Ten price shapes for one value
- kind: weak-type
- where: apps/scraper/src/lib/handlers/mandai-price.ts:3-8 (`price_min`, `is_free`), apps/scraper/src/lib/handlers/esplanade-price.ts:33, apps/scraper/src/lib/handlers/meetup-price.ts:199, apps/scraper/src/lib/handlers/nparks-price.ts:23 and 74, apps/scraper/src/lib/handlers/gbtb-price.ts:43, apps/scraper/src/lib/handlers/sportshub-price.ts:125, apps/scraper/src/lib/handlers/sportshub-price-table.ts:51-56, apps/scraper/src/lib/handlers/natgallery-ticket.ts:105-110, apps/scraper/src/lib/handlers/_price-base.ts:79-84, apps/scraper/src/lib/price/price-runner.ts:26-31, apps/scraper/src/lib/price/price-auto-fix.ts:41, apps/scraper/src/lib/deepseek/deepseek.ts:869-874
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
- where: apps/scraper/src/lib/dates/schedule-parser.ts:42-46 (`getSGTNow`, used by `parseRecurringSchedule`), 240 (`parseMultiSessionNotes`), 387 (the year window in `parseEventDateExplicit`), apps/scraper/src/lib/occurrences/occurrence-text-parser.ts:617, apps/scraper/src/lib/handlers/gbtb.ts:54, apps/scraper/src/lib/handlers/nparks.ts:10 and 58-59, apps/scraper/src/lib/handlers/sistic.ts:56, apps/scraper/src/lib/handlers/mandai.ts:211, apps/scraper/src/lib/handlers/sentosa.ts:44 and 51, apps/scraper/src/lib/dates/date-utils.ts:115 (frozen, not edited), and the prompt clocks at apps/scraper/src/lib/deepseek/deepseek.ts:540 and apps/scraper/src/lib/onsale/onsale-extract.ts:146
- now: "today" is read inside the parsers, each in its own way: UTC midnight (nparks), the SGT date held as UTC midnight (gbtb), a `toLocaleString` round trip (`getSGTNow`), Luxon in SGT (`parseMultiSessionNotes` and `parseEventDateExplicit`), and a bare `new Date()` (mandai, sentosa, `parseOccurrenceText`). Tests can pin it only with global fake timers: 38 lines of `tests/lib/schedule-parser.test.ts` use `vi.setSystemTime` or `vi.useFakeTimers`, all added by the defect fixes (#70, #123, #133, #135). `groupedSessionYear(eventDate, todayYmd)`, added for #123, already takes "today" as a parameter, but its two callers `parseMultiSessionNotes` and `parseOccurrenceText` each read the clock first.
- target shape: pass the clock down. The parsers that need it take `now: DateTime` (SGT, from `sgt-time.ts`) as the last argument, defaulting to `DateTime.now().setZone(SGT)` only at the public entry (`extractDateTime`, `parseOccurrenceText`, `parseMultiSessionNotes`). The year window in `parseEventDateExplicit` (SGT year -2 to +4) and the `todayYmd` passed to `groupedSessionYear` both come from that `now`. `DateHints` (SEXT-06) carries `now` through the chain.
- steps: (1) Add `now` to `parseMultiSessionNotes`, `parseRecurringSchedule` and `parseEventDateExplicit` with the same default, and a pinned-clock test. (2) Add it to `parseOccurrenceText` and the gbtb, nparks, mandai, sentosa handlers.
- pinned by: tests/lib/schedule-parser.test.ts, occurrence-text-parser.test.ts, handlers/gbtb.test.ts, handlers/nparks.test.ts, handlers/mandai.test.ts, handlers/sentosa.test.ts, date-utils.test.ts (tests frozen code, not edited)
- depends on: DATE-05 in #148, done first. It rewrites `getSGTNow` the Luxon way, and step 1 adds `now` to the code as DATE-05 leaves it. #271 (fix first). It changes how the nparks handler reads "today" (handlers/nparks.ts:10-12 and 57-61), on the fix/271 branch, and lands on the integration branch before this finding. This finding changes no behaviour. Only step 2's `now` for the nparks handler waits for it.
- size: about 40 lines changed / 9 files
- risk: low. Adding a parameter with the same default is a pure move, and nothing a parser accepts changes.
- verdict: maybe. The tests can already pin the date with global fake timers, so the gain is mostly readability. Do step 1 after DATE-05. The rest is worth it only when each handler is next touched.

### SEXT-14 Every source must remember to call `persistPendingOccurrences` after `upsertEvents`
- kind: implicit-contract
- where: apps/scraper/src/lib/occurrences/persist-occurrences.ts:1-114, call sites at apps/scraper/src/sources/esplanade.ts:424, eventbrite.ts:777, gardens-by-the-bay.ts:372, heritage.ts:320, luma.ts:507, mandai.ts:418, meetup.ts:390, national-gallery.ts:383, sistic.ts:1332, sports-hub.ts:1065 (each passed to `upsertEvents` as `afterWrite`), the hook at apps/scraper/src/lib/store/upsert.ts:84-92 and 451-453, and the backstop that runs inside upsert at apps/scraper/src/lib/store/upsert.ts:302-335
- now: `upsertEvents` already runs `applyOccurrenceAutoFix`, which writes `_pendingOccurrences` for any recurring event in any source, but the write of those rows and the demotion of an empty recurring event happen only if the source passes `afterWrite: (written) => persistPendingOccurrences(source, written)`. `upsertEvents` calls `afterWrite` with the events whose rows were written, also when one key-set group fails. Ten sources pass it, six do not (nlb, nparks, onepa, reddit, sentosa, stb). None of the six sets `is_recurring` today, so nothing is lost now. A seventh source that sets `is_recurring` and forgets the hook gets rows that vanish and events that are on neither query path of `getEvents`, with no warning.
- target shape: SSRC-01 is the reference. Once sources move to `defineSource`, it passes `afterWrite: (written) => persistPendingOccurrences(source, written)` for every source, the ten `afterWrite` arguments leave the source files, and a source can no longer forget it. This finding adds only: whether to move that one call from `defineSource` into `upsertEvents` (calling `persistPendingOccurrences` where `upsertEvents` calls `afterWrite` today) and delete the `afterWrite` option. If SRUN-04 in #156 prefers to keep `upsertEvents` narrow, the call stays in `defineSource`.
- steps: (1) Add a failing test: an `upsertEvents` call with one recurring event and no `afterWrite` persists its occurrence rows. (2) Call `persistPendingOccurrences` where `upsertEvents` calls `afterWrite`. (3) Delete the one `afterWrite` in `defineSource`. `afterWrite` has no other caller, so the option goes with it.
- pinned by: tests/lib/persist-occurrences.test.ts, persist-occurrences-orphan-guard.test.ts, tests/lib/upsert.test.ts, tests/lib/source-run.test.ts (added by SSRC-01)
- depends on: SSRC-01 (`defineSource`), SRUN-04 in #156 (the `upsert.ts` split)
- size: about 10 lines removed / 3 files
- risk: low. `afterWrite` already receives the events `upsertEvents` wrote, so moving the call inside changes no event that gets persisted. No parser changes.
- verdict: maybe. After SSRC-01, `persistPendingOccurrences` is wired once in `defineSource` and no source can forget it. One question is left: whether to move that call into `upsertEvents`, decided together with SRUN-04 in #156.

## Leave as is

- `fetchDeepSeekJsonWithUsage` (deepseek.ts:261-405, 145 lines, 23 branches): one job, a retry loop whose branches each carry a measured reason. SEXT-01 calls it, it does not change.
- `extractOnSale` (onsale-extract.ts:237-395, 159 lines): linear cache, regex, minimise, ask, cache. Only its parse moves (SEXT-04) and its body (SEXT-01). Its header says "Never throws" while `putCachedOnSale` throws on a DB error (deepseek-onsale-cache.ts:165). The one caller catches (sources/sports-hub.ts:1005-1024), so fix the comment, not the code.
- `processBatch` (category-fix.ts:622-723, 102 lines): a linear per-result loop. It moves in SEXT-07, the fix for #282 adds its error log, and it is not split further.
- `processPriceAutoFix` (price-auto-fix.ts:50-138): short once SEXT-05 owns the gate.
- `extractKallangDatesPanel` and `parseDateLine` (handlers/sportshub-dates-panel.ts:118-413): long but linear, every miss already raises a structure warning.
- `extractMandaiPrice` (handlers/mandai-price.ts:73-168, 26 branches): a first-match cascade, one job, each branch a production case.
- `generateOccurrences` (occurrence-generator.ts:84-159, 28 branches): three expansion modes behind one hoisted cap. The cap is an invariant the module doc protects.
- `parseDateRangeDetailed` (handlers/gbtb.ts:50-146): already returns a `kind` union, which gbtb `handle` reads directly. Its tuple wrapper `parseDateRange` is used only by tests (SEXT-06).
- `parseDateField` (handlers/sistic.ts:22-107, 33 branches, depth 7): deep, but every branch is an audit fix with its own test. A split into `parseEventDateRange` and `reconcileWithStructured` is possible as a pure move. I judged it not worth the risk on SISTIC dates until DATE-09 decides what this file keeps.
- `parseRecurringSchedule`, `parseMultiSessionNotes`, `parseEventDateExplicit` (schedule-parser.ts:68-471): DATE-09 may delete most of this file, so restructuring it first is wasted.
- `parseHeritageFestDate` (handlers/heritage-fest-date.ts:107-243): the source is disabled.
- `learnRuleFromInlineCall` (inline-rule-learning.ts:45-127): frozen (DATE-04), P8 decides.
- `rule-safety.ts`, `rule-validator.ts`: each function has one job and the validator's policy is documented line by line.
- `category-fix-buffer.ts`, `autofix-buffer.ts`: small module-level buffers with one job each. The pass-one note on why they stay apart holds.
- `deepseek-stats.ts` (483 lines, longest function 42): PCD-15 covers the double ledger.
- `parse-step-mode.ts`: in this slice by name only. Placement follows the target layout in #144.

## Could not check

- `handlers/esplanade-event.ts:80-329` (`__NEXT_DATA__` reader), `handlers/mandai.ts` `dateLabels` input, `kallang-detail.ts:60-294`: read by export and header only. They read source JSON and HTML and may hold more unparsed boundaries for SEXT-04.
- `deepseek-stats.ts`, `deepseek-cache.ts`, `deepseek-category-cache.ts`, `date-thinking-policy.ts` bodies past their exported signatures.
- No test suite was run. The two `tsx` runs above were pure function calls with no network.
