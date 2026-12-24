# Scraper price, category, on-sale, and DeepSeek

This module gives each scraped event its price, its category list, and its ticket release times. It also owns every HTTP call the scraper makes to DeepSeek, the three answer caches in front of those calls, and the per-run call ledger that the digest email prints. Hand-written parsers run first. DeepSeek is the fallback for text the parsers cannot read, and a cache row or a learned rule makes sure the same text is not paid for twice. All code lives in the `deepseek/`, `category/`, `price/`, `onsale/`, `digest/` and `handlers/` directories of `apps/scraper/src/lib/`.

Total size: 44 tracked files, 7,858 lines. Regenerate with `cd apps/scraper/src/lib && git ls-files <the files in the map below> | xargs cat | wc -l`.

## Entry points

Nothing here runs on its own. Callers start it.

| Trigger | Path | What it reaches |
| --- | --- | --- |
| Daily scrape, `lib/run/run-daily.ts` then `lib/run/orchestrator.ts` | `upsertEvents` in `lib/store/upsert.ts` | `categorizeEvent`, `loadCategoryKeywords`, `routeSuspiciousCategories` |
| End of scrape session | `lib/run/run-sources.ts` imports `flushAll` as `flushCategoryBuffer` | drains `category-fix-buffer.ts` into `processBatch` |
| Digest build | `lib/run/run-sources.ts`, then `lib/run/orchestrator.ts` | `getStats`, then `fetchUpcomingReleases` |
| Per-source scrapers in `src/sources/` | e.g. `sources/esplanade.ts`, `sources/sistic.ts`, `sources/meetup.ts` | the `handlers/*-price.ts` extractors |
| `sources/stb.ts`, `sources/mandai.ts` | price prose path | `extractPriceProse`, `hydratePriceAskState`, then `applyPriceAutoFix` in `lib/price/price-backstop.ts` |
| `sources/sports-hub.ts` | release ladders | `extractOnSale`, `onSaleTiersColumnEnabled` |
| `sources/sistic.ts`, `sources/eventbrite.ts` | release time columns | `loadKnownOnSaleIds`, `onSaleColumnEnabled`, `callDeepSeekWithFailure` |
| Audit pipeline, `src/audit.ts` | after the audit scrape | `runCategoryFix`, `runPriceFix` (`lib/audit/audit-sweeps.ts`), `dumpStats` |
| `cd apps/scraper && pnpm backfill:category` | `scripts/backfill-category.ts` | `computeCategoryDelta`, `filterDeltasByCategory` |
| `cd apps/scraper && pnpm seed:tech-keywords` | `scripts/seed-tech-keywords.ts` | `buildTechSeedRules`, `buildRepairRules` |

The date path (`lib/autofix/auto-fix.ts`, `lib/autofix/date-backstop.ts`, `lib/occurrences/occurrence-backstop.ts`, `lib/rules/date-rule-learning.ts`, `lib/inline-rule-learning.ts`) belongs to the date slice. It calls `askDate` and `callDeepSeek` here.

## How it works

### DeepSeek transport

`fetchDeepSeekJsonWithUsage` in `deepseek.ts` is the only place that issues the HTTP request. It serializes every call through `acquireThrottleSlot`, applies the per-attempt deadline (`getExtractTimeoutMs`, `getLearnTimeoutMs`), retries transient statuses, sums `usage` across attempts with `readUsage`, and labels a failed call with a `DeepSeekFailureKind`.

`askDeepSeek` in `deepseek-call.ts` is the only live caller. It runs a `DeepSeekCallSpec`: the `SKIP_DEEPSEEK` and key gates, the counter, the request body, at most one second question after a cut-off answer, the parse, and one ledger row. Each kind of call is one spec object. `maxTokens` and `thinking` are required, so a spec without them does not compile (`tests/lib/deepseek-call-spec.test.ts`). `tests/lib/deepseek-calls-golden.test.ts` holds what each kind sends and logs.

