# Findings: scraper price, category, on-sale, and DeepSeek

Slice: `apps/scraper/src/lib/` deepseek*, reasoning-usage, categor*, backfill-category, seed-tech-keywords, price-*, on-sale-*, onsale-*, upcoming-releases*, and `handlers/*price*.ts` (35 files, 6,945 lines). jscpd found 4 clones touching this slice (listed under PCD-09 and PCD-10). Everything else below was found by reading.

### PCD-01 Price DeepSeek call sends no `max_tokens` and makes no thinking choice
- kind: other
- where: apps/scraper/src/lib/deepseek.ts:914-952 (request body at 932-944)
- evidence: `rg -n "max_tokens" apps/scraper/src` lists the date, learn, category and onsale bodies and not `callDeepSeekPrice`. The body is `{model, messages, temperature, response_format}` only. CLAUDE.md says "Every call sets `max_tokens` (absent once, and one event burned 10,750 tokens for nothing)". `rg -n max_tokens tests/lib/price*.test.ts tests/lib/deepseek*.test.ts` finds no test pinning a price ceiling. The date path learned the same lesson at deepseek.ts:465-503.
- target shape: Add `PRICE_MAX_TOKENS` sized from recorded `price` rows in past digests (`token_usage_by_source.*.price`), and decide `thinking` from measurement the same way `category-fix.ts:415-429` did.
- size: +10 lines / 1 file plus 1 test
- risk: medium. A ceiling below a real answer truncates it to `failed`, and the price path has no re-ask. Sizing needs digest data, not a DeepSeek call. Pin with a new test in `tests/lib/deepseek.test.ts` like the learn one at line 383.
- verdict: a defect and nothing else, filed as #72. Fixed test-first on the `fix/72` branch.

