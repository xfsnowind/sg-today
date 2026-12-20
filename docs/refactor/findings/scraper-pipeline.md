# Findings: scraper pipeline

Slice: `apps/scraper/src/{index,runner,dedup,audit}.ts`, `src/sources/*.ts` (17 files), `src/scripts/*.ts` (6 files), and 26 files in `src/lib/` (run plumbing, upsert, health reporting, fetch and text helpers). jscpd finds 8 clones (167 lines) in this slice. Most duplication here is the same job written in different words, so most entries below come from reading.

### PIPE-01 Fetch-and-record is written seven times, and seven sources still swallow listing failures
- kind: parallel-implementation
- where: apps/scraper/src/sources/heritage.ts:70-92, apps/scraper/src/sources/esplanade.ts:79-101, apps/scraper/src/sources/national-gallery.ts:96-113, apps/scraper/src/sources/luma.ts:243-260, apps/scraper/src/sources/onepa.ts:128-178, apps/scraper/src/sources/sistic.ts:338-355, apps/scraper/src/sources/sistic.ts:956-981, apps/scraper/src/sources/sports-hub.ts:555-567. Swallowing sites: apps/scraper/src/sources/nlb.ts:59-95, apps/scraper/src/sources/gardens-by-the-bay.ts:73-88, apps/scraper/src/sources/sentosa.ts:148-183, apps/scraper/src/sources/stb.ts:164-175, apps/scraper/src/sources/nparks.ts:316-323, apps/scraper/src/sources/mandai.ts:304-321 (403/429 only) (the sports-hub listing is #118 and mandai is #119, both reproduced), apps/scraper/src/sources/sports-hub.ts:368-385 (listing) (#118)
- evidence: each recording copy is `try { politeFetch } if (!res.ok) { recordFetchFailure({source,url,status}); return null } catch { recordFetchFailure({source,url,error}); return null }`. `rg -l "recordFetchFailure\(" apps/scraper/src/sources` lists 7 files, and only 6 of them are enabled. eventbrite and meetup throw on a bad listing, which `runScraper` records. The seven swallowing sites listed above log to the console and return 0 or `break`. That is the exact "bare catch" shape CLAUDE.md rule 2 forbids. mandai turns a 403/429 into a quiet `{found: 0}`, the same CloudFront failure heritage hid for 41 days. sportshub records detail-page failures but not the listing fetch. Of the seven swallowing sites, five are #71 (reproduced): gbtb, nlb, nparks, visitsg and sentosa. The sports-hub listing and mandai's 403/429 are in no issue. `docs/scraper-workflow.md` §4.1 (adding a source) never mentions `recordFetchFailure`, so nothing tells the next author to call it.
- target shape: one `fetchRecorded(source, url, opts): Promise<Response | null>` (plus a `fetchTextRecorded` that returns the body) in `lib/fetch.ts`, wrapping `politeFetch`. It lands on its own in P3, and SSRC-01 later wraps it in `ctx.fetchText` / `ctx.fetchJson`. The seven local copies call it and are deleted. Moving the swallowing sources onto it is the fix for #71. It lands first on its own `fix/71` branch. This finding does not change behavior. Once #71 is in and the sports-hub listing and mandai have a decision, a guard test can assert no `sources/*.ts` imports `politeFetch` directly.
- size: ~120 lines removed / 15 files
- risk: medium. The seven recording copies keep their output when they move onto the helper. Routing the swallowing sources through it adds digest lines, and that is the fix for #71, not part of this finding. mandai's 403/429 is #119 and the sports-hub listing is #118. Recording them is each issue's fix, not part of this finding. Pinned by `tests/lib/fetch-failure-stats.test.ts`, `tests/lib/sistic-fetch-telemetry.test.ts`, `tests/lib/sports-hub-fetch-telemetry.test.ts`, and the onepa, luma and national-gallery source tests.
- verdict: do (P3, group 3f). It removes the seven copies and changes no source's failure behaviour. The swallowing sites are #71.

### PIPE-02 The recurring-occurrence block is pasted into six sources
- kind: near-clone
- where: apps/scraper/src/sources/eventbrite.ts:734-766, apps/scraper/src/sources/meetup.ts:310-342, apps/scraper/src/sources/luma.ts:447-479, apps/scraper/src/sources/esplanade.ts:383-413, apps/scraper/src/sources/sports-hub.ts:998-1037, apps/scraper/src/sources/gardens-by-the-bay.ts:258-316
- evidence: jscpd clones eventbrite.ts:732-773 = meetup.ts:308-349 (42 lines), luma.ts:449-476 = meetup.ts:311-339, esplanade.ts:384-417 = meetup.ts, gardens-by-the-bay.ts:259-275 = meetup.ts:311-327. Each runs `shouldGenerateOccurrences` then `parseOccurrenceText` then `generateOccurrences` with the same fallbacks. sports-hub differs only in computing the UTC date through Luxon (`fromISO(x).toUTC().toFormat("yyyy-MM-dd")`), which equals the others' `new Date(x).toISOString().slice(0, 10)`. gbtb is a real variant: it also fires on `parsed.startTime` alone and defaults to all seven weekdays unless the text says "every".
- target shape: DATE-02 governs (`buildPendingOccurrences(event, parsed)` in `lib/occurrence-generator.ts`). This finding adds only the jscpd evidence above and the note that sports-hub's Luxon date equals the others' result.
- size: see DATE-02
- risk: medium. Occurrence rows are the only way a recurring event renders. The helper must keep the UTC-date fallback byte for byte, which is itself a latent off-by-one for early-morning SGT starts (#117, reproduced). This finding does not fix it. Pinned by `tests/sources/eventbrite.test.ts`, `meetup.test.ts`, `gbtb.test.ts`, `sports-hub.test.ts`, `luma.test.ts`, `esplanade.test.ts`, and `tests/lib/occurrence-generator.test.ts`.
- verdict: do, as part of DATE-02 (P4, group 4a).

### PIPE-03 Every source re-implements the post-parse tail, and the tail is an unwritten contract
- kind: parallel-implementation
- where: apps/scraper/src/sources/eventbrite.ts:770-775, apps/scraper/src/sources/meetup.ts:346-351, apps/scraper/src/sources/luma.ts:481-486, apps/scraper/src/sources/esplanade.ts:374-422, apps/scraper/src/sources/national-gallery.ts:337-353, apps/scraper/src/sources/sports-hub.ts:1040-1053, apps/scraper/src/sources/sistic.ts:1243-1249, apps/scraper/src/sources/mandai.ts:398-410, apps/scraper/src/sources/gardens-by-the-bay.ts:318-324, apps/scraper/src/sources/nlb.ts:195-200, apps/scraper/src/sources/onepa.ts:255-258, apps/scraper/src/sources/nparks.ts:449-450, apps/scraper/src/sources/stb.ts:239-240, apps/scraper/src/sources/sentosa.ts:448-467, apps/scraper/src/runner.ts:36-65
- evidence: each source ends with `if (x.length === 0) return {0,0,0}`, `upsertEvents(x)`, maybe `persistPendingOccurrences(source, x)`, maybe `reportAbandonedRows`, and `return {found: x.length, created, updated}`. `persistPendingOccurrences` appears in 10 source files. nlb, onepa, nparks, stb and sentosa skip it. That is safe today only because none of them sets `is_recurring`. The first one that does loses its occurrences without an error. `reportAbandonedRows` is called by sportshub alone (`rg -n reportAbandonedRows apps/scraper/src/sources`), while CLAUDE.md rule 4 says it is "wired at the end of each source's scrape". esplanade and natgallery dedup by `source_id` before `upsertEvents`, which dedups again (upsert.ts:80-85).
- target shape: a source returns `ScraperEvent[]` (plus optional `seenIds` when its listing is complete) and `runScraper` owns upsert, occurrence persistence and the abandoned-row check. A `listing: "complete" | "partial"` field on each `ALL_SOURCES` entry decides whether the abandoned check runs, so the policy lives in one table. That is the literal reading of "scrapers are thin (fetch only)".
- size: ~70 lines removed / 17 sources + runner.ts + orchestrator.ts
- risk: medium. `found` counts on `scraper_runs` must stay the pre-dedup or post-dedup number each source reports today, or zero-streak and digest numbers shift. Turning on abandoned-row reports for more sources ADDS digest warnings. This is the fix for #75. It lands first on its own `fix/75` branch. This finding does not change behavior. Only enable it for sources whose listing is never truncated (not esplanade, luma, eventbrite or meetup, which cap pages). Pinned by `tests/runner.test.ts`, `tests/lib/orchestrator.test.ts`, `tests/lib/persist-occurrences*.test.ts`, `tests/lib/abandoned-rows.test.ts`, and every source test that mocks `upsertEvents`.
- verdict: SSRC-01 (P4, group 4a) builds on this finding and replaces it. The CLAUDE.md sentence about `reportAbandonedRows` and the abandoned-row check for the other sources are #75.

### PIPE-04 Hand-rolled chunked `Promise.allSettled` loops beside `mapWithConcurrency`
- kind: parallel-implementation
- where: apps/scraper/src/sources/esplanade.ts:304-326, apps/scraper/src/sources/national-gallery.ts:115-124, apps/scraper/src/sources/gardens-by-the-bay.ts:230-256, apps/scraper/src/sources/nparks.ts:411-445, apps/scraper/src/sources/sports-hub.ts:549-900, apps/scraper/src/sources/sports-hub.ts:1083-1100, apps/scraper/src/sources/eventbrite.ts:427-437, apps/scraper/src/sources/eventbrite.ts:452-475, apps/scraper/src/sources/sistic.ts:779-800, apps/scraper/src/lib/cleanup-eventbrite.ts:51-75
- evidence: `rg -n "i \+= [A-Z_0-9]+\)" apps/scraper/src` finds each `for (i = 0; i < n; i += BATCH) { await Promise.allSettled(batch.map(...)) }`. Each batch waits for its slowest member, so one 15 s timeout idles four lanes. `lib/map-with-concurrency.ts` already solves this with a shared cursor and returns errors instead of throwing. nparks' comment says it copied sportshub's loop "rather than hoisting to a shared helper".
- target shape: every site calls `mapWithConcurrency(items, N, worker)`. Where the result is unused the call is a one-line replacement.
- size: ~60 lines removed / 9 files
- risk: low. Request concurrency stays at N. Order of side effects within a batch is already unordered. Pinned by `tests/lib/map-with-concurrency.test.ts` and the source tests, which mock `politeFetch` and do not depend on batch boundaries.
- verdict: do.

### PIPE-05 Count-driven paged reads, one shared helper unused, and a broken stride still in audit and scripts
- kind: near-clone
- where: apps/scraper/src/dedup.ts:119-138, apps/scraper/src/lib/abandoned-rows.ts:119-146, apps/scraper/src/lib/ended-rows.ts:90-110, apps/scraper/src/audit.ts:139-162, apps/scraper/src/scripts/export-events.ts:14-30 (frozen, not edited), apps/scraper/src/scripts/audit-dates.ts:3-20 (frozen, not edited), packages/supabase-client/src/events.ts:140-158
- evidence: dedup, abandoned-rows and ended-rows each advance by rows received and stop on `count`, each with its own copy of the "445 of 1,445" comment. PCD-06 lists two more in `on-sale-state.ts` and `category-keyword-cache.ts`. `packages/supabase-client` already exports `fetchAllPages` with the same semantics, but `apps/scraper/package.json` does not depend on that package. audit.ts:161-162 still uses `data.length < PAGE_SIZE` and `offset += PAGE_SIZE`, the heuristic every other copy's comment calls a bug. B9 checked this and it is not a defect: the page size 1000 equals `max_rows` 1000 (`supabase/config.toml:18`), so it does not under-read today. B9 also found that this query has no `order`, so offset paging is unstable. Both points go to PWD-01. audit.ts:72-82 (`runValidationAndAutoFix`) reads with no range at all, so it clamps at 1000 rows (#125, confirmed by reading).
- target shape: move `fetchAllPages` to a package the scraper can import (or add the dependency) and call it from the four live scraper sites (dedup, abandoned-rows, ended-rows, audit.ts). Fix audit.ts's stride in the same change. The two frozen scripts stay as they are.
- size: ~50 lines removed / 5 files (4 call sites plus `apps/scraper/package.json`)
- risk: low. Pinned by `tests/dedup-pagination.test.ts`, `tests/lib/ended-rows.test.ts`, `tests/lib/abandoned-rows.test.ts`, `tests/lib/category-keyword-cache-pagination.test.ts`.
- verdict: do (P3, group 3a). PCD-06 covers the same pagers and defers to this finding.

### PIPE-06 visitsg and mandai carry an exact copy of the price-pattern fallback
- kind: exact-clone
- where: apps/scraper/src/sources/stb.ts:256-284, apps/scraper/src/sources/mandai.ts:31-59
- evidence: jscpd clone mandai.ts:31-40 = stb.ts:256-265. Reading the rest, the two functions differ only in the source literal (`"visitsg"` vs `"mandai"`). mandai's docstring says it is "mirroring `enrichPriceFromPatterns` in `stb.ts`".
- target shape: one `enrichPriceFromPatterns(source, events)` next to `tryPricePatterns` in `lib/price-runner.ts`. Both sources call it.
- size: ~28 lines removed / 3 files
- risk: low. Pure move. Pinned by `tests/sources/stb-price-fallback.test.ts` and `tests/sources/mandai-price-fallback.test.ts`.
- verdict: do.

### PIPE-07 Three detail-page JSON-LD override loops
- kind: near-clone
- where: apps/scraper/src/sources/luma.ts:385-420, apps/scraper/src/sources/meetup.ts:216-286, apps/scraper/src/sources/stb.ts:521-620
- evidence: luma's `enrichFromDetailJsonLd` and meetup's `enrichOnlineEventTimezones` are the same loop: cap N fetches, raw `fetch` with `AbortSignal.timeout`, `extractEventJsonLd`, override `start_time` and `end_time` when the delta passes a minute threshold, swallow every failure. They differ in the cap, the threshold, and meetup's `_meetupOnline` filter. stb's venue loop shares the fetch-and-parse half. None of the three records a fetch failure (#126, reproduced).
- target shape: one `overrideFromDetailJsonLd(source, events, {limit, thresholdMin, filter})` in `lib/`. It uses PIPE-01's recorded fetch. stb keeps its price half and calls the shared fetch-and-parse step.
- size: ~45 lines removed / 3 files
- risk: low for luma and meetup (same algorithm). Recording failures adds digest lines: an intentional new signal that changes no existing output. One commit of its own, and the PR description lists the new lines. Pinned by `tests/sources/luma.test.ts` and `tests/sources/meetup.test.ts`, which pass a `fetchFn` stub, so keep that parameter.
- verdict: do for luma and meetup. maybe for stb.

### PIPE-08 Sources re-send the headers `politeFetch` already sets
- kind: repeated-config
- where: apps/scraper/src/sources/stb.ts:19-25, apps/scraper/src/sources/meetup.ts:33-37, apps/scraper/src/sources/heritage.ts:36-40, apps/scraper/src/sources/luma.ts:100-104, apps/scraper/src/sources/mandai.ts:61-65, apps/scraper/src/sources/sentosa.ts:86-90, apps/scraper/src/sources/nlb.ts:67-71, apps/scraper/src/sources/onepa.ts:130-131, apps/scraper/src/sources/onepa.ts:161-165, apps/scraper/src/sources/sports-hub.ts:371-375, apps/scraper/src/sources/sistic.ts:341-344, apps/scraper/src/sources/gardens-by-the-bay.ts:75-78, apps/scraper/src/sources/esplanade.ts:82, apps/scraper/src/sources/national-gallery.ts:98
- evidence: `rg -l SGTODAY_UA apps/scraper/src/sources | wc -l` gives 14. `politeFetch` (lib/fetch.ts:45-67) already sends `User-Agent`, `Accept-Language`, and an `Accept` chosen by `acceptHtml` or `acceptJson`. Six files define their own `BROWSER_HEADERS` constant with the same three keys. esplanade, natgallery and nparks also pass `signal: AbortSignal.timeout(...)` where `timeoutMs` exists.
- target shape: delete the six constants and the inline UA keys. Callers pass `acceptHtml: true` or `acceptJson: true` and `timeoutMs`. Sources that need a header politeFetch lacks (sentosa's APIM key, nparks' antiforgery header, onepa's bearer token) keep only that header.
- size: ~70 lines removed / 14 files
- risk: low to medium. The `Accept` string changes slightly for sources that sent `image/avif,image/webp`. A WAF could care. Verify one live fetch per source before merging, which needs the owner's go-ahead because it hits upstream.
- verdict: do.

### PIPE-09 eventbrite and sistic each carry their own DeepSeek cache-call-apply flow
- kind: parallel-implementation
- where: apps/scraper/src/sources/eventbrite.ts:478-725, apps/scraper/src/sources/sistic.ts:476-632, apps/scraper/src/lib/inline-autofix.ts:290-395
- evidence: all three read `getCachedDeepSeekDate`, classify with `classifyCachedDate`, skip on a cached no-date or below-bar answer, call `callDeepSeekWithFailure` with an `applyFloor`, build `answerToCache({floor: 0})`, and write `putCachedDeepSeekDate`. The cache-hit, below-bar and write branches are the same in eventbrite and sistic, each with its own copy of the comments about the 70-79 band. eventbrite's block alone is about 240 lines inside `scrapeEventbrite`.
- target shape: one `askDeepSeekDateCached({cacheKey, text, applyFloor, title})` in `lib/` that returns a tagged result (`cached-none`, `cached-below-bar`, `cached`, `fresh`, `failed`) and owns the cache write. eventbrite and sistic keep only their candidate selection and how they apply an answer.
- size: ~150 lines removed / 3 files
- risk: high. This is token spend. Cache keys (`"eventbrite"`, `"sistic"`, `occurrence:${source}`), floors and the "remember on both exits" rule must not move. Never verify it with live calls without asking first. Pinned by `tests/sources/eventbrite.test.ts`, `tests/sources/sistic.test.ts`, `tests/lib/occurrence-backstop-truncation.test.ts`, `tests/lib/inline-rule-learning-text.test.ts`.
- verdict: maybe. Do it together with SEXT-01 and PCD-05 or not at all.

### PIPE-10 HTML stripping and entity decoding written about fifteen ways
- kind: parallel-implementation
- where: apps/scraper/src/lib/html-utils.ts:1-7, apps/scraper/src/sources/sentosa.ts:135-146, apps/scraper/src/sources/sports-hub.ts:249-259, apps/scraper/src/sources/stb.ts:29-36, apps/scraper/src/sources/stb.ts:676-680, apps/scraper/src/sources/onepa.ts:73-91, apps/scraper/src/sources/mandai.ts:111-120, apps/scraper/src/sources/mandai.ts:359-363, apps/scraper/src/sources/sistic.ts:432-438, apps/scraper/src/sources/sistic.ts:447-452, apps/scraper/src/sources/sistic.ts:466-471, apps/scraper/src/sources/nparks.ts:46-49, apps/scraper/src/sources/heritage.ts:233-242, apps/scraper/src/sources/gardens-by-the-bay.ts:106, apps/scraper/src/sources/esplanade.ts:181-186, apps/scraper/src/lib/abandoned-rows.ts:223-234
- evidence: `rg -n "replace\(/<\[\^>\]\+>/g" apps/scraper/src/sources` and the entity grep. Each copy decodes a different entity subset: sentosa 6 named, sports-hub 8, stb 5, onepa 7, mandai named plus all numeric, sistic only `&amp;` and `&nbsp;`. Some replace tags with a space, heritage and one mandai site with nothing, which joins words (checked: false for the mandai site, which turns block tags into spaces first. heritage is disabled). `lib/handlers/` has five more private `stripTags` and `decodeEntities` (other slice).
- target shape: `lib/html-utils.ts` exports `decodeEntities(s)` (named plus numeric, `&amp;` last, as mandai's version does) and `htmlToText(s)`. Sources call those.
- size: ~80 lines removed / 12 files
- risk: medium to high. This text feeds `categorizeEvent`, price regexes, `isScheduleText`, titles and descriptions. Decoding more entities changes categories and can change which DeepSeek cache key a text hits (the key is the text). MODIFY in the CLAUDE.md sense, so run the four-step audit per source. Pinned by `tests/sources/sentosa.test.ts`, `onepa.test.ts`, `mandai*.test.ts`, `stb.test.ts`.
- verdict: maybe. Start with the copies whose output provably does not change (`stripHtmlTags` callers), leave the rest until a per-source fixture diff shows no change.

### PIPE-11 SGT wall-clock strings and zone math by hand, beside `lib/sgt-time.ts`
- kind: parallel-implementation
- where: apps/scraper/src/sources/eventbrite.ts:132-159, apps/scraper/src/sources/eventbrite.ts:548-552, apps/scraper/src/sources/eventbrite.ts:637-694, apps/scraper/src/sources/sistic.ts:575-579, apps/scraper/src/sources/sistic.ts:790-791, apps/scraper/src/sources/sistic.ts:816-831, apps/scraper/src/sources/nparks.ts:249-272, apps/scraper/src/sources/sports-hub.ts:644-886, apps/scraper/src/sources/national-gallery.ts:145, apps/scraper/src/sources/national-gallery.ts:196-205, apps/scraper/src/sources/national-gallery.ts:235, apps/scraper/src/sources/sistic.ts:691-700, apps/scraper/src/sources/heritage.ts:148-153, apps/scraper/src/lib/zero-streaks.ts:37-39, apps/scraper/src/lib/zero-streaks.ts:108, apps/scraper/src/lib/health-history.ts:132-134, apps/scraper/src/scripts/latest-run-audit.ts:50-58 (frozen, not edited)
- evidence: `rg -c '\+08:00\`' apps/scraper/src/sources/*.ts` sums to 36 template literals. eventbrite's `toISOTimestamp` converts other zones with `Intl.DateTimeFormat.formatToParts`. sistic.ts:792 uses `toLocaleDateString("en-CA", {timeZone})`. zero-streaks and heritage add `8 * 3600 * 1000`. natgallery (national-gallery.ts:145, :235) and sistic (sistic.ts:699) compute `(getUTCHours() + 8) % 24`. CLAUDE.md says SGT and UTC arithmetic goes through `lib/sgt-time.ts` and never through manual `+8h` or `Intl`. zero-streaks and health-history each define a private `sgtDay`, one by offset and one by Luxon. B16a checked the manual `+8h` against Asia/Singapore every 15 minutes over 2025 to 2027 and found 0 differences, so it is not a defect. zero-streaks reading only the newest 1000 `scraper_runs` rows is #85. The hand-written SGT math in `lib/` is DATE-05's. For the sources sites, this finding governs.
- target shape: add `sgtWallClockIso(date, time)` to `lib/sgt-time.ts` and use `DateTime.fromISO(s, {zone})` for eventbrite's foreign zones. Replace the two `sgtDay` copies with one export.
- size: ~50 lines removed / 8 files (not counting the frozen latest-run-audit.ts)
- risk: medium. Output shape matters. Some sites keep the `+08:00` literal, others call `toISOString()` and store `Z`. sports-hub.ts:492-533 documents that an SGT-midnight sentinel depends on the literal shape. A helper must return the same string each site returns today. Pinned by `tests/sources/eventbrite.test.ts` (toISOTimestamp cases), `sports-hub.test.ts`, `nparks.test.ts`, `tests/lib/zero-streaks.test.ts`, `tests/lib/health-history.test.ts`.
- verdict: maybe. Do the two `sgtDay` copies and eventbrite's `Intl` converter first (P3, group 3b). Leave the literal-suffix sites until a test per site pins its output shape.

### PIPE-12 Twelve-hour clock conversion written six times in sources
- kind: parallel-implementation
- where: apps/scraper/src/sources/nparks.ts:229-243, apps/scraper/src/sources/nparks.ts:258-272, apps/scraper/src/sources/sports-hub.ts:797-816, apps/scraper/src/sources/sports-hub.ts:818-844, apps/scraper/src/sources/sports-hub.ts:846-874, apps/scraper/src/sources/sports-hub.ts:876-890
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
- where: apps/scraper/src/sources/sports-hub.ts:360-1054, apps/scraper/src/sources/sistic.ts:373-690, apps/scraper/src/sources/eventbrite.ts:284-776, apps/scraper/src/lib/email.ts:1-2494
- evidence: `scrapeSportsHub` is one 695-line function holding two listing paths, detail-page date correction, a JSON-LD reader, an Event Time panel reader, four prose time strategies and on-sale extraction. sistic's `fetchDetailTime` is about 320 lines of schedule classification and DeepSeek. `scrapeEventbrite` is about 490 lines including a month-name table and a title date-range regex. CLAUDE.md says "scrapers are thin (fetch only) and all date/time parsing lives in `lib/`". Only activesg, nlb, onepa and reddit fit that. `lib/email.ts` is 2,494 lines mixing health classification (`classifyHealth`, 811), text rendering and HTML rendering (`renderHtml`, 2139).
- target shape: move each source's parsers to `lib/handlers/<source>-*.ts` as pure functions with fixtures, leaving the source with fetch, call parser, return. Split email.ts into health classification, text render and HTML render files. Delete nothing in this step.
- size: ~0 lines removed, ~1,500 moved / 8 files
- risk: medium. Moves only, but each moved parser needs its tests re-pointed. MODIFY rules apply if anything is rewritten on the way.
- verdict: covered and replaced by #155 (SSRC-03 to SSRC-08, SSRC-10) together with SRUN-01 and SRUN-02 in #157.

### PIPE-15 Five ways to retire a row the listing stopped showing, with three different end states
- kind: parallel-implementation
- where: apps/scraper/src/sources/sentosa.ts:52-79, apps/scraper/src/lib/abandoned-rows.ts:178-212, apps/scraper/src/lib/cleanup-eventbrite.ts:33-77, apps/scraper/src/lib/cleanup-eventbrite.ts:79-97, apps/scraper/src/sources/sistic.ts:1219-1227
- evidence: sentosa sets unseen past rows to `status: "inactive"` with a minimum-healthy guard. `retireAbandonedRows` sets paired unseen future rows to `"cancelled"`. `pruneCancelledEventbriteEvents` sets 404 rows to `"cancelled"`. `purgePastEventbriteEvents` deletes (ToS). sistic drops expired rows in memory before upsert, so they are never refreshed (#127, reproduced). The seen-set-versus-stored-rows comparison is written twice (sentosa and `findAbandonedRows`) with different guards.
- target shape: sentosa's sweep becomes a call to a shared "unseen rows" query in `abandoned-rows.ts` with a time-window parameter, sharing the empty-listing guard. One documented status for "gone upstream".
- size: ~25 lines removed / 3 files
- risk: medium. Changing sentosa from `inactive` to `cancelled` changes admin views. eventbrite deletion is a ToS rule and stays. Pinned by `tests/sources/sentosa.test.ts`, `tests/lib/abandoned-rows*.test.ts`.
- verdict: maybe. Needs an owner decision on the status values first.

### PIPE-16 `audit.ts` runs a validation path production deleted
- kind: other
- where: apps/scraper/src/audit.ts:60-123, apps/scraper/src/lib/validator.ts:1-39, apps/scraper/src/audit.ts:185-202, apps/scraper/src/index.ts:55-95
- evidence: audit.ts's header says it mirrors production, but `runValidationAndAutoFix` re-checks rows with `validateExtraction` and calls `processAutoFix`, the post-scrape path that index.ts:27-38 says was removed in favour of inline autofix. `validateExtraction` has no other caller (`rg -l validateExtraction apps/scraper/src`). Its midnight test is `getUTCHours() === 0`, which `packages/types/src/time.ts:4` calls wrong (#128, reproduced). `docs/data-pipeline.md` §2 step 6 says `applyDateAutoFix` runs for events failing `validateExtraction`, but `lib/inline-autofix.ts` does not import it. audit.ts and index.ts each parse `--source` differently.
- target shape: the audit calls the same steps production runs (inline autofix already ran during its scrape) and drops `runValidationAndAutoFix` and `validator.ts`. Or the doc states that the audit adds an extra pass on purpose. Share one `--source` parser.
- size: ~100 lines removed / 4 files
- risk: medium. The local audit's DeepSeek spend and output change. `tests/audit.test.ts` and `tests/ci-audit-gate.test.ts` pin parts of it.
- verdict: maybe. Owner decides whether the extra pass is wanted. Fix the doc sentence either way.

### PIPE-17 dedup re-implements `stripVenueSuffix` and cannot fail the job
- kind: exact-clone
- where: apps/scraper/src/dedup.ts:216-221, apps/scraper/src/lib/dedup-utils.ts:25-30, apps/scraper/src/dedup.ts:129-132, apps/scraper/src/dedup.ts:298-300
- evidence: the inline `stripVenue` is `stripVenueSuffix(t).toLowerCase()` with identical regexes. Separately, a failed page read logs and `return`s (#78, reproduced), and a failed duplicate update logs and continues (#129, reproduced). `runScrapeThenDedup` only sets `dedupFailed` on a throw, so a dedup that read nothing exits 0.
- target shape: call `stripVenueSuffix`. Throwing on the read error is the fix for #78. It lands first on its own `fix/78` branch. This finding does not change behavior.
- size: ~6 lines removed / 1 file
- risk: low. The throw belongs to #78. Pinned by `tests/dedup.test.ts`, `tests/dedup-pagination.test.ts`, `tests/lib/dedup-utils.test.ts`.
- verdict: do (P3, group 3g), the clone only.

### PIPE-18 meetup strips a field `upsertEvents` already strips
- kind: dead-code
- where: apps/scraper/src/sources/meetup.ts:303-308, apps/scraper/src/lib/upsert.ts:53-69
- evidence: the loop deletes `_meetupOnline` because "upsertEvents only strips _pendingOccurrences". `toEventInsert` now drops every `_`-prefixed key (upsert.ts:58), so the comment is stale and the loop does nothing.
- target shape: delete the loop and fix the comment at meetup.ts:184-186.
- size: ~6 lines removed / 1 file
- risk: low. Pinned by `tests/sources/meetup.test.ts` and `tests/lib/upsert.test.ts`.
- verdict: P8 decides.

### PIPE-19 The same free-admission regex pasted three times
- kind: repeated-config
- where: apps/scraper/src/sources/gardens-by-the-bay.ts:181, apps/scraper/src/sources/esplanade.ts:201, apps/scraper/src/sources/esplanade.ts:278
- evidence: all three are `/\bfree\b|\bcomplimentary\b|\bno charge\b/i`. Four more variants are tuned per source (stb.ts:41, sentosa.ts:26, national-gallery.ts:62, stb.ts:671) and `lib/handlers/_price-base.ts:56` holds a fifth.
- target shape: one exported constant for the three identical copies. Leave the tuned ones.
- size: ~3 lines / 2 files
- risk: low.
- verdict: maybe, in P7. Small.

## Not duplication

- `ALL_SOURCES` (lib/orchestrator.ts:232) and `SCHEDULES` (lib/scraper-schedule.ts:85): `apps/web` imports the schedule and must not pull in scraper code. A test pins them together.
- The four `slugFromUrl` functions (html-utils.ts:16, esplanade.ts:64, national-gallery.ts:78, gardens-by-the-bay.ts:52): each defines a source's `source_id`. Unifying them changes identities, which orphans every row (see `docs/data-pipeline.md` §5).
- Pagination loops per source (offset, page number, continuation cursor, month windows, GraphQL cursor): the protocols differ. A generic paginator would hide that and remove little.
- The "extractDateTime, else applyDateAutoFix" call in nparks, gbtb, sports-hub and sistic: each acceptance predicate is the per-source content (nparks' midnight guard, sistic's `pipelineUsable`).
- `fetch-failure-stats.ts` and `structure-warnings.ts`: same aggregate-and-drain shape in about 30 lines each, but different keys and fields. A generic aggregator adds a type parameter and removes nothing a reader needs.
- `runScrapers` (orchestrator.ts:267) and `runAuditScrapers` (audit.ts:53): the audit deliberately skips the digest, purge and buffer drains.
- Source-tuned free regexes (stb, sentosa, natgallery): different phrasings came from different audits.
- `heritage.ts` kept while disabled: the comment in orchestrator.ts:250-256 records that the parsers work from an SG IP.

## Could not check

- `lib/persist-occurrences.ts`, `lib/inline-autofix.ts`, `lib/on-sale-state.ts`, `lib/category-keyword-cache.ts`, `lib/jsonld-extractor.ts` and `lib/parse-step-mode.ts` belong to other slices. I read only the parts named above.
- `lib/email.ts` lines 1-1700 beyond the function list and `sendScrapeDigest`. I did not compare its text and HTML renderers line by line.
- `sistic.ts` lines 130-200, 640-690 and 1005-1180 and `sports-hub.ts` lines 132-360 and 600-740 were skimmed by outline, not read line by line.
- `lib/audit-db.ts` callers outside `audit.ts` (skills and `apps/scraper/scripts/`).
- Resend is called directly in six places across apps and workers (`rg -l api.resend.com`). That crosses slices and is not counted here.
- No test was run. Every claim comes from reading code, `rg`, jscpd and knip.