| Spec | Asked through | File | `maxTokens` | `thinking` |
| --- | --- | --- | --- | --- |
| `DATE_SPEC` | `callDeepSeekWithFailure` | `deepseek.ts` | `DATE_MAX_TOKENS`, one second question at `DATE_MAX_TOKENS_ESCALATED` | by text shape, `dateTextNeedsThinking` in `date-thinking-policy.ts` |
| `OCCURRENCE_SPEC` | same function, `kind: "occurrence"` | `deepseek.ts` | as `DATE_SPEC` | on |
| `LEARN_SPEC` | same function, `learnRule: true` | `deepseek.ts` | `LEARN_MAX_TOKENS` | on |
| `PRICE_SPEC` | `callDeepSeekPrice` | `deepseek.ts` | `PRICE_MAX_TOKENS` (4,000), no second question | on |
| `CATEGORY_SPEC` | `callDeepSeekCategory` | `category-batch.ts` | `categoryMaxTokens`, a cut-off anchor batch is asked once more without anchors | off |
| `ONSALE_SPEC` | `extractOnSale` | `onsale-extract.ts` | `ONSALE_MAX_TOKENS` | on |

`askDeepSeek` records two things per call in `deepseek-stats.ts`. A counter (`recordDateCall`, `recordPriceCall`, `recordCategoryCall`, `recordOnSaleCall`) feeds `total_api_calls`. A `recordCallDetail` row feeds the digest's per-call list and the token buckets. `addUsage` in `reasoning-usage.ts` is the one place that adds token usage up. `sanitizeUntrusted` and `UNTRUSTED_NOTE` wrap scraped text in every prompt.

### Answer caches

| Cache | File | Key | TTL | Read by |
| --- | --- | --- | --- | --- |
| `deepseek_date_cache` | `deepseek-cache.ts` | `(source, hashRawText(source, raw_text))` | `CACHE_TTL_DAYS` = 60 | date slice and `sources/eventbrite.ts`, `sources/sistic.ts` |
| `deepseek_category_cache` | `deepseek-category-cache.ts` | `(source, source_id)`, fallback `(source, title_key)` | `CATEGORY_CACHE_TTL_DAYS` = 365 | `category/route-suspicious.ts` |
| `deepseek_onsale_cache` | `deepseek-onsale-cache.ts` | `(source, hashRawText(source, signature))` | `ONSALE_CACHE_TTL_DAYS` = 365 | `onsale-extract.ts` |

`date-answer.ts` takes the date and the occurrence backstop through the date cache: read, ask, store, with one `DatePolicy` each. sistic and eventbrite carry their own copy of those steps (PIPE-09). `deepseek-answer-policy.ts` decides what the date cache may store (`answerToCache`) and what a stored row means (`classifyCachedDate`). The category cache's title fallback key comes from `categoryTitleKey` in `category-title-key.ts`.

### Category

1. `upsertEvents` loads every active `category_keywords` row once per batch with `loadCategoryKeywords` (paged, cached for the run through `ruleTableReads` in `rules/learned-rules.ts`). A failed read, or a failed later page, rejects and is recorded for the digest as a `category` rule-read failure. That batch is then categorised with the built-in tables alone, and the next batch reads again, up to `MAX_RULE_READS` failed reads per run.
2. `categorizeEvent` in `categorize.ts` tries the learned rules first (Step 0). If any fires, the hardcoded tables are skipped. Otherwise it applies `CATEGORY_KEYWORDS`, `TITLE_ONLY_KEYWORDS`, `EXTRA_PATTERNS` and the source rules (`ARTS_SOURCES`, `MUSIC_SOURCES`, `ARENA_VENUES`). It adds `free` and falls back to `others`.
3. `isSuspiciousCategory` in `categorize.ts` flags `["others"]`, and `["arts"]` on sistic and sportshub.
4. `routeSuspiciousCategories` in `route-suspicious.ts` checks each written row that is suspicious against `getCachedDeepSeekCategory`, unless an admin confirmed it. A hit is written to `events`. On a miss the row goes to `enqueueSuspicious`, which flushes a batch of 20 to `processBatch` in the background.
5. `processBatch` calls `callDeepSeekCategory`, writes changed categories to `events`, caches every answer with `putCachedDeepSeekCategory`, and learns `category_keywords` rows with `buildKeywordRules`. It then calls `clearCategoryKeywordCache`.
6. `touchCategoryKeywords` stamps `last_used_at` on the learned rules that fired.

### Price

Most sources use a hand-written extractor in `handlers/`. `_price-base.ts` holds the shared vocabulary (`FEE_CONTEXT_RE`, `PRICE_NOISE_RE`, `FREE_ADMISSION_RE`, `hasFeeContextBefore`) and a JSON-LD reader (`extractJsonLdOffers`) that the audit's price verifier (`lib/audit/price-verify.ts`) also imports. An extractor returns its `PriceRange`, or its `PriceOrFree` when the page also says that an event is free. Five keep a shape of their own: mandai and visitsg (row fields), onepa (no currency), the detail panel of nparks (`is_free`) and sistic (the lowest public price alone).