### PCD-02 Five DeepSeek call types each rebuild the request, the env gates and the call log
- kind: parallel-implementation
- where: apps/scraper/src/lib/deepseek.ts:744-841, apps/scraper/src/lib/deepseek.ts:914-952, apps/scraper/src/lib/category-fix.ts:379-525, apps/scraper/src/lib/onsale-extract.ts:275-322, apps/scraper/src/lib/price-auto-fix.ts:22-24
- evidence: each site repeats the same steps by hand. (1) `SKIP_DEEPSEEK === "1" || === "true"` at deepseek.ts:753, deepseek.ts:919, category-fix.ts:391, price-auto-fix.ts:23 (and audit.ts:218). (2) `DEEPSEEK_API_KEY` read and "not set, skipping" warning at deepseek.ts:757, deepseek.ts:922, category-fix.ts:394, onsale-extract.ts:275. (3) a `record*Call` counter. (4) a body literal `{model: LLM_MODEL, messages: [system, user], temperature: 0.1, response_format: {type: "json_object"}, max_tokens?, thinking?}`. (5) a `recordCallDetail` row with the same `usage`/`attempts`/`timed_out` spreading (`logCall` at deepseek.ts:707-729, inline at category-fix.ts:482-501 and onsale-extract.ts:308-382, three times). The divergence already produced PCD-01 (#72) and PCD-03 (#76).
- target shape: one `askDeepSeek({kind, source, tag, system, user, maxTokens, thinking, timeout})` in deepseek.ts that owns gates, counter, body and transport and returns the `fetchDeepSeekJsonWithUsage` result. Callers keep their prompt, their parse and their outcome label. The re-ask-on-truncation pattern (deepseek.ts:809-822 and category-fix.ts:453-473) becomes one optional `onTruncated` retry.
- size: ~80 lines removed / 4 files
- risk: medium. Behaviour should be byte-identical per call type, and many tests assert on the request body: `deepseek-date-thinking-routing.test.ts`, `deepseek-truncation-escalation.test.ts`, `deepseek-date-ceiling-calibration.test.ts`, `category-fix-thinking-disabled.test.ts`, `category-fix-output-ceiling.test.ts`, `onsale-extract.test.ts`, `deepseek-onsale-stats.test.ts`, `category-fix-stats.test.ts`. Those tests are the safety net. They mock `fetchDeepSeekJsonWithUsage`, so the seam stays the same.
- verdict: SEXT-01 (P3, group 3c) includes and replaces this finding with its `DeepSeekCallSpec`. SEXT-01 governs.

### PCD-03 On-sale extraction ignores `SKIP_DEEPSEEK`
- kind: other
- where: apps/scraper/src/lib/onsale-extract.ts:275-279
- evidence: the other four gates check `SKIP_DEEPSEEK` (PCD-02). `extractOnSale` checks only `DEEPSEEK_API_KEY`. `deepseek-stats.ts:6-7` claims "No-ops under SKIP_DEEPSEEK, the call sites in `lib/deepseek.ts` and `lib/category-fix.ts` short-circuit". The audit mode that sets `SKIP_DEEPSEEK=1` to freeze answers (deepseek.ts:749-752) can still bill an on-sale call when a key is present.
- target shape: add the same two-line check and a test in `onsale-extract.test.ts`, in the fix for #76.
- size: +3 lines / 1 file
- risk: low. Only the audit mode changes.
- verdict: a defect and nothing else, filed as #76. Fixed test-first on the `fix/76` branch.

### PCD-04 Token usage is summed in four places, and the category re-ask copy drops `reasoning`
- kind: parallel-implementation
- where: apps/scraper/src/lib/deepseek.ts:205-217 (`addUsageTotals`), apps/scraper/src/lib/deepseek.ts:288-298 (`addUsage` closure), apps/scraper/src/lib/category-fix.ts:463-470, apps/scraper/src/lib/deepseek-stats.ts:328-345
- evidence: the first two are the same fold written twice in one file, both using `sumReasoning`. The category copy builds `{prompt, completion, total}` and omits `reasoning`, so a truncated anchor batch that was re-asked loses its reasoning count (#77, reproduced). CLAUDE.md names `usage.reasoning` as "the first thing to read when a bill moves", and `reasoning-usage.ts:11-17` records that this field was already lost once by a partial copy.
- target shape: export one `addUsage(a, b)` from `reasoning-usage.ts` (it is already the pure, unmocked home for this rule) and call it from all four sites. `deepseek-stats.ts` bucket code can use it too. Keeping `reasoning` in the category copy is the fix for #77. It lands first on its own `fix/77` branch. This finding does not change behavior.
- size: ~20 lines removed / 3 files
- risk: low. Pinned by `deepseek-retry-accounting.test.ts`, `deepseek-reasoning-aggregates.test.ts`, `deepseek-reasoning-tokens.test.ts`, `deepseek-truncation-escalation.test.ts`. Add a category re-ask case that asserts `reasoning` survives.
- verdict: do.

### PCD-05 The three DeepSeek caches repeat one get/put skeleton
- kind: near-clone
- where: apps/scraper/src/lib/deepseek-cache.ts:71-123, apps/scraper/src/lib/deepseek-cache.ts:141-169, apps/scraper/src/lib/deepseek-category-cache.ts:49-96, apps/scraper/src/lib/deepseek-category-cache.ts:155-201, apps/scraper/src/lib/deepseek-onsale-cache.ts:63-109, apps/scraper/src/lib/deepseek-onsale-cache.ts:143-167
- evidence: each `get` does select-with-`hit_count`, the same `Date.now() - created_at > TTL * 86_400_000` check, and the same fire-and-forget `update({last_hit_at, hit_count + 1}).then(noop, noop)` with the same comment. Each `put` writes `created_at` and `last_hit_at` to now and throws on error. Invariant check, all three pass: `created_at` written explicitly (deepseek-cache.ts:162, deepseek-category-cache.ts:165, deepseek-onsale-cache.ts:159). Confirming answers cached (category via `cacheAnswer` at category-fix.ts:655-657, on-sale caches a null answer at onsale-extract.ts:271 and 388, date via `answerToCache` storing dateless answers at deepseek-answer-policy.ts:107-114). Also found: deepseek-category-cache.ts:71-73 re-checks the TTL that line 67 already checked, so it is unreachable. deepseek-onsale-cache.ts:14-15 and 72-75 say `deepseek-cache.ts` omits `hit_count`, which is no longer true (deepseek-cache.ts:84 selects it).
- target shape: a small `cache-row.ts` with `isFresh(createdAt, ttlDays)` and `bumpHit(table, match, hitCount)`. Keep each table's own select, key and row mapping, since the keys and payloads differ. Fix the stale comments. The dead re-check at deepseek-category-cache.ts:71-73 stays in place: it is frozen, and P8 decides.
- size: ~40 lines removed / 4 files
- risk: low. Pinned by `deepseek-cache.test.ts`, `deepseek-cache-clock-reset.test.ts`, `deepseek-cache-ttl-value.test.ts`, `deepseek-category-cache.test.ts`, `category-cache-ttl.test.ts`, `category-cache-title-fallback.test.ts`, `deepseek-onsale-cache.test.ts`. Many of these mock the supabase chain shape, so the helper must issue the same calls.
- verdict: maybe. Saves little, and three explicit copies of a 10-line pattern are readable. Do the comment fixes regardless.

### PCD-06 Count-driven Supabase pager written four times
- kind: near-clone
- where: apps/scraper/src/lib/category-keyword-cache.ts:41-66, apps/scraper/src/lib/on-sale-state.ts:80-113, apps/scraper/src/lib/ended-rows.ts:81-111 (pipeline slice), apps/scraper/src/lib/abandoned-rows.ts:120-147 (pipeline slice)
- evidence: each declares `PAGE_SIZE = 1000`, `MAX_PAGES = 50`, advances by rows received, and breaks on `count != null && received >= count` or a short page. `rg -n "count != null && \w+(\.length)? >= count" apps/scraper/src` returns all four. Each comment re-tells the same 445-of-1,445 lesson.
- target shape: PIPE-05 governs: the scraper sites call `fetchAllPages` from `packages/supabase-client`. This finding adds only the two sites PIPE-05 does not list, `category-keyword-cache.ts` and `on-sale-state.ts`. The four callers map rows themselves.
- size: ~60 lines removed / 5 files
- risk: low. Pinned by `category-keyword-cache-pagination.test.ts`, `sistic-on-sale-incremental.test.ts`, and the ended/abandoned-row suites in the pipeline slice.
- verdict: do (P3, group 3a), in the same change as PIPE-05.

### PCD-07 Dead code with no production caller
- kind: dead-code
- where: apps/scraper/src/lib/handlers/onepa-price.ts:1-38, apps/scraper/src/lib/deepseek.ts:191-197, apps/scraper/src/lib/deepseek-category-cache.ts:208-218, apps/scraper/src/lib/upcoming-releases.ts:110
- evidence: `rg extractOnepaInlinePrices apps` finds only the file and `tests/lib/handlers/onepa-price.test.ts`. `git show 8b4de9d9` (2026-05-20, "rewrite for new SaaS commerce API") removed the only import from `sources/onepa.ts`. `fetchDeepSeekJson` is in knip's unused list. `rg -n "fetchDeepSeekJson\b" apps/scraper/tests` finds it only in test mocks (`category-fix-thinking-disabled.test.ts:62`, `category-fix-stats.test.ts:39`, `category-fix-cache.test.ts:42`, `category-fix-output-ceiling.test.ts:66`, `category-fix-cache-confirmed.test.ts:49`, `category-fix-buffer.test.ts:193`, `:242`, `:301`). Its comment at deepseek.ts:248-250 says `category-fix.ts` depends on it, but `category-fix.ts:405` calls the `WithUsage` form. `invalidateCachedDeepSeekCategory` has no caller in `apps/scraper/src`, `apps/web` or `packages` (tests only), though `docs/data-pipeline.md` §3 names it as the eviction path. `UPCOMING_RELEASES_HEADING` is used only inside its own file (knip).
- target shape: delete `onepa-price.ts` and its test, and drop it from `docs/scraper-workflow.md:461` and `.zh-CN.md:409` in the same commit. Delete `fetchDeepSeekJson` and the mock entries. Drop the `export` on `UPCOMING_RELEASES_HEADING`. Either delete `invalidateCachedDeepSeekCategory` and fix the doc line, or keep it if the owner wants an admin eviction path. Also drop the unused knip types (`PriceAutoFixResult`, `CachedCategoryAnswer`, `CachedOnSale`, `PutCachedOnSaleInput`, `OnSaleParts`, `ExtractOnSaleResult`, `PriceResult`, `MandaiPriceResult`, `JsonLdOffers`, `KallangTablePrice`, `BuiltKeywordRule`, `CachedDateClass`, `DeepSeekFailureKind`) to non-exported, which removes no lines.
- size: ~60 lines removed plus ~40 test lines / 6 files
- risk: low. `onepa-price.ts` is a handler, so REMOVE applies. Step 1 is done (8b4de9d9 removed the caller). Its only pinning test is its own.
- verdict: P8 decides.

### PCD-08 Five readers of four migration escape-hatch flags
- kind: repeated-config
- where: apps/scraper/src/lib/price-ask-state.ts:31-34, apps/scraper/src/lib/price-auto-fix.ts:167-168, apps/scraper/src/lib/inline-autofix.ts:145-146 (date slice), apps/scraper/src/lib/on-sale-column.ts:15-18, apps/scraper/src/lib/on-sale-tiers-column.ts:19-22, apps/scraper/src/lib/deepseek-category-cache.ts:27-30 and 180-198
- evidence: `rg 'flag !== "0" && flag !== "false"' apps/scraper/src` returns four hits, and price-auto-fix.ts:168 writes the fifth with `askedFlag`. Three of the four hatches are env flags (`PRICE_ASKED_COLUMN`, read three times, `ON_SALE_COLUMN` and `ON_SALE_TIERS_COLUMN`). The fourth, for `title_key`, is the error-message retry in deepseek-category-cache.ts and reads no env var. `PRICE_ASKED_COLUMN` alone is parsed three times in three files. The migrations they guard are `20260811000000_add_price_asked_at.sql`, `20260824000000_add_category_cache_title_key.sql`, `20260903000000_add_on_sale_at.sql`, `20260906010000_add_on_sale_tiers.sql`. `docs/data-pipeline.md` §4 says "Remove the flag from the environment once the migration is applied". `rg` finds no workflow or worker that sets any of them.
- target shape: if the owner confirms the four migrations are live in production and in the shadow-audit Supabase, delete all five readers, the category-cache title_key retry, and the §4 doc entries. If not, keep one `columnFlagEnabled(name)` and import it everywhere.
- size: ~45 lines removed (delete) or ~10 (merge) / 7 files
- risk: medium. A missing column makes PostgREST reject the whole upsert and the batch is lost. Needs the owner's confirmation, which is a read of `information_schema.columns`. Pinned by `on-sale-column.test.ts`, `price-asked-state.test.ts`, `price-asked-hydrate.test.ts`, `category-cache-title-wiring.test.ts`.
- verdict: maybe (the delete option) in P8, after the D3 schema check.

### PCD-09 Price handlers copy the same HTML and number helpers
- kind: exact-clone
- where: apps/scraper/src/lib/handlers/esplanade-price.ts:35-48, apps/scraper/src/lib/handlers/sportshub-price.ts:81-94, apps/scraper/src/lib/handlers/gbtb-price.ts:30-39, apps/scraper/src/lib/handlers/meetup-price.ts:101-103, apps/scraper/src/lib/handlers/esplanade-price.ts:69-76, apps/scraper/src/lib/handlers/_price-base.ts:86-93, apps/scraper/src/lib/handlers/esplanade-price.ts:31, apps/scraper/src/lib/handlers/onepa-price.ts:21, apps/scraper/src/lib/handlers/gbtb-price.ts:55, apps/scraper/src/lib/handlers/sistic-price.ts:27-42 and 171-189
- evidence: jscpd clones esplanade-price.ts:33-53 = sportshub-price.ts:79-96 (`toNumber` + `stripTags`), _price-base.ts:83-96 = esplanade-price.ts:66-78 (`asNumber`), sistic-price.ts:184-205 = sistic-price.ts:37-47 (tier-line loop). `stripTags` is byte-identical in esplanade, sportshub and gbtb (script, style, tags, `&nbsp;`, `&amp;`, whitespace). `lib/html-utils.ts:stripHtmlTags` is weaker (no script/style or entity handling), so it is not a drop-in. `toNumber` is identical in three handlers. The 5000 price ceiling appears in esplanade, onepa, gbtb and `sources/stb.ts:412`. In sistic, `tierLinesWithDashes` repeats `tierLines`' html-to-lines and amount-parsing steps, differing only by also decoding `&amp;`.
- target shape: export `stripPriceHtml`, `toNumber`, `asNumber` and `MAX_REASONABLE_PRICE` from `_price-base.ts` and import them. In sistic, extract `htmlLines(html, {decodeAmp})` and `amountsIn(s)` and keep both line regexes.
- size: ~45 lines removed / 5 files
- risk: low. Pure moves with identical bodies. The sistic `decodeAmp` flag keeps the colon parser's current behaviour. Pinned by `esplanade-price.test.ts`, `sportshub-price.test.ts`, `gbtb-price.test.ts`, `meetup-price.test.ts`, `sistic-price.test.ts`.
- verdict: do.

### PCD-10 Three JSON-LD offer readers with different semantics
- kind: parallel-implementation
- where: apps/scraper/src/lib/handlers/_price-base.ts:95-193, apps/scraper/src/lib/handlers/esplanade-price.ts:54-126, apps/scraper/src/sources/stb.ts:390-420 (sources slice), apps/scraper/scripts/audit-prices-html-b.ts:225-240 (frozen, not edited)
- evidence: `_price-base.extractJsonLdOffers` takes min and max over all offers and recurses into `@graph`, `mainEntity`, `subEvent`, `itemListElement`. esplanade's `fromJsonLd` returns the FIRST offer and never recurses. stb's `extractOfferPrice` reads all three price keys with a 5000 cap. jscpd clone _price-base.ts:151-173 = audit-prices-html-b.ts:225-240, and that script has no caller (`rg audit-prices-html-b` finds only its own usage comment). `lib/jsonld-extractor.ts` is a fourth JSON-LD walker for dates.
- target shape: esplanade calls `extractJsonLdOffers` and maps the result. stb does the same if its slice agrees. `audit-prices-html-b.ts` stays in place: it is frozen with OPS-01, and P8 decides.
- size: ~70 lines removed / 2-3 files
- risk: medium. Changing esplanade from first-offer to min-max is a MODIFY and needs the four-step audit. Pinned by `esplanade-price.test.ts` and `_price-base.test.ts`. Add a test with two offers to record the chosen behaviour.
- verdict: maybe. Worth it only with the audit. JSON-LD is rare on esplanade (its own header says so), so the behaviour change is small.

### PCD-11 The `category_keywords` row type is declared five times
- kind: repeated-config
- where: apps/scraper/src/lib/category-keyword-cache.ts:7-14, apps/scraper/src/lib/categorize.ts:378-384, apps/scraper/src/lib/backfill-category.ts:26-32, apps/scraper/src/lib/category-fix.ts:38-47, apps/scraper/src/lib/seed-tech-keywords.ts:3-12 (frozen, not edited)
- evidence: `CategoryKeyword`, `CategoryKeywordRule` and `KeywordRule` are the same five fields. `BuiltKeywordRule` and `SeedRule` are the same eight fields. `categorize.ts:374-377` says it re-declares to avoid a supabase runtime dependency, but `import type` has no runtime cost.
- target shape: `CategoryKeywordRule` stays in `categorize.ts`. The cache and backfill `import type` it. `seed-tech-keywords.ts` is reached only by the frozen OPS-10 script, so its `SeedRule` stays as it is until P8.
- size: ~20 lines removed / 3 files
- risk: low. Types only.
- verdict: do.

### PCD-12 The scraper repeats the category list that `packages/types` exports
- kind: repeated-config
- where: apps/scraper/src/lib/category-fix.ts:213-222, packages/types/src/event.ts:322-332, apps/web/lib/ssg-constants.ts:4-13 (web slice), apps/scraper/src/lib/seed-tech-keywords.ts:19-28 (frozen, not edited), apps/scraper/src/lib/categorize.ts:293-296
- evidence: `VALID_CATEGORIES` is a hand-copied list of the `CATEGORIES` ids in `@sg-today/types`, which the scraper already imports. `docs/data-pipeline.md` §3 lists both as separate places to edit when adding a category. Separately, `TITLE_ONLY` in seed-tech-keywords.ts:19-28 is the same eight words as `TITLE_ONLY_KEYWORDS.tech` in categorize.ts:295.
- target shape: derive `VALID_CATEGORIES` from `CATEGORIES.map(c => c.id).filter(id => id !== "all")`. The `TITLE_ONLY` copy in the frozen `seed-tech-keywords.ts` stays until P8. Leave the prompt prose and the DB CHECK as they are.
- size: ~10 lines removed / 2 files, one checklist line removed from `docs/data-pipeline.md` §3
- risk: low. Same values today. Pinned by `category-fix.test.ts`, `seed-tech-keywords.test.ts`, `categorize-tech.test.ts`.
- verdict: do.

### PCD-13 The SGT release-instant builder is written twice
- kind: near-clone
- where: apps/scraper/src/lib/onsale-extract.ts:66-68 and 102-110, apps/scraper/src/lib/onsale-parse.ts:35-36 and 95-106
- evidence: `onSaleInstantFromParts` and `sgtInstant` both range-check the parts against `MIN_YEAR = 2020` and `MAX_YEAR = 2100`, build `DateTime.fromObject(..., {zone: SGT})`, and return `toUtcIso` when valid. Both carry the same "components, never a string" comment. `onsale-extract.ts` already imports from `onsale-parse.ts`.
- target shape: keep `onSaleInstantFromParts` (it also checks integers) in `onsale-parse.ts`, call it from both, and delete `sgtInstant`.
- size: ~25 lines removed / 2 files
- risk: low. `onSaleInstantFromParts` is strictly tighter (integer checks) and the parser only feeds it parsed integers. Pinned by `onsale-extract.test.ts:116-140` and `onsale-parse.test.ts`.
- verdict: do.

### PCD-14 Price and date learned-rule runners are parallel
- kind: parallel-implementation
- where: apps/scraper/src/lib/price-runner.ts:32-133, apps/scraper/src/lib/rule-engine.ts:16-39 and 93-125 (date slice), apps/scraper/src/lib/price-auto-fix.ts:48-133, apps/scraper/src/lib/auto-fix.ts (date slice)
- evidence: `price-runner.ts:4` says it "Mirrors lib/rule-engine.ts". Both keep a per-source `Map` cache with a clear function, filter with `isRegexPatternSafe` then `safeRegexTest`, and run `runExtractSandboxed`. The date runner records failures (`recordRuleFailure`, rule-engine.ts:71). The price runner swallows them (`catch { return null }` at price-runner.ts:70-72), which CLAUDE.md's "never silent" rule argues against (#130, reproduced). The wrong conflict key in the same file (price-runner.ts:82-115) is #84.
- target shape: one `runLearnedRules<T>(rules, text, validate)` that both call, with failure recording shared. Tables, result shapes and save logic stay separate.
- size: ~25 lines removed / 2 files
- risk: medium. Touches sandboxed rule execution. Pinned by `price-runner.test.ts`, `price-autofix-rule-independence.test.ts`, and the rule-engine suites in the date slice.
- verdict: maybe, in P7. Recording price failures is an intentional new signal that changes no existing output. One commit of its own, and the PR description lists the new lines.

### PCD-15 `deepseek-stats.ts` keeps two ledgers of the same calls
- kind: parallel-implementation
- where: apps/scraper/src/lib/deepseek-stats.ts:283-301, 366-414, 416-457
- evidence: seven `record*Call` and `record*CacheHit` functions keep per-source maps, and `recordCallDetail` keeps a call log with the same `source` and `kind`. Every call path in PCD-02 (now SEXT-01) writes both. `total_api_calls` comes from the counters, the token tables from the log. The header of `DeepSeekStats.onsale_calls_by_source` (lines 223-226) records one drift between them already.
- target shape: derive the `*_calls_by_source` maps and `total_api_calls` from `calls` in `getStats`. Keep the cache-hit counters, which have no call row.
- size: ~40 lines removed / 1 file plus call sites
- risk: medium. 19 test files `vi.mock` this module, and `scripts/generate-audit-report.ts` reads the JSON shape. The output shape must not change.
- verdict: maybe. Do after SEXT-01, when only one place writes both.

### PCD-16 Fee and free vocabularies outside `_price-base.ts`
- kind: parallel-implementation
- where: apps/scraper/src/lib/handlers/meetup-price.ts:59-60 and 91-92, apps/scraper/src/lib/handlers/mandai-price.ts:24-25, apps/scraper/src/lib/categorize.ts:175 and 343-350, apps/scraper/src/lib/price-prose.ts:13-14
- evidence: `_price-base.ts:11-15` says any fee or free phrase MUST land there. `meetup-price.ts` does not import `_price-base.ts` at all and keeps its own `NEGATIVE_CONTEXT_RE` and `FREE_KEYWORDS_RE`. Mandai's `FREE_PHRASE` is a subset of `FREE_ADMISSION_RE`. `categorize.ts` keeps its own free keywords and price detectors.
- target shape: mandai uses `FREE_ADMISSION_RE`. Meetup and categorize stay as they are.
- size: ~3 lines / 1 file
- risk: high for meetup (donation counts as a price there, and its window is ±50 characters, unlike the 40-before base window), so it is not the same rule. Mandai's switch widens free detection, which is a MODIFY needing the four-step audit. Pinned by `mandai-price.test.ts` and `meetup-price.test.ts`.
- verdict: leave (the issue's "not doing" list). Mandai's switch widens free detection, a MODIFY not worth the four-step audit. These change for different reasons per source.

## Not duplication

- `category-fix-buffer.ts` and `autofix-buffer.ts`: the first is a work queue that batches DeepSeek calls, the second is a digest report accumulator. Same "module-level buffer" shape, different jobs.
- `extractCategoryKeyword` (category-fix.ts:16-31) and `categoryTitleKey` (category-title-key.ts:56-78): one builds a matchable anchor from the title, the other builds a cache key that strips dates. They must change independently.
- `CACHE_TTL_DAYS` 60 against 365 for category and on-sale: different on purpose, each file explains why.
- `deepseek-answer-policy.ts` split from `deepseek-cache.ts`, and `reasoning-usage.ts` split from `deepseek-stats.ts`: deliberate seams so the pure rule survives module mocks.
- `upcoming-releases.ts` split from `upcoming-releases-query.ts`: keeps `supabase.ts` out of the email import graph.
- `on-sale-column.ts` and `on-sale-tiers-column.ts` as separate flags: the columns shipped in different migrations. Only the parsing is duplicated (PCD-08).
- `sportshub-price.ts` and `sportshub-price-table.ts`: prose and table readers kept apart so the audited fee filter is not loosened.
- The four sistic floor passes: each is an ADD-only pass with its own production case. Only the line parsing is shared (PCD-09).
- The per-source price extractors in general: each reads a different page layout. Only their helpers are clones.
- `callDeepSeek` wrapping `callDeepSeekWithFailure`: three production callers (`auto-fix.ts:222`, `inline-rule-learning.ts:84`, `scripts/audit-rules.ts:196`) that do not use the failure reason, so it is not a one-caller wrapper. Its comment at deepseek.ts:846 says "six", which is stale.
- `upcoming-releases.ts:42-48` `esc` against `email.ts:1282` `esc`: identical, but the upcoming file is pure on purpose. Worth one shared `escapeHtml` only if the pipeline slice finds more copies.

## Could not check

- Whether the four migrations in PCD-08 are applied in production and in the shadow-audit Supabase. No database access was used.
- Real price-call token counts for sizing PCD-01. These live in past digests and `tmp/deepseek-stats.json`, neither of which was read.
- `onsale-parse.ts` lines 130-352 (show headings, label reader, minimiser) were skimmed by outline, not read line by line.
- `lib/inline-autofix.ts` `applyPriceAutoFix` was read only at lines 136-187, enough to confirm the price wiring. The rest belongs to the date slice.
- `scripts/audit-prices.ts` was not opened beyond its import of `_price-base.ts`.
- No tests were run.
