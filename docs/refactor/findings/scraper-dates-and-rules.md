# Findings: scraper dates, occurrences, and learned rules

Slice: `apps/scraper/src/lib/` date, occurrence, rule, autofix, and JSON-LD files, plus `lib/handlers/*` except `*-price.ts` and `_price-base.ts`. 43 files, 8,469 lines. Module doc: `docs/modules/scraper-dates-and-rules.md`.

Every `where` below was opened. "Measured" means I ran it. "Inferred" means I read it and did the arithmetic but did not run it.

### DATE-01 Unreachable date handlers and helpers
- kind: dead-code
- where: apps/scraper/src/lib/handlers/onepa-sessions.ts:1-552, apps/scraper/src/lib/handlers/onepa.ts:1-148, apps/scraper/src/lib/handlers/esplanade.ts:1-15, apps/scraper/src/lib/handlers/natgallery.ts:1-46, apps/scraper/src/lib/date-utils.ts:73-86 (`parseDayMonthYear`), apps/scraper/src/lib/date-utils.ts:104-176 (`parseDateRangeString`), stub `handle` at apps/scraper/src/lib/handlers/stb.ts:17-22, apps/scraper/src/lib/handlers/sentosa.ts:54-59, apps/scraper/src/lib/handlers/mandai.ts:283-288, registry keys at apps/scraper/src/lib/date-handler.ts:20-31
- evidence: `rg "handlers/(onepa|esplanade|natgallery)\.js"` finds no importer in `src/sources`. `onepa-sessions.ts` lost its only importer in 8b4de9d9 (2026-05-20, "rewrite for new SaaS commerce API"), checked with `git log -S"onepa-sessions" -- apps/scraper/src/sources/onepa.ts`. `extractDateTime` is called only with `nparks`, `gbtb`, `sportshub`, `sistic` (`rg -n "extractDateTime\(" src`) plus `src/scripts/audit-rules.ts:164`, which has no package.json entry and no workflow. So the `onepa`, `esplanade`, `mandai`, `sentosa` registry entries never run in production, and `national-gallery` and `stb` match no source id at all (ids are `natgallery`, `visitsg` in `lib/scraper-schedule.ts:93-95`). `parseDateRangeString` is imported only by `handlers/esplanade.ts` and `handlers/natgallery.ts`. `parseDayMonthYear` has no importer outside tests, and `handlers/sistic.ts:11-20` `parseSisticDate` is its jscpd clone (date-utils.ts:77-91 vs handlers/sistic.ts:11-22). knip does not flag these because tests import them.
- target shape: Delete `onepa-sessions.ts`, `onepa.ts`, `esplanade.ts`, `natgallery.ts`, the three stub `handle` exports, `parseDayMonthYear`, and `parseDateRangeString`. Shrink `sourceHandlers` to the four live keys. Keep `registerHandler`, which `tests/lib/date-handler.test.ts` uses as a seam.
- size: about 860 source lines and about 700 test lines removed / 13 files (4 deleted, 4 edited, plus tests `tests/lib/handlers/onepa.test.ts`, `onepa-sessions.test.ts`, `esplanade.test.ts`, `natgallery.test.ts`, the OnePA block at `source-parsers.test.ts:138-205`, the stub cases in `stb.test.ts`, `sentosa.test.ts`, and the 18 `parseDateRangeString`/`parseDayMonthYear` cases in `date-utils.test.ts`)
- risk: low. This is REMOVE under the CLAUDE.md four-step audit. Step 1 is done above (8b4de9d9). Step 2: the pinning tests are the ones listed in size, and every one tests the deleted code itself, not a live caller. `docs/scraper-workflow.md:1658-1676` and `docs/scraper-workflow.zh-CN.md:1485` still describe the OnePA session grammars, so both files change in the same commit (bilingual rule). That OnePA section is already stale.
- verdict: P8 decides. The OnePA section of both `docs/scraper-workflow*.md` files is already stale, whatever the decision.

