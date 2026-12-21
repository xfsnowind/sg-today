# Findings: scraper pipeline

Slice: `apps/scraper/src/{index,runner,dedup,audit}.ts`, `src/sources/*.ts` (17 files), `src/scripts/*.ts` (6 files), and 26 files in `src/lib/` (run plumbing, upsert, health reporting, fetch and text helpers). jscpd finds 8 clones (167 lines) in this slice. Most duplication here is the same job written in different words, so most entries below come from reading.

### PIPE-01 Fetch-and-record is written seventeen times across thirteen source files
- kind: parallel-implementation
- where: apps/scraper/src/sources/heritage.ts:70-92, apps/scraper/src/sources/esplanade.ts:84-106, apps/scraper/src/sources/national-gallery.ts:100-117, apps/scraper/src/sources/luma.ts:252-269, apps/scraper/src/sources/onepa.ts:128-178, apps/scraper/src/sources/sistic.ts:357-394, apps/scraper/src/sources/sistic.ts:995-1020, apps/scraper/src/sources/sports-hub.ts:575-587, apps/scraper/src/sources/sports-hub.ts:374-395 (listing), apps/scraper/src/sources/nlb.ts:61-113, apps/scraper/src/sources/gardens-by-the-bay.ts:82-113, apps/scraper/src/sources/sentosa.ts:241-309, apps/scraper/src/sources/sentosa.ts:390-405, apps/scraper/src/sources/stb.ts:175-189, apps/scraper/src/sources/nparks.ts:98-121, apps/scraper/src/sources/mandai.ts:303-332 (403/429 only)
- evidence: each copy is `try { politeFetch } if (!res.ok) { recordFetchFailure({source,url,status}); return null } catch { recordFetchFailure({source,url,error}); return null }`, and the copies differ only in what they return (`null`, `[]`, `break`, `{failure}`, an empty result) and in their log wording. `rg -l "recordFetchFailure\(" apps/scraper/src/sources` lists 13 files, 12 of them enabled (heritage is disabled). eventbrite and meetup throw on a bad listing, which `runScraper` records. The gbtb, nlb, nparks, visitsg and sentosa listing copies came with the fix for #71 (PR #111), the sports-hub listing with #118 (PR #213), and mandai's 403/429 with #119 (PR #214). mandai records the status only, then throws a sentinel and returns `{found: 0}`. The `SyntaxError` branch that records a 200 with a non-JSON body as a structure warning is copied four more times (gardens-by-the-bay.ts:99, nlb.ts:98, sentosa.ts:292, sistic.ts:381). `docs/scraper-workflow.md` §4.1 (adding a source) never mentions `recordFetchFailure`, so nothing tells the next author to call it.
- target shape: one `fetchRecorded(source, url, opts): Promise<Response | null>` (plus a `fetchTextRecorded` that returns the body, and a `fetchJsonRecorded` that records a non-JSON body as a structure warning) in `lib/fetch.ts`, wrapping `politeFetch`. It lands on its own in P3, and SSRC-01 later wraps it in `ctx.fetchText` / `ctx.fetchJson`. The seventeen local copies call it and are deleted. mandai keeps its 403/429 sentinel and moves only the recording onto the helper. The same change adds a guard test asserting no `sources/*.ts` imports `politeFetch` directly.
- size: ~250 lines removed / 14 files
- risk: medium. The digest output must not change when the seventeen copies move onto the helper: every record keeps its `source`, `url`, and `status` or `error`, and gbtb, nlb, sentosa and sistic keep recording a non-JSON body as a structure warning rather than a fetch failure. Pinned by `tests/lib/fetch-failure-stats.test.ts`, `tests/lib/sistic-fetch-telemetry.test.ts`, `tests/lib/sports-hub-fetch-telemetry.test.ts`, and the gbtb, nlb, nparks, stb, sentosa, mandai, onepa, luma and national-gallery source tests.
- verdict: do (P3, group 3f). It removes the seventeen copies and changes no source's failure behaviour.