The visitsg and mandai prose path:

1. `enrichPriceFromProse` in `price-enrichment.ts` takes the events that still have no price. `extractPriceProse` in `price-prose.ts` cuts a 200-character snippet around the first price token.
2. `hydratePriceAskState` in `price-ask-state.ts` copies `price_asked_at` and `raw_price_text` from the database onto the fresh events.
3. `tryPricePatterns` in `price-runner.ts` runs learned `price_patterns` rows in the `rule-safety.ts` sandbox. They run through `runSandboxedRules` in `rules/learned-rules.ts`, which records a rule that throws, and it reaches the digest's Needs action. The rows come from `loadPricePatterns`, which reads through the same `ruleTableReads` as the date rules: cached per source for the run, and a failed read is recorded as a `price` rule-read failure, answers null for that event, and is read again on the next call, up to `MAX_RULE_READS` per source.
4. On a miss, `applyPriceAutoFix` in `price-backstop.ts` skips a snippet asked within `PRICE_ASK_TTL_DAYS`. Otherwise it calls `processPriceAutoFix` in `price-auto-fix.ts`, which calls `callDeepSeekPrice`, applies a price at confidence 70, and saves a learned rule with `savePricePattern`. An answer that overran `PRICE_MAX_TOKENS` comes back `truncated` and still stamps `price_asked_at`, so the same snippet is not re-asked every run. `savePricePattern` reads the source's stored patterns first: a stored row with the same regex gets the new body and keeps its `is_active`, a taken `pattern_name` gets a hash suffix, and a unique violation after the read re-reads once.
5. `runPriceFix` (`audit/audit-sweeps.ts`) is the audit-time sweep over the same events. It reads every page of its candidates before it writes, stops and returns the read error when a page fails, and counts a failed price write as failed, not fixed; the audit prints either failure in its closing summary (#284).

SISTIC is different. `sources/sistic.ts` takes the listing API's `min_price` and lets `sisticDetailPriceFloor` in `handlers/sistic-price.ts` raise the floor in four passes (`publicPriceFloor`, `regularFloorOverPromotion`, `floorWhenListingOmitsMin`, `regularFloorOverDealTier`).

### Ticket release times

1. `sources/sports-hub.ts` builds a release-text signature and calls `extractOnSale`.
2. `extractOnSale` returns a cache hit if one exists. Otherwise `parseOnSaleTiers` in `onsale-parse.ts` reads `Start:` and `End:` markers with no model call.
3. If the regex finds nothing, `minimalOnSaleText` keeps only date-bearing fragments, and DeepSeek reads those. Every answer, including "nothing upcoming", is cached. A cache that fails is in the digest and costs no release time that the regex reads (#708). While it cannot be read, DeepSeek is not asked.
4. `upcoming-releases-query.ts` reads the next 7 days of `on_sale_at` for the digest. `upcoming-releases.ts` renders it as HTML and text.
5. SISTIC and Eventbrite write `on_sale_at` from their own APIs. `loadKnownOnSaleIds` in `on-sale-state.ts` lists SISTIC rows that already hold one.

## File map

Paths are relative to `apps/scraper/src/lib/`. Line counts from `wc -l`.

### DeepSeek transport, policy, and accounting

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `deepseek/deepseek-call.ts` | What a kind of call is, and the one function that makes a call | `DeepSeekCallSpec`, `askDeepSeek` | 140 |
| `deepseek/deepseek.ts` | HTTP transport with throttle, retry, deadline and usage. The date, occurrence, learn and price specs with their prompts and ceilings | `fetchDeepSeekJsonWithUsage`, `callDeepSeekWithFailure`, `callDeepSeek`, `callDeepSeekPrice`, `sanitizeUntrusted`, `UNTRUSTED_NOTE`, `DeepSeekCallContext`, `DeepSeekPriceResponse` | 975 |
| `deepseek/date-answer.ts` | One date answer, from the cache or from a call, and stored. What differs between the date and the occurrence backstop is a `DatePolicy` | `askDate`, `DateAnswer`, `DATE_POLICY`, `OCCURRENCE_POLICY`, `DateSpan` | 195 |
| `deepseek/deepseek-answer-policy.ts` | Pure write gate and read meaning for the date cache | `answerToCache`, `classifyCachedDate`, `TRUNCATED_CONFIDENCE` | 114 |
| `deepseek/deepseek-stats.ts` | Process-wide call counters, call log and token buckets | `recordCallDetail`, `record*Call`, `record*CacheHit`, `recordLearnOutcome`, `getStats`, `resetStats`, `dumpStats`, `CATEGORY_BATCH_SOURCE` | 428 |
| `deepseek/reasoning-usage.ts` | Add up the token usage of two generations | `addUsage`, `sumReasoning` | 52 |

### Answer caches

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `deepseek/deepseek-cache.ts` | `deepseek_date_cache` get and put, the shared key hash | `getCachedDeepSeekDate`, `putCachedDeepSeekDate`, `hashRawText`, `CACHE_TTL_DAYS` | 176 |
| `deepseek/deepseek-category-cache.ts` | `deepseek_category_cache` get, put, title fallback, evict | `getCachedDeepSeekCategory`, `putCachedDeepSeekCategory`, `invalidateCachedDeepSeekCategory` | 281 |
| `deepseek/answer-cache-failure.ts` | The digest line for stored date, category or price answers that could not be read or written | `recordAnswerCacheFailure` | 25 |
| `deepseek/deepseek-onsale-cache.ts` | `deepseek_onsale_cache` get and put, refuses an empty signature | `getCachedOnSale`, `putCachedOnSale`, `OnSaleTier` (re-export) | 169 |

### Category

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `category/categorize.ts` | Pure classifier: learned rules, then keyword tables and source rules. Which of its answers are suspicious | `categorizeEvent`, `isSuspiciousCategory`, `takesCachedAnswer`, `withOwnFree`, `mergeCachedCategory`, `CategoryKeywordRule` | 688 |
| `category/category-anchor.ts` | Pure: the anchor of a learned keyword rule, cut from a title or proposed by the model, and the rows it makes | `extractCategoryKeyword`, `isUsableCategoryKeyword`, `needsAnchorSuggestion`, `chooseAnchor`, `buildKeywordRules`, `refusedOrganiser` | 216 |
| `category/category-batch.ts` | One category call for a batch: prompt, call, apply, cache and learn | `processBatch`, `chunkCategoryBatches`, `buildCategoryPrompt` | 501 |
| `category/category-answer.ts` | Pure: the answer to that call, read into one correction per event | `parseCategoryAnswer`, `CategoryFixResult` | 45 |
| `category/route-suspicious.ts` | A written row with a suspicious category: apply the cached answer, or queue the question | `routeSuspiciousCategories`, `WrittenRow` | 113 |
| `category/category-fix-buffer.ts` | In-process queue that batches suspicious events by 20 | `enqueueSuspicious`, `flushAll` | 96 |
| `category/category-keyword-cache.ts` | Paged load of `category_keywords` through `ruleTableReads`, `last_used_at` stamp | `loadCategoryKeywords`, `clearCategoryKeywordCache`, `touchCategoryKeywords` | 85 |
| `category/category-title-key.ts` | Title normaliser for the category cache fallback key | `categoryTitleKey` | 91 |
| `category/backfill-category.ts` | Add-only category recompute for the backfill script | `computeCategoryDelta`, `filterDeltasByCategory` | 97 |
| `seed-tech-keywords.ts` | Rows for the one-off `tech` seed and its repair rules | `buildTechSeedRules`, `buildRepairRules` | 136 |

### Price

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `price/price-runner.ts` | Load (through `ruleTableReads`) and run learned `price_patterns` (throws recorded as rule failures), save a new one or update the one with the same regex | `tryPricePatterns`, `savePricePattern`, `loadPricePatterns`, `clearPricePatternCache` | 181 |
| `price/price-backstop.ts` | Mutate an event from the price answer, unless its snippet was asked about recently | `applyPriceAutoFix` | 135 |
| `price/price-auto-fix.ts` | DeepSeek price answer to applied price and saved rule, `truncated` flag | `processPriceAutoFix`, `PRICE_ASK_TTL_DAYS` | 128 |
| `price/price-ask-state.ts` | Read `price_asked_at` back onto fresh events. Whether the column is on | `hydratePriceAskState`, `priceAskedColumnEnabled` | 81 |
| `price/price-prose.ts` | Cut a price snippet out of a description | `extractPriceProse` | 26 |
| `price/price-enrichment.ts` | The price path for a source whose pages name a price only in prose: snippet, stored ask-state, learned pattern, DeepSeek | `enrichPriceFromProse` | 49 |
| `handlers/_price-base.ts` | Shared fee, noise and free vocabulary, page text, numbers and price ceiling, JSON-LD offer reader | `FEE_CONTEXT_RE`, `PRICE_NOISE_RE`, `FREE_ADMISSION_RE`, `FREE_WORD_RE`, `readDonation`, `hasFeeContextBefore`, `stripPriceHtml`, `toNumber`, `asNumber`, `MAX_REASONABLE_PRICE`, `PriceRange`, `PriceOrFree`, `extractJsonLdOffers` | 277 |
| `handlers/esplanade-price.ts` | JSON-LD, price table, "Tickets from", free prose | `extractEsplanadePrice` | 177 |
| `handlers/gbtb-price.ts` | Labelled fee windows | `extractGbtbPrice` | 56 |
| `handlers/mandai-price.ts` | Labelled price, tier rows, range, "from", bare amount | `extractMandaiPrice` | 173 |
| `handlers/meetup-price.ts` | Labelled cost prose, bare amounts with exclusions, free words | `extractMeetupPriceFromText` | 231 |
| `handlers/nparks-price.ts` | Card cost pill and detail ticket panel | `extractNparksCostPrice`, `extractNparksDetailPrice` | 118 |
| `handlers/onepa-price.ts` | Inline `minPrice`/`maxPrice` JSON. No production caller (PCD-07) | `extractOnepaInlinePrices` | 38 |
| `handlers/sistic-price.ts` | Four passes that raise the SISTIC listing floor, and their order | `sisticDetailPriceFloor`, `publicPriceFloor`, `regularFloorOverPromotion`, `floorWhenListingOmitsMin`, `regularFloorOverDealTier` | 252 |
| `handlers/sportshub-price.ts` | thekallang labelled price prose with fee filter | `extractKallangPrice` | 138 |
| `handlers/sportshub-price-table.ts` | thekallang category price table | `extractKallangPriceTable` | 82 |

### Ticket release times

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `onsale/onsale-parse.ts` | Regex release-ladder parser and text minimiser | `parseOnSaleTiers`, `minimalOnSaleText`, `onSaleInstantFromParts` | 355 |
| `onsale/onsale-extract.ts` | Cache, then regex, then DeepSeek fallback for a ladder | `extractOnSale` | 351 |
| `onsale/onsale-answer.ts` | Pure: DeepSeek's answer, read into tiers | `parseOnSaleAnswer`, `OnSaleAnswer` | 68 |
| `onsale/on-sale-state.ts` | SISTIC ids that already hold `on_sale_at` | `loadKnownOnSaleIds` | 102 |
| `onsale/on-sale-column.ts` | `ON_SALE_COLUMN` migration flag | `onSaleColumnEnabled` | 18 |
| `onsale/on-sale-tiers-column.ts` | `ON_SALE_TIERS_COLUMN` migration flag | `onSaleTiersColumnEnabled` | 22 |
| `digest/upcoming-releases.ts` | Digest section renderer, no database import | `renderUpcomingReleases`, `renderUpcomingReleasesText`, `UPCOMING_RELEASE_DAYS` | 131 |
| `digest/upcoming-releases-query.ts` | Digest section query | `fetchUpcomingReleases` | 46 |

## Data shapes

Types:

- `DeepSeekResponse` (`packages/types`) is the date answer. `DeepSeekPriceResponse` (`deepseek.ts`) is the price answer. Both carry `extracted`, `is_reusable`, `confidence`, `rule`.
- `DeepSeekTokenUsage`, `DeepSeekCallRecord`, `DeepSeekStats`, `DeepSeekCallKind`, `DeepSeekCallOutcome` in `deepseek-stats.ts`. `DeepSeekFailureKind` in `deepseek.ts`.
- `OnSaleTier` (`packages/types`): `label`, `startsAt`, `endsAt`, `showDate`.
- `SuspiciousCategoryEvent` in `category-batch.ts` is one queued event.
- `CategoryKeywordRule` in `categorize.ts` is a `category_keywords` row. `BuiltKeywordRule` in `category-anchor.ts` extends it. The frozen `seed-tech-keywords.ts` keeps its own copy.
- `PricePattern` and `PriceResult` in `price-runner.ts`.

Tables read and written:

| Table | Written by | Read by |
| --- | --- | --- |
| `events.category` | `upsertEvents`, `processBatch` | `runCategoryFix` |
| `events.price_min`, `price_max`, `currency`, `is_free` | sources, `runPriceFix` | `runPriceFix` |
| `events.raw_price_text`, `price_asked_at` | `applyPriceAutoFix` | `hydratePriceAskState`, `runPriceFix` |
| `events.on_sale_at`, `on_sale_tiers`, `is_sold_out_known` | sistic, eventbrite, sports-hub sources | `loadKnownOnSaleIds`, `fetchUpcomingReleases`, web |
| `category_keywords` | `processBatch`, seed script, admin UI | `loadCategoryKeywords` |
| `price_patterns` | `savePricePattern` (insert, or update of the row with the same regex), admin UI | `loadPricePatterns`, `savePricePattern` |
| `deepseek_date_cache`, `deepseek_category_cache`, `deepseek_onsale_cache` | the `put*` functions | the `get*` functions |

## Invariants and traps

- Every DeepSeek request sets `max_tokens` (a `DeepSeekCallSpec` without `maxTokens` does not compile), and `usage.reasoning` is read before a ceiling is moved. See `CLAUDE.md` and [`docs/data-pipeline.md` §3](../data-pipeline.md#3-database--tables-caches-invariants).
- Raising `PRICE_MAX_TOKENS` requires clearing the `price_asked_at` stamps of truncated answers, or the raise waits out `PRICE_ASK_TTL_DAYS` (30). See [`docs/data-pipeline.md` §3](../data-pipeline.md#3-database--tables-caches-invariants).
- Moving `DATE_MAX_TOKENS` requires deleting the stale truncation rows. The SQL is in the `TRUNCATED_CONFIDENCE` comment and in [`docs/data-pipeline.md` §3](../data-pipeline.md#3-database--tables-caches-invariants).
- Each cache upsert writes `created_at` explicitly, and confirming answers are cached. All three caches do both today. The category confirmation write is `cacheAnswer` in `processBatch`. The date write gate is `answerToCache`.
- An empty on-sale signature is never a cache key. `getCachedOnSale` and `putCachedOnSale` both refuse it.
- A Step 0 hit in `categorizeEvent` replaces the hardcoded answer. A junk learned anchor is therefore harmful, which is why `isUsableCategoryKeyword` and `chooseAnchor` guard the write side, and `buildKeywordRules` saves no rule for an anchor that is only the organiser of a onePA event (#796). See [`docs/scraper-workflow.md` §2.5](../scraper-workflow.md#25-category-tagging).
- A new category needs a migration first. The full checklist is in [`docs/data-pipeline.md` §3](../data-pipeline.md#3-database--tables-caches-invariants).
- New fee, free or donation phrases go in `_price-base.ts` so the audit's price verifier (`lib/audit/price-verify.ts`) stays aligned. See [`docs/scraper-workflow.md` §2.4](../scraper-workflow.md#24-price-resolution).
- `hydratePriceAskState` must run before `applyPriceAutoFix`, and `runPriceFix` must filter `price_asked_at` in the query. Pinned by `tests/lib/price-enrich-hydrates.test.ts` and `tests/lib/audit-sweeps-price.test.ts`.
- `upcoming-releases.ts` and `reasoning-usage.ts` must not import `supabase.ts` or `deepseek-stats.ts`. The reasons are in each file header.
- Any change to a regex, keyword table, allow-list or handler here is MODIFY/REMOVE and needs the four-step audit in `CLAUDE.md`.
- DeepSeek call accounting and the call-site map are in [`docs/scraper-workflow.md` §2.7](../scraper-workflow.md#27-llm-backstop--deepseek-subsystem).

## Overlap and duplication

- The three caches repeat one get/put skeleton, with a dead TTL re-check and stale comments. (PCD-05)
- Four copies of the count-driven Supabase pager, two of them in this slice. (PCD-06)
- Dead code: `onepa-price.ts`, `fetchDeepSeekJson`, `invalidateCachedDeepSeekCategory`. (PCD-07)
- Five readers of four migration escape-hatch flags, all for migrations from 2026-08 and 2026-09. (PCD-08)
- Three JSON-LD offer readers with different semantics. (PCD-10)
- Price and date learned-rule runners are parallel. Their table reads already share `ruleTableReads`. (PCD-14)
- Two ledgers count the same calls in `deepseek-stats.ts`. (PCD-15)
- Fee and free vocabularies outside `_price-base.ts`. (PCD-16)