### DATE-02 The occurrence-building block is pasted into eight sources
- kind: near-clone
- where: apps/scraper/src/sources/luma.ts:472-502, apps/scraper/src/sources/meetup.ts:337-370, apps/scraper/src/sources/eventbrite.ts:740-772, apps/scraper/src/sources/esplanade.ts:389-419, apps/scraper/src/sources/sports-hub.ts:1019-1051, apps/scraper/src/sources/gardens-by-the-bay.ts:311-366, apps/scraper/src/sources/sistic.ts:903-962, apps/scraper/src/sources/national-gallery.ts:197-245
- evidence: read all eight. The luma, meetup, eventbrite, esplanade and sports-hub copies are identical line for line apart from blank lines and one-line `if`s: each runs `shouldGenerateOccurrences`, sets `is_recurring` and `recurrence_pattern`, calls `parseOccurrenceText(text, text)`, and in the weekday branch takes the start day from `sgtDate(event.start_time)` and the end day from `lastSessionDate(event.start_time, event.end_time)`, then calls `generateOccurrences`. The fix for #117 (PR #222) pasted `sgtDate` into all eight blocks and `lastSessionDate` into six of them. Variants: gbtb defaults to all seven weekdays and takes the end day from `sgtDate(event.end_time)`, not `lastSessionDate`; sistic flips `is_recurring` only after rows exist; natgallery rewrites `start_time` and caps the end at one year. `tests/sources` has no `_pendingOccurrences` assertion for luma or esplanade (`rg -l _pendingOccurrences tests/sources`).
- target shape: One `buildPendingOccurrences(event, parsed)` in `lib/occurrence-generator.ts`, beside `lastSessionDate` and built on `sgtDate` and `lastSessionDate`, that returns the rows for the five identical copies (luma, meetup, eventbrite, esplanade, sports-hub). gbtb, sistic, and natgallery call it for the weekday branch and keep their own flag rules. Moving gbtb's end day to `lastSessionDate` would be a MODIFY. This finding does not do it and keeps today's output.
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
- where: apps/scraper/src/lib/inline-rule-learning.ts:1-127, the parallel gate chain at apps/scraper/src/lib/auto-fix.ts:268-305, the repeated threshold at apps/scraper/src/lib/auto-fix.ts:30, apps/scraper/src/lib/inline-rule-learning.ts:27, apps/scraper/src/lib/inline-autofix.ts:408 and 417 (literal `80`)
- evidence: `rg learnRuleFromInlineCall src` finds only a comment in `deepseek-stats.ts:171`. `docs/data-pipeline.md` section 2 says the zero call sites are deliberate and the helper is kept for a future source. The gates are no longer the same as `processAutoFix`: the helper gates on `is_reusable` (inline-rule-learning.ts:53), while `processAutoFix` gates on `rule_feasible ?? is_reusable` and skips text an active rule already parses (auto-fix.ts:191-214). A future caller would bring back the clone learning that 7afeecfc and the `isCoveredByActiveRule` gate removed.
- target shape: Delete `inline-rule-learning.ts`, `tests/lib/inline-rule-learning.test.ts`, and `tests/lib/inline-rule-learning-visibility.test.ts`. Keep `tests/lib/inline-rule-learning-text.test.ts`, which reads `src/sources` text and does not import the module. Export one `CONFIDENCE_THRESHOLD_ACTIVATE` from `auto-fix.ts` and use it at the two `80` literals in `inline-autofix.ts`. A future source that needs inline learning should call a function extracted from `processAutoFix` lines 268-305.
- size: 127 source lines and 392 test lines removed / 6 files, plus `docs/data-pipeline.md` and both `docs/scraper-workflow*.md` mentions
- risk: low. `docs/data-pipeline.md` records a deliberate keep, so the owner decides in P8 (D1). Its gates have drifted from `processAutoFix`, which is a fact for that decision.
- verdict: P8 decides. Replacing the two `80` literals in `inline-autofix.ts` with an exported constant touches live code and does not wait for P8.