### PIPE-02 The recurring-occurrence block is pasted into six sources
- kind: near-clone
- where: apps/scraper/src/sources/eventbrite.ts:740-773, apps/scraper/src/sources/meetup.ts:337-370, apps/scraper/src/sources/luma.ts:473-503, apps/scraper/src/sources/esplanade.ts:389-420, apps/scraper/src/sources/sports-hub.ts:1019-1052, apps/scraper/src/sources/gardens-by-the-bay.ts:312-367
- evidence: jscpd clones eventbrite.ts:737-777 = meetup.ts:334-374 (41 lines), luma.ts:473-500 = meetup.ts:337-365, esplanade.ts:389-423 = meetup.ts, gardens-by-the-bay.ts:312-328 = meetup.ts:337-353. Each runs `shouldGenerateOccurrences` then `parseOccurrenceText` then `generateOccurrences` with the same fallbacks: the start day is `sgtDate(start_time)` and the end day is `lastSessionDate(start_time, end_time)` (`lib/occurrence-generator.ts:28`, added by the fix for #117, PR #222). The sports-hub copy is word for word the eventbrite and meetup one, though jscpd does not report it separately. gbtb is a real variant: it also fires on `parsed.startTime` alone, defaults to all seven weekdays unless the text says "every", and takes its end day from `sgtDate(end_time)`, not `lastSessionDate`.
- target shape: DATE-02 governs (`buildPendingOccurrences(event, parsed)` in `lib/occurrence-generator.ts`). This finding adds only the jscpd evidence above and the note that the sports-hub copy is word for word the others.
- size: see DATE-02
- risk: medium. Occurrence rows are the only way a recurring event renders. The helper must keep the `sgtDate` and `lastSessionDate` fallback, and gbtb's different end day. Pinned by `tests/sources/eventbrite.test.ts`, `meetup.test.ts`, `gbtb.test.ts`, `sports-hub.test.ts`, `luma.test.ts`, `esplanade.test.ts`, and `tests/lib/occurrence-generator.test.ts`.
- verdict: do, as part of DATE-02 (P4, group 4a).

### PIPE-03 Every source re-implements the post-parse tail, and the tail is an unwritten contract
- kind: parallel-implementation
- where: apps/scraper/src/sources/eventbrite.ts:775-780, apps/scraper/src/sources/meetup.ts:372-377, apps/scraper/src/sources/luma.ts:505-510, apps/scraper/src/sources/esplanade.ts:378-427, apps/scraper/src/sources/national-gallery.ts:369-392, apps/scraper/src/sources/sports-hub.ts:1054-1067, apps/scraper/src/sources/sistic.ts:1331-1342, apps/scraper/src/sources/mandai.ts:407-424, apps/scraper/src/sources/gardens-by-the-bay.ts:369-381, apps/scraper/src/sources/nlb.ts:214-219, apps/scraper/src/sources/onepa.ts:255-258, apps/scraper/src/sources/nparks.ts:491-493, apps/scraper/src/sources/stb.ts:260-268, apps/scraper/src/sources/sentosa.ts:623-642, apps/scraper/src/runner.ts:36-65
- evidence: each source ends with `if (x.length === 0) return {0,0,0}`, `upsertEvents(x)` (maybe with `{ afterWrite: (written) => persistPendingOccurrences(source, written) }`), maybe `reportAbandonedRows`, and `return {found: x.length, created, updated}`. `persistPendingOccurrences` appears in 10 source files, each passing it to `upsertEvents` through the `afterWrite` hook (added by the fix for #186, PR #187, so the groups already written still get their occurrences when a later group fails). nlb, onepa, nparks, stb and sentosa skip it. That is safe today only because none of them sets `is_recurring`. The first one that does loses its occurrences without an error. Seven sources call `reportAbandonedRows` after the upsert (`rg -n reportAbandonedRows apps/scraper/src/sources`: sportshub, gbtb, natgallery, nparks, visitsg, mandai, sistic, from the fix for #75, PR #194). gbtb, natgallery, nparks, visitsg and sistic each work out how much of the listing this run read against upstream's own total and pass it as a third argument, `ListingCoverage` (lib/abandoned-rows.ts:56); a partial read skips the check and writes a digest line. sportshub and mandai pass none. The "compare only a complete read" policy is therefore spread over seven call sites. natgallery and sistic pass the ids seen in the listing, not the rows written. esplanade and natgallery dedup by `source_id` before they call `upsertEvents` (jscpd: esplanade.ts:379-388 = national-gallery.ts:370-379), which dedups again (upsert.ts:99-104).
- target shape: a source returns `ScraperEvent[]`, plus `seenIds` and this run's `ListingCoverage` when its listing can be compared, and `runScraper` owns the upsert (with occurrence persistence in `afterWrite`) and the abandoned-row check. A field on each `ALL_SOURCES` entry decides whether the abandoned check runs, so the policy lives in one table. That is the literal reading of "scrapers are thin (fetch only)".
- size: ~70 lines removed / 17 sources + runner.ts + orchestrator.ts
- risk: medium. `found` counts on `scraper_runs` must stay the pre-dedup or post-dedup number each source reports today (sistic reports `validInserts`, without the `corrections` that write back ended entries), or zero-streak and digest numbers shift. The read coverage the abandoned check uses, and the digest line a skipped check writes, must stay as they are. Pinned by `tests/runner.test.ts`, `tests/lib/orchestrator.test.ts`, `tests/lib/persist-occurrences*.test.ts`, `tests/lib/abandoned-rows.test.ts`, `tests/sources/abandoned-rows-coverage.test.ts`, and every source test that mocks `upsertEvents`.
- verdict: SSRC-01 (P4, group 4a) builds on this finding and replaces it.

### PIPE-04 Hand-rolled chunked `Promise.allSettled` loops beside `mapWithConcurrency`
- kind: parallel-implementation
- where: apps/scraper/src/sources/esplanade.ts:309-331, apps/scraper/src/sources/national-gallery.ts:128-159, apps/scraper/src/sources/gardens-by-the-bay.ts:283-309, apps/scraper/src/sources/nparks.ts:453-487, apps/scraper/src/sources/sports-hub.ts:569-920, apps/scraper/src/sources/sports-hub.ts:1097-1114, apps/scraper/src/sources/eventbrite.ts:432-442, apps/scraper/src/sources/eventbrite.ts:457-480, apps/scraper/src/sources/sistic.ts:818-839, apps/scraper/src/lib/cleanup-eventbrite.ts:87-123
- evidence: `rg -n "i \+= [A-Z_0-9]+\)" apps/scraper/src` finds each `for (i = 0; i < n; i += BATCH) { await Promise.allSettled(batch.map(...)) }`. natgallery and cleanup-eventbrite use `Promise.all`, because their workers do not throw. The same `rg` also hits dedup.ts:311, lib/ended-rows.ts:161 and lib/upsert.ts:136, which are sequential reads and writes chunked by id and are not part of this finding. Each batch waits for its slowest member, so one 15 s timeout idles four lanes. `lib/map-with-concurrency.ts` already solves this with a shared cursor and returns errors instead of throwing. nparks' comment says it copied sportshub's loop "rather than hoisting to a shared helper".
- target shape: every site calls `mapWithConcurrency(items, N, worker)`. Where the result is unused the call is a one-line replacement.
- size: ~60 lines removed / 9 files
- risk: low. Request concurrency stays at N. Order of side effects within a batch is already unordered. natgallery's `processBatch` also counts `listed` and `unread` per page, which the abandoned check uses to tell whether the read was complete. cleanup-eventbrite's HEAD sweep counts `requested`, the denominator of `recordSweepFailures`. Both must survive the move onto the helper. Pinned by `tests/lib/map-with-concurrency.test.ts` and the source tests, which mock `politeFetch` and do not depend on batch boundaries.
- verdict: do.

### PIPE-05 Count-driven paged reads, one shared helper unused, and a broken stride still in audit and scripts
- kind: near-clone
- where: apps/scraper/src/dedup.ts:116-132, apps/scraper/src/lib/abandoned-rows.ts:153-180, apps/scraper/src/lib/ended-rows.ts:91-111, apps/scraper/src/audit.ts:72-110, apps/scraper/src/audit.ts:167-190, apps/scraper/src/lib/zero-streaks.ts:98-121, apps/scraper/src/scripts/export-events.ts:14-30 (frozen, not edited), apps/scraper/src/scripts/audit-dates.ts:3-20 (frozen, not edited), packages/supabase-client/src/events.ts:140-158
- evidence: dedup, abandoned-rows, ended-rows, audit.ts's `runValidationAndAutoFix` and zero-streaks each advance by rows received and stop on `count`, each with its own comment about the 1000-row clamp. The last two came with fixes: audit.ts:72-110 with #125 (PR #225), zero-streaks.ts:98-121 with #85 (PR #175). They also handle a read error differently: dedup and audit throw, zero-streaks logs and returns an empty result. PCD-06 lists two more in `on-sale-state.ts` and `category-keyword-cache.ts`. `packages/supabase-client` already exports `fetchAllPages` with the same semantics, but `apps/scraper/package.json` does not depend on that package. audit.ts:189-190 still uses `data.length < PAGE_SIZE` and `offset += PAGE_SIZE`, the heuristic every other copy's comment calls a bug. B9 checked this and it is not a defect: the page size 1000 equals `max_rows` 1000 (`supabase/config.toml:18`), so it does not under-read today. B9 also found that this query has no `order`, so offset paging is unstable. Both points go to PWD-01.
- target shape: move `fetchAllPages` to a package the scraper can import (or add the dependency) and call it from the six live scraper sites (dedup, abandoned-rows, ended-rows, the two in audit.ts, zero-streaks). Each site keeps whether a read error throws or returns empty. Fix the stride at audit.ts:167-190 in the same change. The two frozen scripts stay as they are.
- size: ~70 lines removed / 6 files (6 call sites in 5 files, plus `apps/scraper/package.json`)
- risk: low. Pinned by `tests/dedup-pagination.test.ts`, `tests/lib/ended-rows.test.ts`, `tests/lib/abandoned-rows.test.ts`, `tests/lib/category-keyword-cache-pagination.test.ts`, `tests/audit-validation-paging.test.ts`, `tests/lib/zero-streaks-pagination.test.ts`.
- verdict: do (P3, group 3a). PCD-06 covers the same pagers and defers to this finding.

### PIPE-06 visitsg and mandai carry an exact copy of the price-pattern fallback
- kind: exact-clone
- where: apps/scraper/src/sources/stb.ts:284-315, apps/scraper/src/sources/mandai.ts:33-61
- evidence: jscpd clone mandai.ts:33-42 = stb.ts:284-293. Reading the rest, the two functions differ only in the source literal (`"visitsg"` vs `"mandai"`). mandai's docstring says it is "mirroring `enrichPriceFromPatterns` in `stb.ts`".
- target shape: one `enrichPriceFromPatterns(source, events)` next to `tryPricePatterns` in `lib/price-runner.ts`. Both sources call it.
- size: ~28 lines removed / 3 files
- risk: low. Pure move. Pinned by `tests/sources/stb-price-fallback.test.ts` and `tests/sources/mandai-price-fallback.test.ts`.
- verdict: do.

### PIPE-07 Three detail-page JSON-LD override loops
- kind: near-clone
- where: apps/scraper/src/sources/luma.ts:395-444, apps/scraper/src/sources/meetup.ts:223-294, apps/scraper/src/sources/stb.ts:552-672
- evidence: luma's `enrichFromDetailJsonLd` and meetup's `enrichOnlineEventTimezones` are the same loop: a cap of N, raw `fetch` (an injectable `fetchFn`) with `AbortSignal.timeout`, a load failure pushed onto a `failed` array, `extractEventJsonLd`, `start_time` and `end_time` overridden when the delta passes a minute threshold, a parse failure skipped, and a final `recordSweepFailures(failed, readCount)`. That last step came with the fix for #126 (PR #231): a block (any 403, or more than 10% failed) escalates the digest, scattered failures go to Watch. The two differ in the cap, the threshold and meetup's `_meetupOnline` filter, and luma's cap counts fetches while meetup's counts corrections. stb's venue loop shares the fetch, record-failure and parse half, and the fetch and `failed.push` lines are the same in all three.
- target shape: one `overrideFromDetailJsonLd(source, events, {limit, thresholdMin, filter, fetchFn})` in `lib/` that owns the fetch, collects the failures and calls `recordSweepFailures`. stb keeps its price half and calls the shared fetch-and-parse step.
- size: ~55 lines removed / 3 files
- risk: low for luma and meetup (same algorithm). All three already record failures, so the helper must keep the denominator each passes to `recordSweepFailures` (luma's fetch count, meetup's scanned online events, stb's `toRead.length`), or the 10% escalation bar moves. Pinned by `tests/sources/luma.test.ts`, `tests/sources/meetup.test.ts` and `tests/sources/detail-page-fetch-failures.test.ts`, which pass a `fetchFn` stub, so keep that parameter.
- verdict: do for luma and meetup. maybe for stb.

### PIPE-08 Sources re-send the headers `politeFetch` already sets
- kind: repeated-config
- where: apps/scraper/src/sources/stb.ts:26-32, apps/scraper/src/sources/meetup.ts:39-43, apps/scraper/src/sources/heritage.ts:36-40, apps/scraper/src/sources/luma.ts:109-113, apps/scraper/src/sources/mandai.ts:63-67, apps/scraper/src/sources/sentosa.ts:88-92, apps/scraper/src/sources/nlb.ts:69-73, apps/scraper/src/sources/onepa.ts:130-131, apps/scraper/src/sources/onepa.ts:161-165, apps/scraper/src/sources/sports-hub.ts:377-381, apps/scraper/src/sources/sistic.ts:361-364, apps/scraper/src/sources/gardens-by-the-bay.ts:84-87, apps/scraper/src/sources/esplanade.ts:87, apps/scraper/src/sources/national-gallery.ts:102
- evidence: `rg -l SGTODAY_UA apps/scraper/src/sources | wc -l` gives 14. `politeFetch` (lib/fetch.ts:45-67) already sends `User-Agent`, `Accept-Language`, and an `Accept` chosen by `acceptHtml` or `acceptJson`. Six files define their own `BROWSER_HEADERS` constant with the same three keys. esplanade, natgallery and nparks also pass `signal: AbortSignal.timeout(...)` where `timeoutMs` exists.
- target shape: delete the six constants and the inline UA keys. Callers pass `acceptHtml: true` or `acceptJson: true` and `timeoutMs`. Sources that need a header politeFetch lacks (sentosa's APIM key, nparks' antiforgery header, onepa's bearer token) keep only that header.
- size: ~70 lines removed / 14 files
- risk: low to medium. The `Accept` string changes slightly for sources that sent `image/avif,image/webp`. A WAF could care. Verify one live fetch per source before merging, which needs the owner's go-ahead because it hits upstream.
- verdict: do.

### PIPE-09 eventbrite and sistic each carry their own DeepSeek cache-call-apply flow
- kind: parallel-implementation
- where: apps/scraper/src/sources/eventbrite.ts:483-730, apps/scraper/src/sources/sistic.ts:515-671, apps/scraper/src/lib/inline-autofix.ts:292-397
- evidence: all three read `getCachedDeepSeekDate`, classify with `classifyCachedDate`, skip on a cached no-date or below-bar answer, call `callDeepSeekWithFailure` with an `applyFloor`, build `answerToCache({floor: 0})`, and write `putCachedDeepSeekDate`. The cache-hit, below-bar and write branches are the same in eventbrite and sistic, each with its own copy of the comments about the 70-79 band. eventbrite's block alone is about 240 lines inside `scrapeEventbrite`.
- target shape: one `askDeepSeekDateCached({cacheKey, text, applyFloor, title})` in `lib/` that returns a tagged result (`cached-none`, `cached-below-bar`, `cached`, `fresh`, `failed`) and owns the cache write. eventbrite and sistic keep only their candidate selection and how they apply an answer.
- size: ~150 lines removed / 3 files
- risk: high. This is token spend. Cache keys (`"eventbrite"`, `"sistic"`, `occurrence:${source}`), floors and the "remember on both exits" rule must not move. Never verify it with live calls without asking first. Pinned by `tests/sources/eventbrite.test.ts`, `tests/sources/sistic.test.ts`, `tests/lib/occurrence-backstop-truncation.test.ts`, `tests/lib/inline-rule-learning-text.test.ts`.
- verdict: maybe. Do it together with SEXT-01 and PCD-05 or not at all.

### PIPE-10 HTML stripping and entity decoding written about fifteen ways
- kind: parallel-implementation
- where: apps/scraper/src/lib/html-utils.ts:1-7, apps/scraper/src/sources/sentosa.ts:156-167, apps/scraper/src/sources/sports-hub.ts:254-264, apps/scraper/src/sources/stb.ts:36-43, apps/scraper/src/sources/stb.ts:734-738, apps/scraper/src/sources/onepa.ts:73-91, apps/scraper/src/sources/mandai.ts:113-122, apps/scraper/src/sources/mandai.ts:370-374, apps/scraper/src/sources/sistic.ts:471-477, apps/scraper/src/sources/sistic.ts:486-491, apps/scraper/src/sources/sistic.ts:505-510, apps/scraper/src/sources/nparks.ts:49-52, apps/scraper/src/sources/heritage.ts:233-242, apps/scraper/src/sources/gardens-by-the-bay.ts:134, apps/scraper/src/sources/esplanade.ts:186-191, apps/scraper/src/lib/abandoned-rows.ts:257-268
- evidence: `rg -n "replace\(/<\[\^>\]\+>/g" apps/scraper/src/sources` and the entity grep. Each copy decodes a different entity subset: sentosa 6 named, sports-hub 8, stb 5, onepa 7, mandai named plus all numeric, sistic only `&amp;` and `&nbsp;`. Some replace tags with a space, heritage and one mandai site with nothing, which joins words (checked: false for the mandai site, which turns block tags into spaces first. heritage is disabled). `lib/handlers/` has five more private `stripTags` and `decodeEntities` (other slice).
- target shape: `lib/html-utils.ts` exports `decodeEntities(s)` (named plus numeric, `&amp;` last, as mandai's version does) and `htmlToText(s)`. Sources call those.
- size: ~80 lines removed / 12 files
- risk: medium to high. This text feeds `categorizeEvent`, price regexes, `isScheduleText`, titles and descriptions. Decoding more entities changes categories and can change which DeepSeek cache key a text hits (the key is the text). MODIFY in the CLAUDE.md sense, so run the four-step audit per source. Pinned by `tests/sources/sentosa.test.ts`, `onepa.test.ts`, `mandai*.test.ts`, `stb.test.ts`.
- verdict: maybe. Start with the copies whose output provably does not change (`stripHtmlTags` callers), leave the rest until a per-source fixture diff shows no change.

### PIPE-11 SGT wall-clock strings and zone math by hand, beside `lib/sgt-time.ts`
- kind: parallel-implementation
- where: apps/scraper/src/sources/eventbrite.ts:137-164, apps/scraper/src/sources/eventbrite.ts:553-557, apps/scraper/src/sources/eventbrite.ts:642-699, apps/scraper/src/sources/sistic.ts:614-618, apps/scraper/src/sources/sistic.ts:829-830, apps/scraper/src/sources/sistic.ts:855-870, apps/scraper/src/sources/nparks.ts:276-299, apps/scraper/src/sources/sports-hub.ts:664-906, apps/scraper/src/sources/national-gallery.ts:179, apps/scraper/src/sources/national-gallery.ts:231-240, apps/scraper/src/sources/national-gallery.ts:270, apps/scraper/src/sources/sistic.ts:730-739, apps/scraper/src/sources/heritage.ts:148-153, apps/scraper/src/lib/zero-streaks.ts:37-39, apps/scraper/src/lib/zero-streaks.ts:122, apps/scraper/src/lib/health-history.ts:175-177, apps/scraper/src/scripts/latest-run-audit.ts:50-58 (frozen, not edited)
- evidence: `rg -c '\+08:00\`' apps/scraper/src/sources/*.ts` sums to 36 template literals. eventbrite's `toISOTimestamp` converts other zones with `Intl.DateTimeFormat.formatToParts`. sistic.ts:831 uses `toLocaleDateString("en-CA", {timeZone})`. zero-streaks and heritage add `8 * 3600 * 1000`. natgallery (national-gallery.ts:179, :270) and sistic (sistic.ts:738) compute `(getUTCHours() + 8) % 24`. CLAUDE.md says SGT and UTC arithmetic goes through `lib/sgt-time.ts` and never through manual `+8h` or `Intl`. zero-streaks and health-history each define a private `sgtDay`, one by offset and one by Luxon. `lib/sgt-time.ts:88` already exports `sgtDate(iso)` (added by the fix for #117, PR #222), which the occurrence fallback dates use. B16a checked the manual `+8h` against Asia/Singapore every 15 minutes over 2025 to 2027 and found 0 differences, so it is not a defect. The hand-written SGT math in `lib/` is DATE-05's. For the sources sites, this finding governs.
- target shape: add `sgtWallClockIso(date, time)` to `lib/sgt-time.ts` and use `DateTime.fromISO(s, {zone})` for eventbrite's foreign zones. Replace the two `sgtDay` copies with the existing `sgtDate`.
- size: ~50 lines removed / 8 files (not counting the frozen latest-run-audit.ts)
- risk: medium. Output shape matters. Some sites keep the `+08:00` literal, others call `toISOString()` and store `Z`. sports-hub.ts:512-553 documents that an SGT-midnight sentinel depends on the literal shape. A helper must return the same string each site returns today. sports-hub's `cardToEvent` (sports-hub.ts:224-241) stores a date-only card as UTC midnight. That is #183, and its fix, PR #233, is not merged yet; it turns those three sites into `+08:00` literals. Leave the sports-hub sites until #183 lands. Pinned by `tests/sources/eventbrite.test.ts` (toISOTimestamp cases), `sports-hub.test.ts`, `nparks.test.ts`, `tests/lib/zero-streaks.test.ts`, `tests/lib/health-history.test.ts`.
- verdict: maybe. Do the two `sgtDay` copies and eventbrite's `Intl` converter first (P3, group 3b). Leave the literal-suffix sites until a test per site pins its output shape.

### PIPE-12 Twelve-hour clock conversion written six times in sources
- kind: parallel-implementation
- where: apps/scraper/src/sources/nparks.ts:256-270, apps/scraper/src/sources/nparks.ts:285-299, apps/scraper/src/sources/sports-hub.ts:817-836, apps/scraper/src/sources/sports-hub.ts:838-864, apps/scraper/src/sources/sports-hub.ts:866-894, apps/scraper/src/sources/sports-hub.ts:896-910
- evidence: `rg -n '!== 12\) \w+ \+= 12' apps/scraper/src` finds 16 sites in apps/scraper/src, 6 in sources. `lib/date-utils.ts:92` already exports `parseTimeToHHMM`. nparks adds a 24-hour guard (`if (h <= 12)`) and clamps hours above 23. sports-hub does neither. The guards differ on purpose (nparks saw "18:00PM" and "30:00PM").
- target shape: the time regexes and conversions move into `lib/handlers/nparks.ts` and `lib/handlers/sportshub.ts` (or `sportshub-dates-panel.ts`) as named functions, each keeping its own guard. A shared `to24h(h, meridiem)` helper is optional.
- size: ~40 lines removed / 4 files
- risk: medium. These are parsers, so the move is MODIFY under CLAUDE.md. Keep the guards per source. Pinned by `tests/sources/nparks.test.ts`, `nparks-fixture.test.ts`, `sports-hub.test.ts`, `sports-hub-fixture.test.ts`.
- verdict: covered by SSRC-03 (sports-hub) and SSRC-10 (nparks), not done on its own. DATE-07 lists the same six sites and defers to this finding for them.

### PIPE-13 Five unreferenced one-off scripts and an uncalled partition helper
- kind: dead-code
- where: apps/scraper/src/scripts/audit-dates.ts:1-56, apps/scraper/src/scripts/audit-rules.ts:1-446, apps/scraper/src/scripts/backfill-eventbrite-images.ts:1-92, apps/scraper/src/scripts/export-events.ts:1-45, apps/scraper/src/scripts/latest-run-audit.ts:1-165, apps/scraper/src/lib/partition.ts:1-28, apps/scraper/src/audit.ts:17, apps/scraper/src/audit.ts:24
- evidence: knip lists all six `src/scripts` files as unimported. `rg` over `package.json`, `.agents`, `.claude`, `.github`, `workers` and `docs/*.md` finds only `delete-all-events.ts`, which the `sg-today-reset-db` skill runs, so that one stays. The other five were last changed between 2026-04-13 and 2026-04-30. audit-rules.ts calls DeepSeek and is mentioned only in a comment at `lib/deepseek.ts:609` and in `docs/superpowers/` plans. `partitionSources` is imported and re-exported by audit.ts but `grep -c "partitionSources(" apps/scraper/src/audit.ts` gives 0. Its only caller is `tests/audit.test.ts`. jscpd's internal clone in audit-rules.ts:299-312 = 365-378 goes with it.
- target shape: delete the five scripts, `lib/partition.ts`, its test block, and the two audit.ts lines. Update the `lib/deepseek.ts:609` comment.
- size: ~830 lines removed / 9 files
- risk: low. No production import. The event-audit skill describes manual partitioning in prose, not this function.
- verdict: P8 decides. audit-rules.ts holds real logic, so ask about it on its own.

### PIPE-14 Three source files hold most of the parsing the pipeline claims lives in `lib/`
- kind: oversized-file
- where: apps/scraper/src/sources/sports-hub.ts:366-1068, apps/scraper/src/sources/sistic.ts:412-729, apps/scraper/src/sources/eventbrite.ts:289-781, apps/scraper/src/lib/email.ts:1-2746
- evidence: `scrapeSportsHub` is one 703-line function holding two listing paths, detail-page date correction, a JSON-LD reader, an Event Time panel reader, four prose time strategies and on-sale extraction. sistic's `fetchDetailTime` is about 310 lines of schedule classification and DeepSeek. `scrapeEventbrite` is about 490 lines including a month-name table and a title date-range regex. CLAUDE.md says "scrapers are thin (fetch only) and all date/time parsing lives in `lib/`". Only activesg, nlb, onepa and reddit fit that. `lib/email.ts` is 2,746 lines mixing health classification (`classifyHealth`, 948), text rendering and HTML rendering (`renderHtml`, 2391).
- target shape: move each source's parsers to `lib/handlers/<source>-*.ts` as pure functions with fixtures, leaving the source with fetch, call parser, return. Split email.ts into health classification, text render and HTML render files. Delete nothing in this step.
- size: ~0 lines removed, ~1,500 moved / 8 files
- risk: medium. Moves only, but each moved parser needs its tests re-pointed. MODIFY rules apply if anything is rewritten on the way.
- verdict: covered and replaced by #155 (SSRC-03 to SSRC-08, SSRC-10) together with SRUN-01 and SRUN-02 in #157.

### PIPE-15 Five ways to retire a row the listing stopped showing, with three different end states
- kind: parallel-implementation
- where: apps/scraper/src/sources/sentosa.ts:54-81, apps/scraper/src/lib/abandoned-rows.ts:212-246, apps/scraper/src/lib/cleanup-eventbrite.ts:63-144, apps/scraper/src/lib/cleanup-eventbrite.ts:147-168, apps/scraper/src/sources/sistic.ts:1274-1313, apps/scraper/src/lib/ended-rows.ts:134-172
- evidence: sentosa sets unseen past rows to `status: "inactive"` with a minimum-healthy guard. `retireAbandonedRows` sets paired unseen future rows to `"cancelled"`. `pruneCancelledEventbriteEvents` sets 404 rows to `"cancelled"`. `purgePastEventbriteEvents` deletes (ToS). sistic sets no status: it writes an ended listing entry only when the stored row still shows as ongoing and the listing's own `end_date` has also passed, so that row's `end_time` moves into the past (the fix for #127, PR #227), and records a structure warning when the two disagree. The seen-set-versus-stored-rows comparison is written twice (sentosa and `findAbandonedRows`) with different guards. The `loadUnendedRowIds` that sistic uses is the same kind of query run the other way: it takes this run's ended ids and asks which stored rows still show.
- target shape: sentosa's sweep becomes a call to a shared "unseen rows" query in `abandoned-rows.ts` with a time-window parameter, sharing the empty-listing guard. One documented status for "gone upstream".
- size: ~25 lines removed / 3 files
- risk: medium. Changing sentosa from `inactive` to `cancelled` changes admin views. eventbrite deletion is a ToS rule and stays. sistic's condition for writing back an ended entry stays as it is. Pinned by `tests/sources/sentosa.test.ts`, `tests/lib/abandoned-rows*.test.ts`, `tests/lib/ended-rows.test.ts`, `tests/sources/sistic.test.ts`.
- verdict: maybe. Needs an owner decision on the status values first.

### PIPE-16 `audit.ts` runs a validation path production deleted
- kind: other
- where: apps/scraper/src/audit.ts:61-151, apps/scraper/src/lib/validator.ts:1-81, apps/scraper/src/audit.ts:211-230, apps/scraper/src/index.ts:55-95
- evidence: audit.ts's header says it mirrors production, but `runValidationAndAutoFix` pages through every row to check (the fix for #125, PR #225), re-checks them with `validateExtraction` and calls `processAutoFix`, the post-scrape path that index.ts:27-38 says was removed in favour of inline autofix. `validateExtraction` has no other caller (`rg -l validateExtraction apps/scraper/src`). Its placeholder test reads `raw_date_text`: an SGT midnight is a lost time only when the text names another time, and a UTC midnight (08:00 SGT) is a placeholder unless the text names 08:00 (the fix for #128, PR #226). `docs/data-pipeline.md` §2 step 6 says inline autofix does not go through `validateExtraction`, which gates only the audit's validation pass. audit.ts and index.ts each parse `--source` differently.
- target shape: the audit calls the same steps production runs (inline autofix already ran during its scrape) and drops `runValidationAndAutoFix` and `validator.ts`. Or the doc states that the audit adds an extra pass on purpose. Share one `--source` parser.
- size: ~170 lines removed / 4 files
- risk: medium. The local audit's DeepSeek spend and output change. `tests/audit.test.ts`, `tests/ci-audit-gate.test.ts`, `tests/audit-validation-paging.test.ts` and `tests/lib/validator.test.ts` pin parts of it.
- verdict: maybe. Owner decides whether the extra pass is wanted.

### PIPE-17 dedup re-implements `stripVenueSuffix`
- kind: exact-clone
- where: apps/scraper/src/dedup.ts:201-206, apps/scraper/src/lib/dedup-utils.ts:25-30
- evidence: the inline `stripVenue` is `stripVenueSuffix(t).toLowerCase()` with identical regexes. A dedup failure turns the job red: a read error throws (dedup.ts:126, the fix for #78, PR #176), and a failed write finishes the other batches and then throws the combined error (dedup.ts:295-297, the fix for #129, PR #216), so `runScrapeThenDedup` sets `dedupFailed` and the job exits 1.
- target shape: call `stripVenueSuffix`.
- size: ~6 lines removed / 1 file
- risk: low. Pinned by `tests/dedup.test.ts`, `tests/dedup-pagination.test.ts`, `tests/lib/dedup-utils.test.ts`.
- verdict: do (P3, group 3g).

### PIPE-18 meetup strips a field `upsertEvents` already strips
- kind: dead-code
- where: apps/scraper/src/sources/meetup.ts:329-334, apps/scraper/src/lib/upsert.ts:53-69
- evidence: the loop deletes `_meetupOnline` because "upsertEvents only strips _pendingOccurrences". `toEventInsert` now drops every `_`-prefixed key (upsert.ts:58), so the comment is stale and the loop does nothing.
- target shape: delete the loop and fix the comment at meetup.ts:190-192.
- size: ~6 lines removed / 1 file
- risk: low. Pinned by `tests/sources/meetup.test.ts` and `tests/lib/upsert.test.ts`.
- verdict: P8 decides.

### PIPE-19 The same free-admission regex pasted three times
- kind: repeated-config
- where: apps/scraper/src/sources/gardens-by-the-bay.ts:224, apps/scraper/src/sources/esplanade.ts:206, apps/scraper/src/sources/esplanade.ts:283
- evidence: all three are `/\bfree\b|\bcomplimentary\b|\bno charge\b/i`. Four more variants are tuned per source (stb.ts:48, sentosa.ts:28, national-gallery.ts:66, stb.ts:729) and `lib/handlers/_price-base.ts:56` holds a fifth.
- target shape: one exported constant for the three identical copies. Leave the tuned ones.
- size: ~3 lines / 2 files
- risk: low.
- verdict: maybe, in P7. Small.

### PIPE-20 Chunked `.in()` reads and writes by id are written three times, each with its own chunk constant
- kind: near-clone
- where: apps/scraper/src/lib/upsert.ts:82 and 136-145 (`STORED_ROW_READ_CHUNK = 50`, the stored-row read), apps/scraper/src/lib/ended-rows.ts:116 and 158-172 (`ID_CHUNK = 50`, `readUnendedRowIds`), apps/scraper/src/dedup.ts:305-320 (`CHUNK = 100` inside `writeStatus`)
- evidence: All three are `for (let i = 0; i < ids.length; i += CHUNK)` around `.in(col, ids.slice(i, i + CHUNK))`, for one reason: the id list travels in the request URL, a few hundred ids exceed the URL length limit, and one answer must stay under PostgREST's 1000-row cap. The comment at ended-rows.ts:115 says "chunked like upsert.ts's stored-row read". Each handles an error differently: upsert throws `UpsertEventsError`, ended-rows throws `Error`, dedup collects the error text, writes the remaining batches and returns the list. `rg 'STORED_ROW_READ_CHUNK|ID_CHUNK'` finds only these sites.
- target shape: Add `inChunks<T>(ids, size, run: (chunk) => Promise<T>): Promise<T[]>` to `@sg-today/supabase-client`, beside the count-driven `fetchAllPages` (PWD-01 adds that package to the scraper's dependencies). It only slices and runs the chunks in order. What to do on an error stays with the caller: upsert and ended-rows throw inside the callback, dedup returns the error text from it. The chunk size becomes one commented constant, and dedup keeps its 100. `loadStoredStartTimes` in SSRC-07 then uses it and does not become a fourth copy.
- size: about 15 lines added, about 20 removed / 4 files
- risk: low. The number of requests, the ids in each request and the error behavior all stay the same. Pinned by `tests/lib/upsert.test.ts:317-360` (a 964-row read in chunks, and a throw when the second chunk fails), `tests/lib/ended-rows.test.ts:250-256` (chunks of 50, 50, 20) and `tests/dedup.test.ts:1104` (batches of 100).
- depends on: PWD-01 (the scraper depends on `@sg-today/supabase-client` first).
- verdict: do (3a in P3).

### PIPE-21 The Eventbrite cleanup sweep is a fourth hand-written "collect failures, then `recordSweepFailures`"
- kind: near-clone
- where: apps/scraper/src/lib/cleanup-eventbrite.ts:87-124, beside apps/scraper/src/sources/luma.ts:401-442, apps/scraper/src/sources/meetup.ts:229-286 and apps/scraper/src/sources/stb.ts:577-667
- evidence: All four declare `failed: Array<Omit<FetchFailure, "count">>`, count the requests they made (`requested`, `fetched`, `scanned`, `toRead.length`), push one entry per refused or failed request, and end with `recordSweepFailures(failed, <denominator>)`. The denominator decides whether the digest escalates (any 403, or more than 10% of the requests), so a copy that counts the wrong thing escalates wrongly. The three detail-page loops are PIPE-07. The cleanup sweep cannot use PIPE-07's JSON-LD helper: it sends `HEAD` and branches on the status (404 cancels the row).
- target shape: A small recorder in `lib/fetch-failure-stats.ts`: `const sweep = startSweep(source)`, then `sweep.requested()`, `sweep.failed(url, statusOrError)` and `sweep.finish()`, which calls `recordSweepFailures` with its own count. PIPE-07's detail-page helper and the cleanup sweep both use it, so the denominator is counted in one place. The `ctx.sweep` in SSRC-01 wraps the same recorder.
- size: about 20 lines added, about 25 removed / 5 files
- risk: low. The failures recorded and the denominator must be identical per site. Pinned by `tests/lib/cleanup-eventbrite.test.ts` and the sweep-failure tests of luma, meetup and visitsg, which assert what reaches the digest.
- verdict: maybe (3f in P3). Do it together with PIPE-07 or not at all: on its own it only moves four lines per site.

## Not duplication

- `ALL_SOURCES` (lib/orchestrator.ts:259) and `SCHEDULES` (lib/scraper-schedule.ts:85): `apps/web` imports the schedule and must not pull in scraper code. A test pins them together.
- The four `slugFromUrl` functions (html-utils.ts:16, esplanade.ts:69, national-gallery.ts:82, gardens-by-the-bay.ts:57): each defines a source's `source_id`. Unifying them changes identities, which orphans every row (see `docs/data-pipeline.md` §5).
- Pagination loops per source (offset, page number, continuation cursor, month windows, GraphQL cursor): the protocols differ. A generic paginator would hide that and remove little.
- The "extractDateTime, else applyDateAutoFix" call in nparks, gbtb, sports-hub and sistic: each acceptance predicate is the per-source content (nparks' midnight guard, sistic's `pipelineUsable`).
- `fetch-failure-stats.ts` and `structure-warnings.ts`: same aggregate-and-drain shape in about 30 lines each, but different keys and fields. A generic aggregator adds a type parameter and removes nothing a reader needs.
- `runScrapers` (orchestrator.ts:294) and `runAuditScrapers` (audit.ts:53): the audit deliberately skips the digest, purge and buffer drains.
- Source-tuned free regexes (stb, sentosa, natgallery): different phrasings came from different audits.
- `heritage.ts` kept while disabled: the comment in orchestrator.ts:277-283 records that the parsers work from an SG IP.

## Could not check

- `lib/persist-occurrences.ts`, `lib/inline-autofix.ts`, `lib/on-sale-state.ts`, `lib/category-keyword-cache.ts`, `lib/jsonld-extractor.ts` and `lib/parse-step-mode.ts` belong to other slices. I read only the parts named above.
- `lib/email.ts` lines 1-1700 beyond the function list and `sendScrapeDigest`. I did not compare its text and HTML renderers line by line.
- `sistic.ts` lines 130-200, 640-690 and 1005-1180 and `sports-hub.ts` lines 132-360 and 600-740 were skimmed by outline, not read line by line.
- `lib/audit-db.ts` callers outside `audit.ts` (skills and `apps/scraper/scripts/`).
- Resend is called directly in six places across apps and workers (`rg -l api.resend.com`). That crosses slices and is not counted here.
- No test was run. Every claim comes from reading code, `rg`, jscpd and knip.
