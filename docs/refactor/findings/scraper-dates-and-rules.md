# Findings: scraper dates, occurrences, and learned rules

Slice: `apps/scraper/src/lib/` date, occurrence, rule, autofix, and JSON-LD files, plus `lib/handlers/*` except `*-price.ts` and `_price-base.ts`. 43 files, 8,171 lines. Module doc: `docs/modules/scraper-dates-and-rules.md`.

Every `where` below was opened. "Measured" means I ran it. "Inferred" means I read it and did the arithmetic but did not run it.

### DATE-01 Unreachable date handlers and helpers
- kind: dead-code
- where: apps/scraper/src/lib/handlers/onepa-sessions.ts:1-552, apps/scraper/src/lib/handlers/onepa.ts:1-148, apps/scraper/src/lib/handlers/esplanade.ts:1-15, apps/scraper/src/lib/handlers/natgallery.ts:1-46, apps/scraper/src/lib/date-utils.ts:73-86 (`parseDayMonthYear`), apps/scraper/src/lib/date-utils.ts:104-176 (`parseDateRangeString`), stub `handle` at apps/scraper/src/lib/handlers/stb.ts:17-22, apps/scraper/src/lib/handlers/sentosa.ts:54-59, apps/scraper/src/lib/handlers/mandai.ts:283-288, registry keys at apps/scraper/src/lib/date-handler.ts:20-31
- evidence: `rg "handlers/(onepa|esplanade|natgallery)\.js"` finds no importer in `src/sources`. `onepa-sessions.ts` lost its only importer in 8b4de9d9 (2026-05-20, "rewrite for new SaaS commerce API"), checked with `git log -S"onepa-sessions" -- apps/scraper/src/sources/onepa.ts`. `extractDateTime` is called only with `nparks`, `gbtb`, `sportshub`, `sistic` (`rg -n "extractDateTime\(" src`) plus `src/scripts/audit-rules.ts:164`, which has no package.json entry and no workflow. So the `onepa`, `esplanade`, `mandai`, `sentosa` registry entries never run in production, and `national-gallery` and `stb` match no source id at all (ids are `natgallery`, `visitsg` in `lib/scraper-schedule.ts:93-95`). `parseDateRangeString` is imported only by `handlers/esplanade.ts` and `handlers/natgallery.ts`. `parseDayMonthYear` has no importer outside tests, and `handlers/sistic.ts:11-20` `parseSisticDate` is its jscpd clone (date-utils.ts:77-91 vs sistic.ts:11-22). knip does not flag these because tests import them.
- target shape: Delete `onepa-sessions.ts`, `onepa.ts`, `esplanade.ts`, `natgallery.ts`, the three stub `handle` exports, `parseDayMonthYear`, and `parseDateRangeString`. Shrink `sourceHandlers` to the four live keys. Keep `registerHandler`, which `tests/lib/date-handler.test.ts` uses as a seam.
- size: about 860 source lines and about 700 test lines removed / 13 files (4 deleted, 4 edited, plus tests `tests/lib/handlers/onepa.test.ts`, `onepa-sessions.test.ts`, `esplanade.test.ts`, `natgallery.test.ts`, the OnePA block at `source-parsers.test.ts:138-205`, the stub cases in `stb.test.ts`, `sentosa.test.ts`, and the 18 `parseDateRangeString`/`parseDayMonthYear` cases in `date-utils.test.ts`)
- risk: low. This is REMOVE under the CLAUDE.md four-step audit. Step 1 is done above (8b4de9d9). Step 2: the pinning tests are the ones listed in size, and every one tests the deleted code itself, not a live caller. `docs/scraper-workflow.md:1607-1625` and `docs/scraper-workflow.zh-CN.md:1443` still describe the OnePA session grammars, so both files change in the same commit (bilingual rule). That OnePA section is already stale.
- verdict: P8 decides. The OnePA section of both `docs/scraper-workflow*.md` files is already stale, whatever the decision.