### DATE-05 SGT conversions that bypass `sgt-time.ts`
- kind: parallel-implementation
- where:
  - apps/scraper/src/lib/schedule-parser.ts:42-46 and 177-181: `getSGTNow` parses a `toLocaleString` string back through `new Date`, then steps forward with the local-zone `getDate`/`setDate`
  - apps/scraper/src/lib/date-utils.ts:28-46: non-SGT offsets go through `new Date` and `toLocaleString("en-SG", { timeZone })`, then a string split of the locale output
  - apps/scraper/src/lib/occurrence-generator.ts:8-19: `extractTimeFromISO` adds 8 hours by hand
  - apps/scraper/src/lib/handlers/mandai.ts:45-47 (`hour - 8`) and 210-224 (`now + 8h`)
  - apps/scraper/src/lib/handlers/sentosa.ts:30-52: `Intl.DateTimeFormat("en-CA")` and `new Date(\`${raw}+08:00\`)`
  - apps/scraper/src/lib/handlers/onepa.ts:35-50 and 94-110 (frozen, not edited)
  - hand-built `+08:00` strings that do the job of `formatSgtIso` (date-handler.ts:152-155): apps/scraper/src/lib/auto-fix.ts:147-157, apps/scraper/src/lib/rule-validator.ts:91-97, apps/scraper/src/lib/inline-autofix.ts:257-260, apps/scraper/src/lib/handlers/sportshub-match-split.ts:347, and in the sources slice apps/scraper/src/sources/national-gallery.ts:231-240 (PIPE-11 governs the sources copies)
  - local `const SGT = "Asia/Singapore"` instead of the import: apps/scraper/src/lib/handlers/sportshub-dates-panel.ts:56, apps/scraper/src/lib/handlers/sportshub-match-split.ts:41
  - seen in the sources slice, PIPE-11 governs: apps/scraper/src/sources/sistic.ts:730-741 (`(getUTCHours() + 8) % 24`)
