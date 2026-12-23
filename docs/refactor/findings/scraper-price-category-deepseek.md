# Findings: scraper price, category, on-sale, and DeepSeek

Slice: `apps/scraper/src/lib/` deepseek*, reasoning-usage, categor*, backfill-category, seed-tech-keywords, price-*, on-sale-*, onsale-*, upcoming-releases*, and `handlers/*price*.ts` (35 files, 7,052 lines). jscpd found 4 clones touching this slice (listed under PCD-09 and PCD-10). Everything else below was found by reading.

### PCD-01 Price DeepSeek call sends no `max_tokens` and makes no thinking choice
- kind: other
- where: apps/scraper/src/lib/deepseek/deepseek.ts:885-901 (`PRICE_MAX_TOKENS`), apps/scraper/src/lib/deepseek/deepseek.ts:938-977 (`callDeepSeekPrice`)
- evidence: the body carries `max_tokens: PRICE_MAX_TOKENS` (4000). The comment above it gives the sizing and states that thinking stays on by default. A truncated answer returns `failure: "truncated"`, and the caller still records the card as asked (inline-autofix.ts:202). `tests/lib/deepseek-price-ceiling.test.ts` pins the ceiling.
- verdict: fixed by #72 (PR #113), nothing left.

### PCD-02 Five DeepSeek call types each rebuild the request, the env gates and the call log
- kind: parallel-implementation
- where: apps/scraper/src/lib/deepseek/deepseek.ts:744-841, apps/scraper/src/lib/deepseek/deepseek.ts:938-977, apps/scraper/src/lib/category/category-fix.ts:380-527, apps/scraper/src/lib/onsale/onsale-extract.ts:275-326, apps/scraper/src/lib/price/price-auto-fix.ts:22-24
- evidence: each site repeats the same steps by hand. (1) `SKIP_DEEPSEEK === "1" || === "true"` at deepseek.ts:753, deepseek.ts:943, category-fix.ts:392, onsale-extract.ts:275, price-auto-fix.ts:23 (and audit.ts:246). (2) `DEEPSEEK_API_KEY` read and "not set, skipping" warning at deepseek.ts:757, deepseek.ts:946, category-fix.ts:395, onsale-extract.ts:279. (3) a `record*Call` counter. (4) a body literal `{model: LLM_MODEL, messages: [system, user], temperature: 0.1, response_format: {type: "json_object"}, max_tokens, thinking?}`. (5) a `recordCallDetail` row with the same `usage`/`attempts`/`timed_out` spreading (`logCall` at deepseek.ts:707-729, inline at category-fix.ts:484-503 and onsale-extract.ts:312-386, three times). The divergence produced two defects: PCD-01 (#72) and PCD-03 (#76).
- target shape: one `askDeepSeek({kind, source, tag, system, user, maxTokens, thinking, timeout})` in deepseek.ts that owns gates, counter, body and transport and returns the `fetchDeepSeekJsonWithUsage` result. Callers keep their prompt, their parse and their outcome label. The re-ask-on-truncation pattern (deepseek.ts:809-822 and category-fix.ts:454-474) becomes one optional `onTruncated` retry.
- size: ~80 lines removed / 4 files
- risk: medium. Behaviour should be byte-identical per call type, and many tests assert on the request body: `deepseek-date-thinking-routing.test.ts`, `deepseek-truncation-escalation.test.ts`, `deepseek-date-ceiling-calibration.test.ts`, `category-fix-thinking-disabled.test.ts`, `category-fix-output-ceiling.test.ts`, `onsale-extract.test.ts`, `deepseek-onsale-stats.test.ts`, `category-fix-stats.test.ts`. Those tests are the safety net. They mock `fetchDeepSeekJsonWithUsage`, so the seam stays the same.
- verdict: SEXT-01 (P3, group 3c) includes and replaces this finding with its `DeepSeekCallSpec`. SEXT-01 governs.

### PCD-03 On-sale extraction ignores `SKIP_DEEPSEEK`
- kind: other
- where: apps/scraper/src/lib/onsale/onsale-extract.ts:275-283
- evidence: `extractOnSale` checks `SKIP_DEEPSEEK` (onsale-extract.ts:275-277) before it reads `DEEPSEEK_API_KEY`, like the other four gates. The header at `deepseek-stats.ts:6-8` lists `lib/onsale/onsale-extract.ts` beside the other two. `tests/lib/onsale-extract-skip-deepseek.test.ts` pins it.
- verdict: fixed by #76 (PR #114), nothing left.

### PCD-04 Token usage is summed in four places
- kind: parallel-implementation
- where: apps/scraper/src/lib/deepseek/deepseek.ts:205-217 (`addUsageTotals`), apps/scraper/src/lib/deepseek/deepseek.ts:288-298 (`addUsage` closure), apps/scraper/src/lib/category/category-fix.ts:464-472, apps/scraper/src/lib/deepseek/deepseek-stats.ts:329-346
- evidence: all four write the same fold by hand: `prompt`, `completion` and `total` added field by field, then `reasoning` merged with `sumReasoning`. The first two are in one file. The category anchor re-ask got its `reasoning` from #77's fix. `reasoning-usage.ts:11-19` lists every sum that must use `sumReasoning` and records that the field was lost twice by a partial copy. CLAUDE.md names `usage.reasoning` as "the first thing to read when a bill moves". A fifth sum site has to remember the rule again.
- target shape: export one `addUsage(a, b)` from `reasoning-usage.ts` (it is already the pure, unmocked home for this rule) and call it from all four sites. `deepseek-stats.ts` bucket code can use it too.
- size: ~20 lines removed / 3 files
- risk: low. Pinned by `deepseek-retry-accounting.test.ts`, `deepseek-reasoning-aggregates.test.ts`, `deepseek-reasoning-tokens.test.ts`, `deepseek-truncation-escalation.test.ts`, and the case in `category-fix-output-ceiling.test.ts` that an anchor re-ask keeps `reasoning`.
- verdict: do.

### PCD-05 The three DeepSeek caches repeat one get/put skeleton
- kind: near-clone
- where: apps/scraper/src/lib/deepseek/deepseek-cache.ts:71-123, apps/scraper/src/lib/deepseek/deepseek-cache.ts:141-169, apps/scraper/src/lib/deepseek/deepseek-category-cache.ts:49-96, apps/scraper/src/lib/deepseek/deepseek-category-cache.ts:155-201, apps/scraper/src/lib/deepseek/deepseek-onsale-cache.ts:63-109, apps/scraper/src/lib/deepseek/deepseek-onsale-cache.ts:143-167
- evidence: each `get` does select-with-`hit_count`, the same `Date.now() - created_at > TTL * 86_400_000` check, and the same fire-and-forget `update({last_hit_at, hit_count + 1}).then(noop, noop)` with the same comment. Each `put` writes `created_at` and `last_hit_at` to now and throws on error. Invariant check, all three pass: `created_at` written explicitly (deepseek-cache.ts:162, deepseek-category-cache.ts:165, deepseek-onsale-cache.ts:159). Confirming answers cached (category via `cacheAnswer` at category-fix.ts:657-659, on-sale caches a null answer at onsale-extract.ts:271 and 392, date via `answerToCache` storing dateless answers at deepseek-answer-policy.ts:107-114). Also found: deepseek-category-cache.ts:71-73 re-checks the TTL that line 67 already checked, so it is unreachable. deepseek-onsale-cache.ts:14-15 and 72-75 say `deepseek-cache.ts` omits `hit_count`, which is no longer true (deepseek-cache.ts:84 selects it).
- target shape: a small `cache-row.ts` with `isFresh(createdAt, ttlDays)` and `bumpHit(table, match, hitCount)`. Keep each table's own select, key and row mapping, since the keys and payloads differ. Fix the stale comments. The dead re-check at deepseek-category-cache.ts:71-73 stays in place: it is frozen, and P8 decides.
- size: ~40 lines removed / 4 files
- risk: low. Pinned by `deepseek-cache.test.ts`, `deepseek-cache-clock-reset.test.ts`, `deepseek-cache-ttl-value.test.ts`, `deepseek-category-cache.test.ts`, `category-cache-ttl.test.ts`, `category-cache-title-fallback.test.ts`, `deepseek-onsale-cache.test.ts`. Many of these mock the supabase chain shape, so the helper must issue the same calls.
- verdict: maybe. Saves little, and three explicit copies of a 10-line pattern are readable. Do the comment fixes regardless.

### PCD-06 Count-driven Supabase pager written four times
- kind: near-clone
- where: apps/scraper/src/lib/category/category-keyword-cache.ts:42-64, apps/scraper/src/lib/onsale/on-sale-state.ts:80-113, apps/scraper/src/lib/store/ended-rows.ts:82-112 (pipeline slice), apps/scraper/src/lib/store/abandoned-rows.ts:158-185 (pipeline slice)
- evidence: each declares `PAGE_SIZE = 1000`, `MAX_PAGES = 50`, advances by rows received, and breaks on `count != null && received >= count` or a short page. `rg -n "count != null && \w+(\.length)? >= count" apps/scraper/src` returns all four. Each comment re-tells the same 445-of-1,445 lesson. The `category-keyword-cache.ts` copy is the query callback of `ruleTableReads` (#253): a failed page returns `{ data: null, error }` and fails the whole read.
- target shape: PIPE-05 governs: the scraper sites call `fetchAllPages` from `packages/supabase-client`. This finding adds only the two sites PIPE-05 does not list, `category-keyword-cache.ts` and `on-sale-state.ts`. The four callers map rows themselves. Once `category-keyword-cache.ts` moves over, a failed page is thrown by `fetchPage` with the same message, and `ruleTableReads` records a thrown error the same way as a returned one, so the digest line does not change.
- size: ~60 lines removed / 5 files
- risk: low. Pinned by `category-keyword-cache-pagination.test.ts`, `category-keyword-cache-read-failure.test.ts`, `sistic-on-sale-incremental.test.ts`, and the ended/abandoned-row suites in the pipeline slice.
- verdict: do (P3, group 3a), in the same change as PIPE-05.

### PCD-07 Dead code with no production caller
- kind: dead-code
- where: apps/scraper/src/lib/handlers/onepa-price.ts:1-38, apps/scraper/src/lib/deepseek/deepseek.ts:191-197, apps/scraper/src/lib/deepseek/deepseek-category-cache.ts:208-218, apps/scraper/src/lib/digest/upcoming-releases.ts:110
- evidence: `rg extractOnepaInlinePrices apps` finds only the file and `tests/lib/handlers/onepa-price.test.ts`. `git show 8b4de9d9` (2026-05-20, "rewrite for new SaaS commerce API") removed the only import from `sources/onepa.ts`. `fetchDeepSeekJson` is in knip's unused list. `rg -n "fetchDeepSeekJson\b" apps/scraper/tests` finds it only in test mocks (`category-fix-thinking-disabled.test.ts:62`, `category-fix-stats.test.ts:39`, `category-fix-cache.test.ts:42`, `category-fix-output-ceiling.test.ts:66`, `category-fix-cache-confirmed.test.ts:49`, `category-fix-buffer.test.ts:193`, `:242`, `:301`). Its comment at deepseek.ts:248-250 says `category-fix.ts` depends on it, but `category-fix.ts:406` calls the `WithUsage` form. `invalidateCachedDeepSeekCategory` has no caller in `apps/scraper/src`, `apps/web` or `packages` (tests only), though `docs/data-pipeline.md` §3 names it as the eviction path. `UPCOMING_RELEASES_HEADING` is used only inside its own file (knip).
- target shape: delete `onepa-price.ts` and its test, and drop it from `docs/scraper-workflow.md:475` and `.zh-CN.md:422` in the same commit. Delete `fetchDeepSeekJson` and the mock entries. Drop the `export` on `UPCOMING_RELEASES_HEADING`. Either delete `invalidateCachedDeepSeekCategory` and fix the doc line, or keep it if the owner wants an admin eviction path. Also drop the unused knip types (`PriceAutoFixResult`, `CachedCategoryAnswer`, `CachedOnSale`, `PutCachedOnSaleInput`, `OnSaleParts`, `ExtractOnSaleResult`, `PriceResult`, `MandaiPriceResult`, `JsonLdOffers`, `KallangTablePrice`, `BuiltKeywordRule`, `CachedDateClass`, `DeepSeekFailureKind`) to non-exported, which removes no lines.
- size: ~60 lines removed plus ~40 test lines / 6 files
- risk: low. `onepa-price.ts` is a handler, so REMOVE applies. Step 1 is done (8b4de9d9 removed the caller). Its only pinning test is its own.
- verdict: P8 decides.

### PCD-08 Five readers of four migration escape-hatch flags
- kind: repeated-config
- where: apps/scraper/src/lib/price/price-ask-state.ts:31-34, apps/scraper/src/lib/price/price-auto-fix.ts:172-173, apps/scraper/src/lib/autofix/inline-autofix.ts:145-146 (date slice), apps/scraper/src/lib/onsale/on-sale-column.ts:15-18, apps/scraper/src/lib/onsale/on-sale-tiers-column.ts:19-22, apps/scraper/src/lib/deepseek/deepseek-category-cache.ts:27-30 and 180-198
- evidence: `rg 'flag !== "0" && flag !== "false"' apps/scraper/src` returns four hits, and price-auto-fix.ts:173 writes the fifth with `askedFlag`. Three of the four hatches are env flags (`PRICE_ASKED_COLUMN`, read three times, `ON_SALE_COLUMN` and `ON_SALE_TIERS_COLUMN`). The fourth, for `title_key`, is the error-message retry in deepseek-category-cache.ts and reads no env var. `PRICE_ASKED_COLUMN` alone is parsed three times in three files. The migrations they guard are `20260811000000_add_price_asked_at.sql`, `20260824000000_add_category_cache_title_key.sql`, `20260903000000_add_on_sale_at.sql`, `20260906010000_add_on_sale_tiers.sql`. `docs/data-pipeline.md` §4 says "Remove the flag from the environment once the migration is applied". `rg` finds no workflow or worker that sets any of them.
- target shape: if the owner confirms the four migrations are live in production and in the shadow-audit Supabase, delete all five readers, the category-cache title_key retry, and the §4 doc entries. If not, keep one `columnFlagEnabled(name)` and import it everywhere.
- size: ~45 lines removed (delete) or ~10 (merge) / 7 files
- risk: medium. A missing column makes PostgREST reject the whole upsert and the batch is lost. Needs the owner's confirmation, which is a read of `information_schema.columns`. #284, fixed first. It pages the candidate read of `runPriceFix` (price-auto-fix.ts:175-190), the query that holds the `price_asked_at` filter, and the `askedFlag` reader this finding deletes is that filter. It lands first on its own `fix/284` branch. This finding does not change behavior. Only the `price-auto-fix.ts` site waits. Pinned by `on-sale-column.test.ts`, `price-asked-state.test.ts`, `price-asked-hydrate.test.ts`, `category-cache-title-wiring.test.ts`.
- verdict: maybe (the delete option) in P8, after the D3 schema check.

### PCD-09 Price handlers copy the same HTML and number helpers
- kind: exact-clone
- where: apps/scraper/src/lib/handlers/esplanade-price.ts:35-48, apps/scraper/src/lib/handlers/sportshub-price.ts:81-94, apps/scraper/src/lib/handlers/gbtb-price.ts:30-39, apps/scraper/src/lib/handlers/meetup-price.ts:101-103, apps/scraper/src/lib/handlers/esplanade-price.ts:69-76, apps/scraper/src/lib/handlers/_price-base.ts:86-93, apps/scraper/src/lib/handlers/esplanade-price.ts:31, apps/scraper/src/lib/handlers/onepa-price.ts:21 (frozen, not edited), apps/scraper/src/lib/handlers/gbtb-price.ts:55, apps/scraper/src/lib/handlers/sistic-price.ts:27-42 and 171-189
- evidence: jscpd clones esplanade-price.ts:33-53 = sportshub-price.ts:79-96 (`toNumber` + `stripTags`), _price-base.ts:83-96 = esplanade-price.ts:66-78 (`asNumber`), sistic-price.ts:184-205 = sistic-price.ts:37-47 (tier-line loop). `stripTags` is byte-identical in esplanade, sportshub and gbtb (script, style, tags, `&nbsp;`, `&amp;`, whitespace). `lib/fetch/html-utils.ts:stripHtmlTags` is weaker (no script/style or entity handling), so it is not a drop-in. `toNumber` is identical in three handlers. The 5000 price ceiling appears in esplanade, onepa, gbtb and `sources/stb.ts:440`. In sistic, `tierLinesWithDashes` repeats `tierLines`' html-to-lines and amount-parsing steps, differing only by also decoding `&amp;`.
- target shape: export `stripPriceHtml`, `toNumber`, `asNumber` and `MAX_REASONABLE_PRICE` from `_price-base.ts` and import them. In sistic, extract `htmlLines(html, {decodeAmp})` and `amountsIn(s)` and keep both line regexes. The `MAX_REASONABLE_PRICE` copy in the frozen `onepa-price.ts` (PCD-07) stays as it is until P8.
- size: ~45 lines removed / 5 files
- risk: low. Pure moves with identical bodies. The sistic `decodeAmp` flag keeps the colon parser's current behaviour. Pinned by `esplanade-price.test.ts`, `sportshub-price.test.ts`, `gbtb-price.test.ts`, `meetup-price.test.ts`, `sistic-price.test.ts`.
- verdict: do.

### PCD-10 Three JSON-LD offer readers with different semantics
- kind: parallel-implementation
- where: apps/scraper/src/lib/handlers/_price-base.ts:95-193, apps/scraper/src/lib/handlers/esplanade-price.ts:54-126, apps/scraper/src/sources/stb.ts:418-448 (sources slice), apps/scraper/scripts/audit-prices-html-b.ts:225-240 (frozen, not edited)
- evidence: `_price-base.extractJsonLdOffers` takes min and max over all offers and recurses into `@graph`, `mainEntity`, `subEvent`, `itemListElement`. esplanade's `fromJsonLd` returns the FIRST offer and never recurses. stb's `extractOfferPrice` reads all three price keys with a 5000 cap. jscpd clone _price-base.ts:151-173 = audit-prices-html-b.ts:225-240, and that script has no caller (`rg audit-prices-html-b` finds only its own usage comment). `lib/jsonld/jsonld-extractor.ts` is a fourth JSON-LD walker for dates.
- target shape: the three readers stay apart. esplanade calling `extractJsonLdOffers` would turn "the first offer" into "min and max over all offers"; stb calling it would drop the 5000 cap and take the last currency instead of the first. Both change the stored price. `audit-prices-html-b.ts` stays in place: it is frozen with OPS-01, and P8 decides.
- size: none
- risk: changing esplanade from first-offer to min-max would change existing output and is not done (D10 in #69). The same holds for moving stb onto the shared reader.
- verdict: not done. Each reader's choice of value is part of today's output, so merging them changes output.

### PCD-11 The `category_keywords` row type is declared five times
- kind: repeated-config
- where: apps/scraper/src/lib/category/category-keyword-cache.ts:8-15, apps/scraper/src/lib/category/categorize.ts:378-384, apps/scraper/src/lib/category/backfill-category.ts:26-32, apps/scraper/src/lib/category/category-fix.ts:39-48, apps/scraper/src/lib/seed-tech-keywords.ts:3-12 (frozen, not edited)
- evidence: `CategoryKeyword`, `CategoryKeywordRule` and `KeywordRule` are the same five fields. `BuiltKeywordRule` and `SeedRule` are the same eight fields. `categorize.ts:374-377` says it re-declares to avoid a supabase runtime dependency, but `import type` has no runtime cost.
- target shape: `CategoryKeywordRule` stays in `categorize.ts`. The cache and backfill `import type` it. `seed-tech-keywords.ts` is reached only by the frozen OPS-10 script, so its `SeedRule` stays as it is until P8.
- size: ~20 lines removed / 3 files
- risk: low. Types only.
- verdict: do.

### PCD-12 The scraper repeats the category list that `packages/types` exports
- kind: repeated-config
- where: apps/scraper/src/lib/category/category-fix.ts:214-223, packages/types/src/event.ts:332-342, apps/web/lib/ssg-constants.ts:4-13 (web slice), apps/scraper/src/lib/seed-tech-keywords.ts:19-28 (frozen, not edited), apps/scraper/src/lib/category/categorize.ts:293-296
- evidence: `VALID_CATEGORIES` is a hand-copied list of the `CATEGORIES` ids in `@sg-today/types`, which the scraper already imports. `docs/data-pipeline.md` §3 lists both as separate places to edit when adding a category. Separately, `TITLE_ONLY` in seed-tech-keywords.ts:19-28 is the same eight words as `TITLE_ONLY_KEYWORDS.tech` in categorize.ts:295.
- target shape: `VALID_CATEGORIES` uses the `CATEGORY_IDS` that PWD-06 derives from `CATEGORIES` (minus `all`). PWD-06 is the reference, four-step audit included. This finding adds only: remove that line from the `docs/data-pipeline.md` §3 checklist. The `TITLE_ONLY` copy in the frozen `seed-tech-keywords.ts` stays until P8. Leave the prompt prose as it is. The test against the DB CHECK belongs to PWD-06.
- size: one checklist line removed from `docs/data-pipeline.md` §3. The code change is counted in PWD-06
- risk: medium, see PWD-06. Same values today, but `VALID_CATEGORIES` filters DeepSeek output, so replacing it is a MODIFY of an allow-list. Pinned by `category-fix.test.ts`, `seed-tech-keywords.test.ts`, `categorize-tech.test.ts`.
- verdict: do, in the same change as PWD-06.

### PCD-13 The SGT release-instant builder is written twice
- kind: near-clone
- where: apps/scraper/src/lib/onsale/onsale-extract.ts:66-68 and 102-110, apps/scraper/src/lib/onsale/onsale-parse.ts:35-36 and 95-106
- evidence: `onSaleInstantFromParts` and `sgtInstant` both range-check the parts against `MIN_YEAR = 2020` and `MAX_YEAR = 2100`, build `DateTime.fromObject(..., {zone: SGT})`, and return `toUtcIso` when valid. Both carry the same "components, never a string" comment. `onsale-extract.ts` already imports from `onsale-parse.ts`. Separately, `sgt-time.ts:77` exports a `sgtInstant(iso)` of the same name that turns an ISO string into an SGT `DateTime`, a different signature and meaning, and `inline-autofix.ts:257` has a third private function of that name.
- target shape: move `onSaleInstantFromParts` (it also checks integers) and its parameter type `OnSaleParts` from `onsale-extract.ts` into `onsale-parse.ts`, call it from both (`onsale-extract.ts` already imports `onsale-parse.ts`, and the other direction would be a cycle), and delete `onsale-parse.ts`'s `sgtInstant`, which also removes one clash with the `sgt-time.ts` export.
- size: ~25 lines removed / 2 files
- risk: low. `onSaleInstantFromParts` is strictly tighter (integer checks) and the parser only feeds it parsed integers. Pinned by `onsale-extract.test.ts:116-140` and `onsale-parse.test.ts`.
- verdict: do.

### PCD-14 Price and date learned-rule runners are parallel
- kind: parallel-implementation
- where: apps/scraper/src/lib/price/price-runner.ts:51-74 and 182-201, apps/scraper/src/lib/rules/rule-engine.ts:204-275 (date slice), apps/scraper/src/lib/price/price-auto-fix.ts:50-138, apps/scraper/src/lib/autofix/auto-fix.ts (date slice)
- evidence: `price-runner.ts:4` says it "Mirrors lib/rules/rule-engine.ts". Both load through the same `ruleTableReads` (rule-engine.ts:22-86, price since #243): a per-source cache, a failed read reported and retried a bounded number of times, cleared by the orchestrator every run (#239). Both filter with `isRegexPatternSafe` then `safeRegexTest`, and run `runExtractSandboxed`. Both hand a throwing rule to the same `recordRuleFailure` (rule-engine.ts:208-233), which price joined with #130 (price-runner.ts:68-72). `price-runner.ts` also borrows `hashSuffix` from `rule-engine.ts` to save a rule (#84). Only the run loops are parallel.
- target shape: one `runLearnedRules<T>(rules, text, validate)` that both call. Tables, result shapes and save logic stay separate.
- size: ~25 lines removed / 2 files
- risk: medium. Touches sandboxed rule execution. #276 (fix first). It turns a value a learned rule throws into a string within the sandbox timeout, and changes `recordRuleFailure` (rule-engine.ts:215) and the catch of both run loops (rule-engine.ts:264-272, price-runner.ts:68-72), and is a prerequisite of SEXT-05, landing on the integration branch before it. Pinned by `price-runner.test.ts`, `price-autofix-rule-independence.test.ts`, and the rule-engine suites in the date slice.
- verdict: not done on its own; SEXT-05 in #158 replaces it. #130 (PR #217) wired the price runner's failure record, and #243 put the price loader on `ruleTableReads`. Merging the run loops, which is what is left, belongs to SEXT-05.

### PCD-15 `deepseek-stats.ts` keeps two ledgers of the same calls
- kind: parallel-implementation
- where: apps/scraper/src/lib/deepseek/deepseek-stats.ts:284-302, 367-415, 417-458
- evidence: seven `record*Call` and `record*CacheHit` functions keep per-source maps, and `recordCallDetail` keeps a call log with the same `source` and `kind`. Every call path in PCD-02 (now SEXT-01) writes both. `total_api_calls` comes from the counters, the token tables from the log. The header of `DeepSeekStats.onsale_calls_by_source` (lines 224-227) records one drift between them already.
- target shape: derive the `*_calls_by_source` maps and `total_api_calls` from `calls` in `getStats`. Keep the cache-hit counters, which have no call row.
- size: ~40 lines removed / 1 file plus call sites
- risk: medium. 19 test files `vi.mock` this module, and `scripts/generate-audit-report.ts` reads the JSON shape. The output shape must not change.
- verdict: maybe. Do after SEXT-01, when only one place writes both.

### PCD-16 Fee and free vocabularies outside `_price-base.ts`
- kind: parallel-implementation
- where: apps/scraper/src/lib/handlers/meetup-price.ts:59-60 and 91-92, apps/scraper/src/lib/handlers/mandai-price.ts:24-25, apps/scraper/src/lib/category/categorize.ts:175 and 343-350, apps/scraper/src/lib/price/price-prose.ts:13-14
- evidence: `_price-base.ts:11-15` says any fee or free phrase MUST land there. `meetup-price.ts` does not import `_price-base.ts` at all and keeps its own `NEGATIVE_CONTEXT_RE` and `FREE_KEYWORDS_RE`. Mandai's `FREE_PHRASE` is a subset of `FREE_ADMISSION_RE`. `categorize.ts` keeps its own free keywords and price detectors.
- target shape: mandai uses `FREE_ADMISSION_RE`. Meetup and categorize stay as they are.
- size: ~3 lines / 1 file
- risk: high for meetup (donation counts as a price there, and its window is ±50 characters, unlike the 40-before base window), so it is not the same rule. Mandai's switch widens free detection, which is a MODIFY needing the four-step audit. Pinned by `mandai-price.test.ts` and `meetup-price.test.ts`.
- verdict: leave (the issue's "not doing" list). Mandai's switch widens free detection, a MODIFY not worth the four-step audit. These change for different reasons per source.

## Not duplication

- `category-fix-buffer.ts` and `autofix-buffer.ts`: the first is a work queue that batches DeepSeek calls, the second is a digest report accumulator. Same "module-level buffer" shape, different jobs.
- `extractCategoryKeyword` (category-fix.ts:17-32) and `categoryTitleKey` (category-title-key.ts:56-78): one builds a matchable anchor from the title, the other builds a cache key that strips dates. They must change independently.
- `CACHE_TTL_DAYS` 60 against 365 for category and on-sale: different on purpose, each file explains why.
- `deepseek-answer-policy.ts` split from `deepseek-cache.ts`, and `reasoning-usage.ts` split from `deepseek-stats.ts`: deliberate seams so the pure rule survives module mocks.
- `upcoming-releases.ts` split from `upcoming-releases-query.ts`: keeps `supabase.ts` out of the email import graph.
- `on-sale-column.ts` and `on-sale-tiers-column.ts` as separate flags: the columns shipped in different migrations. Only the parsing is duplicated (PCD-08).
- `sportshub-price.ts` and `sportshub-price-table.ts`: prose and table readers kept apart so the audited fee filter is not loosened.
- The four sistic floor passes: each is an ADD-only pass with its own production case. Only the line parsing is shared (PCD-09).
- The per-source price extractors in general: each reads a different page layout. Only their helpers are clones.
- `callDeepSeek` wrapping `callDeepSeekWithFailure`: three production callers (`auto-fix.ts:222`, `inline-rule-learning.ts:84`, `scripts/audit-rules.ts:196`) that do not use the failure reason, so it is not a one-caller wrapper. Its comment at deepseek.ts:846 says "six", which is stale.
- `upcoming-releases.ts:42-48` `esc` against `email.ts:1654` `esc`: identical, but the upcoming file is pure on purpose. Worth one shared `escapeHtml` only if the pipeline slice finds more copies.

## Could not check

- Whether the four migrations in PCD-08 are applied in production and in the shadow-audit Supabase. No database access was used.
- `onsale-parse.ts` lines 130-352 (show headings, label reader, minimiser) were skimmed by outline, not read line by line.
- `lib/autofix/inline-autofix.ts` `applyPriceAutoFix` (lines 164-229) was read only as far as needed to confirm the price wiring. The rest of the file belongs to the date slice.
- `scripts/audit-prices.ts` was not opened beyond its import of `_price-base.ts`.
- No tests were run.