### DATE-02 The occurrence-building block is pasted into eight sources
- kind: near-clone
- where: apps/scraper/src/sources/luma.ts:449-479, apps/scraper/src/sources/meetup.ts:311-343, apps/scraper/src/sources/eventbrite.ts:735-767, apps/scraper/src/sources/esplanade.ts:384-414, apps/scraper/src/sources/sports-hub.ts:999-1037, apps/scraper/src/sources/gardens-by-the-bay.ts:259-314, apps/scraper/src/sources/sistic.ts:866-925, apps/scraper/src/sources/national-gallery.ts:162-210
- evidence: jscpd clones luma.ts:449-476 vs meetup.ts:311-339 (28 lines), eventbrite.ts:732-773 vs meetup.ts:308-349 (42), esplanade.ts:384-417 vs meetup.ts (34), gardens-by-the-bay.ts:259-275 vs meetup.ts:311-327 (17). Each copy runs `shouldGenerateOccurrences`, sets `is_recurring` and `recurrence_pattern`, calls `parseOccurrenceText(text, text)`, and in the weekday branch builds `startDate`/`endDate` from `event.start_time` and calls `generateOccurrences`. Variants: sports-hub uses `fromISO(...).toUTC()`, gbtb defaults to all seven weekdays, sistic flips `is_recurring` only after rows exist, natgallery rewrites `start_time` and caps the end at one year. `tests/sources` has no `_pendingOccurrences` assertion for luma or esplanade (`rg -l _pendingOccurrences tests/sources`).
- target shape: One `buildPendingOccurrences(event, parsed)` in `lib/occurrence-generator.ts` that returns the rows for the five identical copies (luma, meetup, eventbrite, esplanade, sports-hub). gbtb, sistic, and natgallery call it for the weekday branch and keep their own flag rules. Inferred latent defect (#117, reproduced): `new Date(event.start_time).toISOString().slice(0, 10)` is the UTC date, so a start before 08:00 SGT expands from the previous SGT day. sports-hub keeps that on purpose (comment at sports-hub.ts:1016-1020). This finding keeps today's output and does not fix it.
- size: about 130 lines removed, about 30 added / 9 files
- risk: medium. The call sites belong to the sources slice. Add characterization tests for luma and esplanade first. Pinning tests: `tests/sources/meetup.test.ts`, `eventbrite.test.ts`, `sports-hub.test.ts`, `sports-hub-aem.test.ts`, `gbtb.test.ts`, `sistic.test.ts`, `national-gallery.test.ts`, `tests/lib/persist-occurrences*.test.ts`.
- verdict: do (P4, group 4a). PIPE-02 reports the same clones and defers to this finding for the helper.

### DATE-03 `safeParseEvent` has never had a production caller
- kind: dead-code
- where: apps/scraper/src/lib/jsonld-event-safe.ts:27-92 (types), apps/scraper/src/lib/jsonld-event-safe.ts:119-271 (`pickSupportedType`, `parseOffers`, `parseNode`, `safeParseEvent`), header claims at apps/scraper/src/lib/jsonld-event-safe.ts:16-18 and apps/scraper/src/lib/handlers/sportshub.ts:7-9
- evidence: `rg -l safeParseEvent apps packages` finds only the file itself, its test, and comments. `git log -S"safeParseEvent(" -- apps/scraper/src` shows only 578b149f, the commit that added it. The header says natgallery, sports-hub, and stb call it, and none does. They call `extractEventJsonLd` plus `looksLikePlaceholderInstant` (5 sites). `schema-dts` is imported only here (`rg -l schema-dts apps packages`).
- target shape: Keep `looksLikePlaceholderInstant` (jsonld-event-safe.ts:94-117) and delete the rest. Drop `schema-dts` from `apps/scraper/package.json`. Fix the two headers.
- size: about 180 source lines and about 200 test lines removed / 5 files (source, test, package.json, lockfile, sportshub.ts header)
- risk: low. Nothing in production reads it.
- verdict: P8 decides. The `handlers/sportshub.ts:7-9` header is fixed earlier, by DATE-13.

### DATE-04 `learnRuleFromInlineCall` has no caller and its gates have drifted
- kind: dead-code
- where: apps/scraper/src/lib/inline-rule-learning.ts:1-127, the parallel gate chain at apps/scraper/src/lib/auto-fix.ts:268-305, the repeated threshold at apps/scraper/src/lib/auto-fix.ts:30, apps/scraper/src/lib/inline-rule-learning.ts:27, apps/scraper/src/lib/inline-autofix.ts:406 and 415 (literal `80`)
- evidence: `rg learnRuleFromInlineCall src` finds only a comment in `deepseek-stats.ts:170`. `docs/data-pipeline.md` section 2 says the zero call sites are deliberate and the helper is kept for a future source. The gates are no longer the same as `processAutoFix`: the helper gates on `is_reusable` (inline-rule-learning.ts:53), while `processAutoFix` gates on `rule_feasible ?? is_reusable` and skips text an active rule already parses (auto-fix.ts:191-214). A future caller would bring back the clone learning that 7afeecfc and the `isCoveredByActiveRule` gate removed.
- target shape: Delete `inline-rule-learning.ts`, `tests/lib/inline-rule-learning.test.ts`, and `tests/lib/inline-rule-learning-visibility.test.ts`. Keep `tests/lib/inline-rule-learning-text.test.ts`, which reads `src/sources` text and does not import the module. Export one `CONFIDENCE_THRESHOLD_ACTIVATE` from `auto-fix.ts` and use it at the two `80` literals in `inline-autofix.ts`. A future source that needs inline learning should call a function extracted from `processAutoFix` lines 268-305.
- size: 127 source lines and 392 test lines removed / 6 files, plus `docs/data-pipeline.md` and both `docs/scraper-workflow*.md` mentions
- risk: low. `docs/data-pipeline.md` records a deliberate keep, so the owner decides in P8 (D1). Its gates have drifted from `processAutoFix`, which is a fact for that decision.
- verdict: P8 decides. Replacing the two `80` literals in `inline-autofix.ts` with an exported constant touches live code and does not wait for P8.

### DATE-05 SGT conversions that bypass `sgt-time.ts`, with one measured wrong date
- kind: parallel-implementation
- where:
  - apps/scraper/src/lib/schedule-parser.ts:208-213 and 288-292: `todayMs = UTC midnight - 8h`
  - apps/scraper/src/lib/schedule-parser.ts:40-44 and 175-181: `getSGTNow` parses a `toLocaleString` string back through `new Date`
  - apps/scraper/src/lib/date-utils.ts:28-46: non-SGT offsets go through `new Date` and `toLocaleString("en-SG", { timeZone })`, then a string split of the locale output
  - apps/scraper/src/lib/occurrence-generator.ts:7-18: `extractTimeFromISO` adds 8 hours by hand
  - apps/scraper/src/lib/handlers/mandai.ts:45-47 (`hour - 8`) and 210-224 (`now + 8h`)
  - apps/scraper/src/lib/handlers/sentosa.ts:30-52: `Intl.DateTimeFormat("en-CA")` and `new Date(\`${raw}+08:00\`)`
  - apps/scraper/src/lib/handlers/onepa.ts:35-50 and 94-110 (frozen, not edited)
  - apps/scraper/src/lib/handlers/gbtb.ts:49-51: "today" is UTC midnight, so a 03:00 SGT run writes yesterday (#88, reproduced). gbtb.ts:131 picks the weekday in UTC too (#121, reproduced)
  - hand-built `+08:00` strings that do the job of `formatSgtIso` (date-handler.ts:150-153): apps/scraper/src/lib/auto-fix.ts:147-157, apps/scraper/src/lib/rule-validator.ts:91-97, apps/scraper/src/lib/inline-autofix.ts:255-258, apps/scraper/src/lib/handlers/sportshub-match-split.ts:347, and in the sources slice apps/scraper/src/sources/national-gallery.ts:196-205 (PIPE-11 governs the sources copies)
  - local `const SGT = "Asia/Singapore"` instead of the import: apps/scraper/src/lib/handlers/sportshub-dates-panel.ts:56, apps/scraper/src/lib/handlers/sportshub-match-split.ts:41
  - seen in the sources slice, PIPE-11 governs: apps/scraper/src/sources/sistic.ts:691-700 (`(getUTCHours() + 8) % 24`)
- evidence: Measured (#70, reproduced). I ran `parseMultiSessionNotes("<p>19 Dec 2026, 7pm</p><p>21 Dec 2026, 7pm</p>")` with the clock pinned through `pnpm exec tsx`, replacing the global `Date` so that `new Date()` returns 2026-12-19T19:00:00Z. At 03:00 SGT on 20 Dec it returns `date: "2026-12-19"`, a session that has already passed, under both `TZ=UTC` and `TZ=Asia/Singapore`. At 12:00 SGT it returns `2026-12-21`. Between 00:00 and 08:00 SGT the UTC date is yesterday, so `todayMs` is yesterday's SGT midnight. The daily scrape runs at 03:00 SGT, inside that window, and `parseMultiSessionNotes` feeds date-handler Layers 2 and 3.5, `sources/sistic.ts:391`, and `sources/eventbrite.ts:540`. `tests/lib/schedule-parser.test.ts` pins no clock (`rg useFakeTimers` finds nothing) and `vitest.config.ts` sets no `TZ`. The other sites are correct today: they get the right answer by arithmetic that CLAUDE.md forbids.
- target shape: Compute "today in SGT" once with `DateTime.now().setZone(SGT).startOf("day")` and compare SGT `YYYY-MM-DD` strings. Replace the other sites with `fromISO(...).setZone(SGT)`, `fromSGTWallClock`, and `toUtcIso`. Move `formatSgtIso` from `date-handler.ts` into `sgt-time.ts` and call it from the five hand-built sites. The schedule-parser fix is the fix for #70, and the gbtb "today" is the fix for #88. Each lands first on its own `fix/70` or `fix/88` branch. This finding does not change behavior. Not violations, and they stay: `handlers/sistic.ts:141-142` and `handlers/nparks.ts:63-64` slice UTC midnight values they built themselves. `handlers/gbtb.ts:150-151` slices the fallback that `parseDateRangeDetailed` builds from UTC today, which is #88. `occurrence-generator.ts:83-140` does UTC calendar math on `YYYY-MM-DD` strings. `occurrence-classifier.ts:49` and `handlers/sistic.ts:56` subtract instants.
- size: about 40 lines removed, 25 changed / 10 files (not counting the frozen onepa.ts or the sources copies, which are PIPE-11's)
- risk: medium. Each site is a MODIFY to a parser and needs the four-step audit. The schedule-parser fix (#70) changes output for runs between 00:00 and 08:00 SGT. Its failing pinned-clock test is in #70. git blame: lines 211 and 290 come from 95db2c3f (2026-04-07). Pinning tests: `tests/lib/schedule-parser.test.ts`, `date-utils.test.ts`, `date-utils-iso-milliseconds.test.ts`, `occurrence-generator.test.ts`, `handlers/mandai.test.ts`, `handlers/sentosa.test.ts`, `tests/sources/sentosa.test.ts`, `rule-validator*.test.ts`, `auto-fix*.test.ts`, `inline-autofix.test.ts`, `occurrence-backstop-truncation.test.ts`, `handlers/sportshub-match-split.test.ts`.
- verdict: do (P3, group 3b), the behavior-preserving sites only. The schedule-parser wrong date is #70 and the gbtb UTC today is #88, each fixed on its own branch first.

### DATE-06 Month, weekday, and date-string vocabulary repeated per file
- kind: repeated-config
- where: month tables at apps/scraper/src/lib/date-utils.ts:58-71, apps/scraper/src/lib/occurrence-text-parser.ts:3-16, apps/scraper/src/lib/handlers/heritage-fest-date.ts:23-36, apps/scraper/src/lib/handlers/mandai.ts:9-34, apps/scraper/src/lib/handlers/sportshub-dates-panel.ts:68-81 (1-based), apps/scraper/src/lib/handlers/sportshub-match-split.ts:60-73 (1-based). Month regex strings at apps/scraper/src/lib/handlers/sportshub.ts:361, apps/scraper/src/lib/handlers/sportshub-dates-panel.ts:83, apps/scraper/src/lib/kallang-detail.ts:165, apps/scraper/src/lib/occurrence-text-parser.ts:327, 355, 462. Weekday tables at apps/scraper/src/lib/schedule-parser.ts:16-38, apps/scraper/src/lib/occurrence-text-parser.ts:18-33, apps/scraper/src/lib/handlers/gbtb.ts:9-26. Weekday regex fragments at apps/scraper/src/lib/occurrence-text-parser.ts:185 and apps/scraper/src/lib/occurrence-classifier.ts:5-7.
- evidence: Read each table. The occurrence-text-parser and heritage-fest-date month tables are byte-identical to `MONTH_MAP`. mandai adds full names and `sept`. The two sportshub tables are the same data plus one. `rg -c 'padStart\(2, "0"\)\}-\$\{'` over the slice counts 24 hand-built `YYYY-MM-DD` strings in 9 files, 7 of them in `schedule-parser.ts`.
- target shape: `date-utils.ts` exports `MONTH_MAP` with full names and `sept` added, a `MONTH_RE` string, one `DAY_MAP` that is the union of the three tables, and `ymd(year, monthIndex, day)`. Delete the five local month tables and the two local weekday tables. 1-based callers add 1.
- size: about 110 lines removed / 10 files
- risk: low for the identical tables. Adding keys to `MONTH_MAP` cannot change a lookup of a 3-letter capture. `extractDaysFromText` (schedule-parser.ts:46-64) scans `Object.entries(DAY_MAP)` with `includes`, and every key gbtb adds (`tues`, `thurs`) contains a key that is already there, so results cannot change. It is still MODIFY to a parser table. Pinning tests: `schedule-parser.test.ts`, `occurrence-text-parser.test.ts`, `handlers/gbtb.test.ts`, `handlers/mandai.test.ts`, `handlers/heritage-fest-date.test.ts`, `handlers/sportshub-dates-panel.test.ts`, `handlers/sportshub-match-split.test.ts`.
- verdict: do (P3, group 3g). It does not wait for DATE-01: the OnePA copies are frozen until P8, stay as they are, and need no edit.

### DATE-07 Fifteen 12-hour clock parsers in eleven files
- kind: parallel-implementation
- where: apps/scraper/src/lib/date-utils.ts:92-102, apps/scraper/src/lib/schedule-parser.ts:387-394, apps/scraper/src/lib/occurrence-text-parser.ts:134-143 and 152-163, apps/scraper/src/lib/handlers/heritage-fest-date.ts:59-69, apps/scraper/src/lib/handlers/nparks.ts:71-86, apps/scraper/src/lib/handlers/mandai.ts:145-155, apps/scraper/src/lib/handlers/esplanade-event.ts:62-67, apps/scraper/src/lib/handlers/sportshub.ts:268-279, apps/scraper/src/lib/handlers/sportshub-match-split.ts:127-139, apps/scraper/src/lib/handlers/sportshub-dates-panel.ts:100-110, apps/scraper/src/lib/handlers/onepa.ts:35-60 and onepa-sessions.ts:139, 288, 303 (frozen, not edited). Sources-slice copies, where PIPE-12 governs: apps/scraper/src/sources/nparks.ts:234, 266, apps/scraper/src/sources/sports-hub.ts:806, 833, 855, 883.
- evidence: `rg -n "\+= 12|% 12"` over `lib` and `sources`. `sportshub.ts:268-279` and `sportshub-match-split.ts:127-139` use the same regex `^(\d{1,2})(?:[.:](\d{2}))?\s*(AM|PM)?$` and the same rules. The others differ in ways that matter: `date-utils` takes the first match in free text, `occurrence-text-parser` and `heritage-fest-date` are anchored, `nparks` passes `18:00 PM` through as 24-hour, `onepa` required minutes, and `sportshub-dates-panel` accepts `p.m.`.
- target shape: `sportshub-match-split.ts` exports `parseClock` and `extractKallangTextCardTime` calls it. `schedule-parser.ts:387-394` calls `parseTimeToHHMM`. Leave the anchored and guarded variants until a test matrix shows one function can cover them.
- size: about 25 lines removed for the two safe merges / 3 files
- risk: low for the sportshub pair and the schedule-parser inline copy, high for a full merge. All are MODIFY. Pinning tests: `handlers/sportshub.test.ts`, `handlers/sportshub-match-split.test.ts`, `schedule-parser.test.ts`, and for a full merge also `date-utils.test.ts`, `occurrence-text-parser.test.ts`, `handlers/nparks.test.ts`, `handlers/heritage-fest-date.test.ts`, `handlers/mandai.test.ts`, `handlers/sportshub-dates-panel.test.ts`.
- verdict: maybe. Do the two identical merges. A single clock parser for all fifteen is not worth the risk until someone writes the cross-file test matrix.

### DATE-08 About ten "D Mon YYYY - D Mon YYYY" range parsers
- kind: parallel-implementation
- where: apps/scraper/src/lib/handlers/nparks.ts:9-54, apps/scraper/src/lib/handlers/sportshub.ts:30-73 and 363-422, apps/scraper/src/lib/handlers/gbtb.ts:48-112, apps/scraper/src/lib/handlers/sistic.ts:22-107, apps/scraper/src/lib/schedule-parser.ts:323-416, apps/scraper/src/lib/occurrence-text-parser.ts:554-582, apps/scraper/src/lib/handlers/heritage-fest-date.ts:127-170, apps/scraper/src/lib/handlers/mandai.ts:53-88, apps/scraper/src/lib/handlers/sportshub-dates-panel.ts:118-232, plus the dead apps/scraper/src/lib/date-utils.ts:114-176 and apps/scraper/src/lib/handlers/onepa.ts:9-33 (frozen, not edited)
- evidence: jscpd clones date-utils.ts:132-142 vs nparks.ts:33-43 and date-utils.ts:168-181 vs nparks.ts:46-56. `nparks.parseDateRange` and `sportshub.parseDateString` both do full range then single date with 3-letter months. nparks strips weekday prefixes, and sportshub adds the compact `22 - 24 May 2026` form and a `, Friday` tail. The others carry source rules that the shared shape cannot express: sistic's structured-year override, gbtb's `until`/`from` kinds, heritage's yearless cluster year, mandai's `&` lists, and the sportshub panel's label and time tails.
- target shape: One new `parseDmyRange(text)` in `date-utils.ts`, written next to the frozen `parseDateRangeString` without reusing or touching it, that returns SGT `YYYY-MM-DD` strings and covers the nparks and sportshub card shapes. Both handlers keep their own pre-normalisation and call it. Leave the rest.
- size: about 60 lines removed / 3 files
- risk: high. Both are MODIFY on parsers with audit history ("made the date regex more permissive" broke NParks twice, per CLAUDE.md). The two return different instants today (nparks and gbtb emit UTC midnight via `Date.UTC`, sportshub via Luxon `zone: "utc"`), and `needsTimeEnrichment` reads that sentinel. Pinning tests: `handlers/nparks.test.ts`, `handlers/sportshub.test.ts`, `source-parsers.test.ts`, `tests/sources/nparks.test.ts`, `tests/sources/sports-hub.test.ts`.
- verdict: maybe. Most of these change for different reasons. Only the nparks and sportshub pair is a real candidate.

### DATE-09 Two grammars parse the same SISTIC session notes
- kind: parallel-implementation
- where: apps/scraper/src/lib/schedule-parser.ts:46-64, 66-182, 184-299, 418-457 vs apps/scraper/src/lib/occurrence-text-parser.ts:195-245, 252-284, 298-482, 493-543. Both run on one string in apps/scraper/src/sources/sistic.ts:391 (`parseMultiSessionNotes`, picks `start_time`) and apps/scraper/src/sources/sistic.ts:892 (`parseOccurrenceText`, builds rows).
- evidence: Read both. Each has its own explicit "D Mon YYYY, TIME - TIME" matcher (schedule-parser.ts:242-245 vs occurrence-text-parser.ts:229-245), its own grouped "D Mon & D Mon : TIME" matcher (schedule-parser.ts:418-457 vs occurrence-text-parser.ts:493-543), and its own weekday extractor (`extractDaysFromText` vs `extractWeekdaysFromDaysPart`). They can disagree, so an event's `start_time` need not be its first occurrence (#133, reproduced).
- target shape: Derive the next session from `parseOccurrenceText` plus `generateOccurrences` (first row on or after today in SGT). Keep `parseMultiSessionNotes` as a thin adapter for its callers, then delete its private grammars. `parseEventDateExplicit` reads `event_date`, not notes, and stays.
- size: about 280 lines removed / 4 files
- risk: high. MODIFY on two parsers. `parseRecurringSchedule` handles "closed Mon" open-day inversion that `parseOccurrenceText` does not. Prove it with a read-only replay of stored `event_date_notes` through both paths before switching. The replay needs no DeepSeek call. Between 00:00 and 08:00 SGT `parseMultiSessionNotes` picks yesterday's session (#70, reproduced), so run the replay after #70 is fixed. Pinning tests: `schedule-parser.test.ts`, `occurrence-text-parser.test.ts`, `date-handler.test.ts`, `tests/sources/sistic.test.ts`, `tests/sources/eventbrite.test.ts`.
- verdict: maybe. This is the largest real duplication in the slice, but it needs the replay first.

### DATE-10 Three JSON-LD event walkers
- kind: near-clone
- where: apps/scraper/src/lib/jsonld-extractor.ts:37-93, apps/scraper/src/lib/handlers/sportshub.ts:106-157 (`extractJsonLdEventDates`, `findEventDates`), apps/scraper/src/lib/handlers/sportshub.ts:294-350 (`extractKallangJsonLdInstant`, `findEventInstant`), and the dead apps/scraper/src/lib/jsonld-event-safe.ts:181-256 (frozen, not edited)
- evidence: jscpd clone sportshub.ts:132-144 vs 321-332. Both sportshub walkers repeat the script regex, the `JSON.parse` loop, `@graph` recursion, and the type test. Only the field checks after the match differ. `sources/sports-hub.ts:107-111` and `docs/data-pipeline.md` section 2 record that thekallang has no `application/ld+json` since its AEM rebuild, so both walkers return null in production today.
- target shape: Give `extractEventJsonLd` an optional type predicate (default stays exact `"Event"`). The two sportshub functions call it and keep only their field checks.
- size: about 45 lines removed / 2 files
- risk: low. The default predicate leaves natgallery, stb, luma, meetup, and esplanade unchanged, and sportshub sees no JSON-LD today. MODIFY on `sportshub.ts`. Pinning tests: `handlers/sportshub.test.ts`, `jsonld-extractor.test.ts`.
- verdict: do.

### DATE-11 `NO_TIME_SOURCES` in the occurrence classifier has no effect
- kind: dead-code
- where: apps/scraper/src/lib/occurrence-classifier.ts:3, apps/scraper/src/lib/occurrence-classifier.ts:53-57
- evidence: Line 55 returns false when the set matches, and line 57 returns false anyway. The set has also drifted from the live list at apps/web/lib/event-utils.ts:130-160. It still has `onepa` (removed on the web side 2026-06-05) and lacks `heritage-museum`, `mandai`, and `sentosa`. git blame: line 55 from f55b8dcf (2026-04-28), lines 53-57 otherwise from 2d26d2dd.
- target shape: Delete the set and the branch. The function ends at `return false` after the span check.
- size: 4 lines / 1 file
- risk: low. The output cannot change. `tests/lib/occurrence-classifier.test.ts:5-20` still passes.
- verdict: P8 decides.

### DATE-12 Six copies of one tag-strip chain in `schedule-parser.ts`
- kind: near-clone
- where: apps/scraper/src/lib/schedule-parser.ts:67-72, 78-84, 185-189, 225-232, 327-332, 422-430. Related copies elsewhere: apps/scraper/src/lib/occurrence-text-parser.ts:588-595, apps/scraper/src/lib/handlers/natgallery-when.ts:26-33, apps/scraper/src/lib/handlers/sportshub-dates-panel.ts:85-92, apps/scraper/src/lib/handlers/sportshub-match-split.ts:83-98
- evidence: `rg -c 'replace\(/<\[\^>\]\+>/g'` counts 15 inline strips in 8 files of the slice, 6 in `schedule-parser.ts`. The six there apply the same tag, `&amp;`, and `&nbsp;` replacements. The cross-file copies differ on purpose: `natgallery-when.ts` maps `<br>` to ` | ` for its line split, `occurrence-text-parser.ts` decodes `&amp;amp;`, and `kallang-detail.ts:23-31` says it must not use `stripHtmlTags`.
- target shape: One local `toPlainText(html)` in `schedule-parser.ts`. Leave the other files alone.
- size: about 20 lines removed / 1 file
- risk: low. The chains are identical, but this is still MODIFY. Pinning test: `schedule-parser.test.ts`.
- verdict: maybe. It is cheap but buys little. Fold it into DATE-05 or DATE-09 if either touches the file.

### DATE-13 `RuleResult` repeats `ScheduleResult`, and three headers name callers that do not exist
- kind: other
- where: apps/scraper/src/lib/rule-engine.ts:7-12 vs apps/scraper/src/lib/schedule-parser.ts:9-14, apps/scraper/src/lib/date-handler.ts:1-9 (says null "triggers DeepSeek auto-fix post-scrape"), apps/scraper/src/lib/jsonld-event-safe.ts:16-18, apps/scraper/src/lib/handlers/sportshub.ts:7-9
- evidence: Same four fields with the same types. `rule-validator.ts:38` imports `RuleResult`. CLAUDE.md says there is no post-scrape DeepSeek cron. `handlers/sportshub.ts` is live, so its header at :7-9 is fixed here. The `jsonld-event-safe.ts:16-18` header belongs to code frozen with DATE-03 and stays until P8.
- target shape: `rule-engine.ts` imports `ScheduleResult` and drops `RuleResult`. Fix the `date-handler.ts` and `handlers/sportshub.ts` headers.
- size: about 10 lines / 4 files
- risk: low. Types and comments only.
- verdict: do.

## Not duplication

- `needsTimeEnrichment` in `handlers/sportshub.ts:198` and `sources/sistic.ts:691` share a name but not a rule. sistic also flags 01:00 to 06:59 SGT, and a pending SISTIC MODIFY narrows it. Rename one instead of merging.
- `dateTextNeedsThinking` (`date-thinking-policy.ts`) and `shouldGenerateOccurrences` (`occurrence-classifier.ts`) both test for recurring wording. One sets DeepSeek cost and the other sets `is_recurring`. They change for different reasons.
- `looksLikeHeritagePlaceholder` (`handlers/heritage-fest-date.ts:51`) is a subset of `looksLikePlaceholderInstant`. The heritage sources are disabled and kept for re-enable, so the cleanup belongs with that work.
- date-handler Layer 2 and Layer 3.5 (`date-handler.ts:67-75` and `89-94`) both call `parseMultiSessionNotes`. The repeat is the ordering rule (explicit-date text goes to the source handler first), not a copy.
- `processAutoFix` and `applyOccurrenceAutoFix` both read and write `deepseek_date_cache`. They use different keys (`source` vs `occurrence:${source}`) and thresholds (70 vs 80) on purpose, as `inline-autofix.ts:303-305` explains.
- `kallang-detail.ts` `detailToText` is a deliberate fork of `html-utils.ts` `stripHtmlTags` (it removes script bodies and decodes entities). See its header.
- `heritage-fest-date.ts`, `mandai.ts`, and `sportshub-dates-panel.ts` each build occurrences inside their own parser. Their inputs are source-specific structures, not free text, so `parseOccurrenceText` does not fit them.
- `registerHandler` in `date-handler.ts` has no production caller. Tests use it to inject handlers, so it stays.

## Could not check

- The sources slice owns the call sites in DATE-02 and the sources-side copies in DATE-05 and DATE-07. I opened only the line ranges cited.
- `lib/deepseek.ts`, `lib/deepseek-cache.ts`, `lib/deepseek-answer-policy.ts`, `lib/scrape-session-dedup.ts`, `lib/upsert.ts` (beyond lines 9-35, 257, 397), and `packages/rule-safety` belong to other agents. I read only their call points into this slice.
- I did not read `handlers/esplanade-event.ts:80-329`, `handlers/natgallery-ticket.ts`, `handlers/mandai-filter.ts`, `handlers/mandai-source-url.ts`, `handlers/sportshub-price-table.ts`, or `kallang-detail.ts:60-294` line by line. I read their exports and headers only. Nothing in them showed in the clone, month-table, clock, or zone sweeps beyond what is listed.
- The DATE-02 previous-day expansion is inferred from arithmetic. I did not check stored rows for a phantom first occurrence.
- `docs/data-pipeline.md` section 2, item 6, says `applyDateAutoFix` runs inside `upsertEvents`. The code calls it from four sources and only `applyOccurrenceAutoFix` runs in `upsertEvents` (`lib/upsert.ts:257`). The docs agent should fix the doc. It is not a refactor candidate.