- evidence: read each site. All of them give the right answer today, by arithmetic that CLAUDE.md forbids. `parseMultiSessionNotes` (schedule-parser.ts:240), `parseEventDateExplicit` (:387) and gbtb's `parseDateRangeDetailed` (handlers/gbtb.ts:54) already take SGT today from `DateTime.now().setZone(SGT)`, and the rest should follow that shape. `sgt-time.ts:77-90` has `sgtInstant(iso)` and `sgtDate(iso)`, ready for an instant's SGT date. `inline-autofix.ts:257-260` has a local `sgtInstant(date, time)` that returns a hand-built `+08:00` string: same name as the `sgtInstant` that `sgt-time.ts` exports, different meaning. `tests/lib/schedule-parser.test.ts` pins the clock with `setSystemTime`, and `vitest.config.ts` sets no `TZ`.
- target shape: `getSGTNow` becomes `DateTime.now().setZone(SGT)` and steps days with Luxon. Replace the other sites with `fromISO(...).setZone(SGT)`, `sgtDate`, `fromSGTWallClock`, and `toUtcIso`. Move `formatSgtIso` from `date-handler.ts` into `sgt-time.ts` and call it from the five hand-built sites, which also deletes the local `sgtInstant` in `inline-autofix.ts`. Not violations, and they stay: `handlers/sistic.ts:141-142` and `handlers/nparks.ts:63-64` slice UTC midnight values they built themselves. `handlers/gbtb.ts:168-169` slices the SGT dates `parseDateRangeDetailed` holds at UTC midnight (:54). `occurrence-generator.ts:99-156` and `schedule-parser.ts:479-582` (`eventDateDays`, `groupedSessionYear`, `parseGroupedDates`) do UTC calendar math on `YYYY-MM-DD` strings. `occurrence-classifier.ts:49` and `handlers/sistic.ts:56` subtract instants.
- size: about 40 lines removed, 25 changed / 10 files (not counting the frozen onepa.ts or the sources copies, which are PIPE-11's)
- risk: medium. Each site is a MODIFY to a parser and needs the four-step audit. Pinning tests: `tests/lib/schedule-parser.test.ts`, `date-utils.test.ts`, `date-utils-iso-milliseconds.test.ts`, `occurrence-generator.test.ts`, `handlers/mandai.test.ts`, `handlers/sentosa.test.ts`, `tests/sources/sentosa.test.ts`, `rule-validator*.test.ts`, `auto-fix*.test.ts`, `inline-autofix.test.ts`, `occurrence-backstop-truncation.test.ts`, `handlers/sportshub-match-split.test.ts`.
- verdict: do (P3, group 3b). What is left are behaviour-preserving replacements.

### DATE-06 Month, weekday, and date-string vocabulary repeated per file
- kind: repeated-config
- where: month tables at apps/scraper/src/lib/date-utils.ts:58-71, apps/scraper/src/lib/occurrence-text-parser.ts:5-18, apps/scraper/src/lib/handlers/heritage-fest-date.ts:23-36, apps/scraper/src/lib/handlers/mandai.ts:9-34, apps/scraper/src/lib/handlers/sportshub-dates-panel.ts:68-81 (1-based), apps/scraper/src/lib/handlers/sportshub-match-split.ts:60-73 (1-based). Month regex strings at apps/scraper/src/lib/handlers/sportshub.ts:361, apps/scraper/src/lib/handlers/sportshub-dates-panel.ts:83, apps/scraper/src/lib/kallang-detail.ts:165, apps/scraper/src/lib/occurrence-text-parser.ts:324, 352, 459, apps/scraper/src/lib/schedule-parser.ts:190 (`DAY_MONTH`), apps/scraper/src/lib/handlers/gbtb.ts:156-157 (`DAY_AND_MONTH`, with full names and `sept`). Weekday tables at apps/scraper/src/lib/schedule-parser.ts:18-40, apps/scraper/src/lib/occurrence-text-parser.ts:20-35, apps/scraper/src/lib/handlers/gbtb.ts:11-28. Weekday regex fragments at apps/scraper/src/lib/occurrence-text-parser.ts:182, apps/scraper/src/lib/occurrence-classifier.ts:5-7, and apps/scraper/src/lib/schedule-parser.ts:186-187 (`DATED_SESSION_LINE`).
- evidence: Read each table. The occurrence-text-parser and heritage-fest-date month tables are byte-identical to `MONTH_MAP`. mandai adds full names and `sept`. The two sportshub tables are the same data plus one. `schedule-parser.ts:190` and `handlers/gbtb.ts:156-157` are month regexes the fixes for #133 and #88 each wrote anew, and the gbtb one carries its own full-name spellings. `rg -c 'padStart\(2, "0"\)\}-\$\{'` over the slice counts 23 hand-built `YYYY-MM-DD` strings in 8 files, 7 of them in `schedule-parser.ts`.
- target shape: `date-utils.ts` exports `MONTH_MAP` with full names and `sept` added, a `MONTH_RE` string (one 3-letter and one full-name variant; gbtb's `DAY_AND_MONTH` uses the full-name one), one `DAY_MAP` that is the union of the three tables, and `ymd(year, monthIndex, day)`. Delete the five local month tables and the two local weekday tables. 1-based callers add 1.
- size: about 110 lines removed / 10 files
- risk: low for the identical tables. Adding keys to `MONTH_MAP` cannot change a lookup of a 3-letter capture. `extractDaysFromText` (schedule-parser.ts:48-66) scans `Object.entries(DAY_MAP)` with `includes`, and every key gbtb adds (`tues`, `thurs`) contains a key that is already there, so results cannot change. It is still MODIFY to a parser table. Pinning tests: `schedule-parser.test.ts`, `occurrence-text-parser.test.ts`, `handlers/gbtb.test.ts`, `handlers/mandai.test.ts`, `handlers/heritage-fest-date.test.ts`, `handlers/sportshub-dates-panel.test.ts`, `handlers/sportshub-match-split.test.ts`.
- verdict: do (P3, group 3g). It does not wait for DATE-01: the OnePA copies are frozen until P8, stay as they are, and need no edit.

### DATE-07 Fifteen 12-hour clock parsers in eleven files
- kind: parallel-implementation
- where: apps/scraper/src/lib/date-utils.ts:92-102, apps/scraper/src/lib/schedule-parser.ts:442-449, apps/scraper/src/lib/occurrence-text-parser.ts:136-145 and 152-163, apps/scraper/src/lib/handlers/heritage-fest-date.ts:59-69, apps/scraper/src/lib/handlers/nparks.ts:71-86, apps/scraper/src/lib/handlers/mandai.ts:145-155, apps/scraper/src/lib/handlers/esplanade-event.ts:62-67, apps/scraper/src/lib/handlers/sportshub.ts:268-279, apps/scraper/src/lib/handlers/sportshub-match-split.ts:127-139, apps/scraper/src/lib/handlers/sportshub-dates-panel.ts:100-110, apps/scraper/src/lib/handlers/onepa.ts:35-60 and onepa-sessions.ts:139, 288, 303 (frozen, not edited). Sources-slice copies, where PIPE-12 governs: apps/scraper/src/sources/nparks.ts:261, 293, apps/scraper/src/sources/sports-hub.ts:826, 853, 875, 903.
- evidence: `rg -n "\+= 12|% 12"` over `lib` and `sources`. `sportshub.ts:268-279` and `sportshub-match-split.ts:127-139` use the same regex `^(\d{1,2})(?:[.:](\d{2}))?\s*(AM|PM)?$` and the same rules. The others differ in ways that matter: `date-utils` takes the first match in free text, `occurrence-text-parser` and `heritage-fest-date` are anchored, `nparks` passes `18:00 PM` through as 24-hour, `onepa` required minutes, and `sportshub-dates-panel` accepts `p.m.`.
- target shape: `sportshub-match-split.ts` exports `parseClock` and `extractKallangTextCardTime` calls it. `schedule-parser.ts:442-449` calls `parseTimeToHHMM`. Leave the anchored and guarded variants until a test matrix shows one function can cover them.
- size: about 25 lines removed for the two safe merges / 3 files
- risk: low for the sportshub pair and the schedule-parser inline copy, high for a full merge. All are MODIFY. Pinning tests: `handlers/sportshub.test.ts`, `handlers/sportshub-match-split.test.ts`, `schedule-parser.test.ts`, and for a full merge also `date-utils.test.ts`, `occurrence-text-parser.test.ts`, `handlers/nparks.test.ts`, `handlers/heritage-fest-date.test.ts`, `handlers/mandai.test.ts`, `handlers/sportshub-dates-panel.test.ts`.
- verdict: maybe. Do the two identical merges. A single clock parser for all fifteen is not worth the risk until someone writes the cross-file test matrix.

### DATE-08 About ten "D Mon YYYY - D Mon YYYY" range parsers
- kind: parallel-implementation
- where: apps/scraper/src/lib/handlers/nparks.ts:9-54, apps/scraper/src/lib/handlers/sportshub.ts:30-73 and 363-422, apps/scraper/src/lib/handlers/gbtb.ts:50-146, apps/scraper/src/lib/handlers/sistic.ts:22-107, apps/scraper/src/lib/schedule-parser.ts:372-477, apps/scraper/src/lib/occurrence-text-parser.ts:560-588, apps/scraper/src/lib/handlers/heritage-fest-date.ts:127-170, apps/scraper/src/lib/handlers/mandai.ts:53-88, apps/scraper/src/lib/handlers/sportshub-dates-panel.ts:118-232, plus the dead apps/scraper/src/lib/date-utils.ts:114-176 and apps/scraper/src/lib/handlers/onepa.ts:9-33 (frozen, not edited)
- evidence: jscpd clones date-utils.ts:132-142 vs nparks.ts:36-46 and date-utils.ts:168-181 vs nparks.ts:49-59. `nparks.parseDateRange` and `sportshub.parseDateString` both do full range then single date with 3-letter months. nparks strips weekday prefixes, and sportshub adds the compact `22 - 24 May 2026` form and a `, Friday` tail. The others carry source rules that the shared shape cannot express: sistic's structured-year override, gbtb's `until`/`from` kinds, heritage's yearless cluster year, mandai's `&` lists, and the sportshub panel's label and time tails.
- target shape: One new `parseDmyRange(text)` in `date-utils.ts`, written next to the frozen `parseDateRangeString` without reusing or touching it, that returns SGT `YYYY-MM-DD` strings and covers the nparks and sportshub card shapes. Both handlers keep their own pre-normalisation and call it. Leave the rest.
- size: about 60 lines removed / 3 files
- risk: high. Both are MODIFY on parsers with audit history ("made the date regex more permissive" broke NParks twice, per CLAUDE.md). The two return different instants today (nparks and gbtb emit UTC midnight via `Date.UTC`, sportshub via Luxon `zone: "utc"`), and `needsTimeEnrichment` reads that sentinel. Pinning tests: `handlers/nparks.test.ts`, `handlers/sportshub.test.ts`, `source-parsers.test.ts`, `tests/sources/nparks.test.ts`, `tests/sources/sports-hub.test.ts`.
- verdict: maybe. Most of these change for different reasons. Only the nparks and sportshub pair is a real candidate.

### DATE-09 Two grammars parse the same SISTIC session notes
- kind: parallel-implementation
- where: apps/scraper/src/lib/schedule-parser.ts:48-66, 68-184, 202-231, 233-370, 547-582 vs apps/scraper/src/lib/occurrence-text-parser.ts:192-247, 249-293, 295-489, 491-558. Both run on one string in apps/scraper/src/sources/sistic.ts:430 (`parseMultiSessionNotes`, picks `start_time`) and apps/scraper/src/sources/sistic.ts:929 (`parseOccurrenceText`, builds rows).
- evidence: Read both. Each has its own explicit "D Mon YYYY, TIME - TIME" matcher (schedule-parser.ts:296-299 vs occurrence-text-parser.ts:226-242), its own grouped "D Mon & D Mon : TIME" matcher (schedule-parser.ts:547-582 vs occurrence-text-parser.ts:491-558), and its own weekday extractor (`extractDaysFromText` vs `extractWeekdaysFromDaysPart`). The grouped dates already share their year through `groupedSessionYear` (schedule-parser.ts:512-545, also called at occurrence-text-parser.ts:617). To make a dated session line's `start_time` match its first occurrence, the fix for #133 added a third matcher to schedule-parser, `parseDatedSessionLines` (:202-231), ahead of the weekly reading. The two can still disagree: one case, noted while fixing #133 and not filed, is a grouped date with a weekday prefix (`Sun, 05 Apr & 26 Apr : 2PM`), which `parseMultiSessionNotes` still reads as a weekly schedule.
- target shape: Derive the next session from `parseOccurrenceText` plus `generateOccurrences` (first row on or after today in SGT). Keep `parseMultiSessionNotes` as a thin adapter for its callers, then delete its private grammars. `parseEventDateExplicit` reads `event_date`, not notes, and stays.
- size: about 310 lines removed / 4 files
- risk: high. MODIFY on two parsers. `parseRecurringSchedule` handles "closed Mon" open-day inversion that `parseOccurrenceText` does not. Prove it with a read-only replay of stored `event_date_notes` through both paths before switching. The replay needs no DeepSeek call. Pinning tests: `schedule-parser.test.ts`, `occurrence-text-parser.test.ts`, `date-handler.test.ts`, `tests/sources/sistic.test.ts`, `tests/sources/sistic-dated-session-notes.test.ts`, `tests/sources/eventbrite.test.ts`.
- verdict: maybe. This is the largest real duplication in the slice, but it needs the replay first.

### DATE-10 Three JSON-LD event walkers
- kind: near-clone
- where: apps/scraper/src/lib/jsonld-extractor.ts:37-93, apps/scraper/src/lib/handlers/sportshub.ts:106-157 (`extractJsonLdEventDates`, `findEventDates`), apps/scraper/src/lib/handlers/sportshub.ts:294-350 (`extractKallangJsonLdInstant`, `findEventInstant`), and the dead apps/scraper/src/lib/jsonld-event-safe.ts:181-256 (frozen, not edited)
- evidence: jscpd clone sportshub.ts:132-144 vs 321-332. Both sportshub walkers repeat the script regex, the `JSON.parse` loop, `@graph` recursion, and the type test. Only the field checks after the match differ. `sources/sports-hub.ts:111-115` and `docs/data-pipeline.md` section 2 record that thekallang has no `application/ld+json` since its AEM rebuild, so both walkers return null in production today.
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

### DATE-12 Seven copies of one tag-strip chain in `schedule-parser.ts`
- kind: near-clone
- where: apps/scraper/src/lib/schedule-parser.ts:69-74, 80-86, 207-211, 234-238, 281-286, 376-381, 553-559. Related copies elsewhere: apps/scraper/src/lib/occurrence-text-parser.ts:594-601, apps/scraper/src/lib/handlers/natgallery-when.ts:26-33, apps/scraper/src/lib/handlers/sportshub-dates-panel.ts:85-92, apps/scraper/src/lib/handlers/sportshub-match-split.ts:83-98
- evidence: `rg -c 'replace\(/<\[\^>\]\+>/g'` counts 16 inline strips in 8 files of the slice, 7 in `schedule-parser.ts`, where the one at :207-211 came with the fix for #133. The seven there apply the same tag, `&amp;`, and `&nbsp;` replacements, except that :281-286 does not decode `&amp;`. The cross-file copies differ on purpose: `natgallery-when.ts` maps `<br>` to ` | ` for its line split, `occurrence-text-parser.ts` decodes `&amp;amp;`, and `kallang-detail.ts:23-31` says it must not use `stripHtmlTags`.
- target shape: One local `toPlainText(html)` in `schedule-parser.ts`. Leave the other files alone.
- size: about 25 lines removed / 1 file
- risk: low. The chains are identical (adding the `&amp;` decode to :281-286 needs its own check), but this is still MODIFY. Pinning test: `schedule-parser.test.ts`.
- verdict: maybe. It is cheap but buys little. Fold it into DATE-05 or DATE-09 if either touches the file.

### DATE-13 `RuleResult` repeats `ScheduleResult`, and three headers name callers that do not exist
- kind: other
- where: apps/scraper/src/lib/rule-engine.ts:7-12 vs apps/scraper/src/lib/schedule-parser.ts:11-16, apps/scraper/src/lib/date-handler.ts:1-9 (says null "triggers DeepSeek auto-fix post-scrape"), apps/scraper/src/lib/jsonld-event-safe.ts:16-18, apps/scraper/src/lib/handlers/sportshub.ts:7-9
- evidence: Same four fields with the same types. `rule-validator.ts:38` imports `RuleResult`. CLAUDE.md says there is no post-scrape DeepSeek cron. `handlers/sportshub.ts` is live, so its header at :7-9 is fixed here. The `jsonld-event-safe.ts:16-18` header belongs to code frozen with DATE-03 and stays until P8.
- target shape: `rule-engine.ts` imports `ScheduleResult` and drops `RuleResult`. Fix the `date-handler.ts` and `handlers/sportshub.ts` headers.
- size: about 10 lines / 4 files
- risk: low. Types and comments only.
- verdict: do.

### DATE-14 The gbtb tuple wrapper `parseDateRange` has no production caller
- kind: dead-code
- where: apps/scraper/src/lib/handlers/gbtb.ts:148-152
- evidence: `handle` and `gardens-by-the-bay.ts` both call `parseDateRangeDetailed` directly (since PR #181, the fix for #88). On the gbtb side, `rg -n 'parseDateRange\b' apps/scraper/src` finds only the definition and 3 comments. Its only callers are tests: `tests/lib/handlers/gbtb.test.ts` (about 12 calls) and `tests/lib/handlers/source-parsers.test.ts:206-266` (9 calls). Those tests assert the result of the date-range parse, which is the behavior of `parseDateRangeDetailed`, read through this wrapper as `[start, end]`. The `parseDateRange` in nparks is a different function and is live.
- target shape: Delete the 5 lines. The calls in the two test files become `parseDateRangeDetailed(raw)` and read `.start` and `.end`. The assertions stay.
- size: 5 lines removed, about 21 test calls changed / 3 files
- risk: low. The expected values do not change, only how the result is read. These tests are not dead tests and must not be deleted with the wrapper.
- verdict: P8 decides.

## Not duplication

- `needsTimeEnrichment` in `handlers/sportshub.ts:198` and `sources/sistic.ts:730` share a name but not a rule. sistic also flags 01:00 to 06:59 SGT, and a pending SISTIC MODIFY narrows it. Rename one instead of merging.
- `dateTextNeedsThinking` (`date-thinking-policy.ts`) and `shouldGenerateOccurrences` (`occurrence-classifier.ts`) both test for recurring wording. One sets DeepSeek cost and the other sets `is_recurring`. They change for different reasons.
- `looksLikeHeritagePlaceholder` (`handlers/heritage-fest-date.ts:51`) is a subset of `looksLikePlaceholderInstant`. The heritage sources are disabled and kept for re-enable, so the cleanup belongs with that work.
- date-handler Layer 2 and Layer 3.5 (`date-handler.ts:69-77` and `89-94`) both call `parseMultiSessionNotes`. The repeat is the ordering rule (explicit-date text goes to the source handler first), not a copy.
- `processAutoFix` and `applyOccurrenceAutoFix` both read and write `deepseek_date_cache`. They use different keys (`source` vs `occurrence:${source}`) and thresholds (70 vs 80) on purpose, as `inline-autofix.ts:305-307` explains.
- `kallang-detail.ts` `detailToText` is a deliberate fork of `html-utils.ts` `stripHtmlTags` (it removes script bodies and decodes entities). See its header.
- `heritage-fest-date.ts`, `mandai.ts`, and `sportshub-dates-panel.ts` each build occurrences inside their own parser. Their inputs are source-specific structures, not free text, so `parseOccurrenceText` does not fit them.
- `registerHandler` in `date-handler.ts` has no production caller. Tests use it to inject handlers, so it stays.

## Could not check

- The sources slice owns the call sites in DATE-02 and the sources-side copies in DATE-05 and DATE-07. I opened only the line ranges cited.
- `lib/deepseek.ts`, `lib/deepseek-cache.ts`, `lib/deepseek-answer-policy.ts`, `lib/scrape-session-dedup.ts`, `lib/upsert.ts` (beyond lines 1-35, 326, 514), and `packages/rule-safety` belong to other agents. I read only their call points into this slice.
- I did not read `handlers/esplanade-event.ts:80-329`, `handlers/natgallery-ticket.ts`, `handlers/mandai-filter.ts`, `handlers/mandai-source-url.ts`, `handlers/sportshub-price-table.ts`, or `kallang-detail.ts:60-294` line by line. I read their exports and headers only. Nothing in them showed in the clone, month-table, clock, or zone sweeps beyond what is listed.
- `docs/data-pipeline.md:140` (section 2) says the date, price and occurrence backstops all run inside `upsertEvents`. The code calls `applyDateAutoFix` from four sources (item 6 of the same section says so) and only `applyOccurrenceAutoFix` runs in `upsertEvents` (`lib/upsert.ts:326`). The docs agent should fix the doc. It is not a refactor candidate.
