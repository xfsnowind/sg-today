# Scraper dates, occurrences, and learned rules

This module turns the date text a scraper collects into `start_time`, `end_time`, and per-day `event_occurrences` rows. A handler chain in `apps/scraper/src/lib/dates/date-handler.ts` tries an ISO fast path, then DeepSeek-learned rules from `date_format_rules`, then shared parsers, then one handler per source. When every layer misses, `lib/autofix/date-backstop.ts` asks DeepSeek during the scrape and `lib/rules/date-rule-learning.ts` may learn a new rule from the answer. Recurring events get their sessions from `lib/occurrences/occurrence-text-parser.ts` and `lib/occurrences/occurrence-generator.ts`, and `lib/occurrences/persist-occurrences.ts` writes them after the upsert. Learned rule bodies run inside a `node:vm` sandbox in `lib/rules/rule-safety.ts`.

## Entry points

Nothing in this module runs on its own. The daily scrape (`lib/run/run-daily.ts`, dispatched by `workers/scraper-trigger`) calls source scrapers, and those call in here.

- `extractDateTime(rawText, source, hints?)` in `lib/dates/date-handler.ts`. Called by `src/sources/nparks.ts:168`, `src/sources/gardens-by-the-bay.ts`, `src/sources/sports-hub.ts`, and `src/sources/sistic.ts:1061`. No other source calls it.
- `applyDateAutoFix(event, source)` in `lib/autofix/date-backstop.ts`. Called by `sources/nparks.ts:184`, `sources/gardens-by-the-bay.ts`, `sources/sports-hub.ts`, and `sources/sistic.ts:1326`.
- `applyOccurrenceAutoFix(event, source)` in `lib/occurrences/occurrence-backstop.ts`. Called from inside `upsertEvents` by `runOccurrenceBackstop` in `lib/store/upsert.ts`.
- `shouldGenerateOccurrences` (seven sources), `parseOccurrenceText` and `generateOccurrences` (eight sources, see DATE-02), and `persistPendingOccurrences` (`defineSource`, for every source). `lib/store/upsert-plan.ts` also calls `parseOccurrenceText` to derive `schedule_pattern`.
- Per-source parsers called directly by a source, outside the chain: `parseMandaiDateLabels`, `parseSentosaDate`, `cardToEvent` and `readVenuePage` (visitsg), `parseEsplanadeDate`, `extractEsplanadeNextData`, `extractKallangDatesPanel`, `splitKallangSeries`, `extractWhenBlock`.
- Digest counters read by `lib/run/run-sources.ts`: `drainAutoFix`, `getOccurrenceFallbackHits`, `drainRuleFailures`, `drainRuleReadFailures`. `lib/run/orchestrator.ts` reads `getActiveRuleCount`.
- `parseStepMode` in `lib/run/parse-step-mode.ts` parses `--mode` for `src/index.ts`. It has nothing to do with dates and is in this slice for its name only.

## How it works

1. A source builds a `ScraperEvent` with `raw_date_text`.
2. The four chain sources call `extractDateTime`. It returns a `ScheduleResult` (SGT date plus `HH:MM`) or null.
   1. Layer 0, `parseISODateTime` (`lib/dates/date-utils.ts`), owns any complete ISO string.
   2. Layer 1, `loadRules` and `tryRules` (`lib/rules/rule-engine.ts`), runs active rules for the source in priority order. `loadRules` shares one read per source among concurrent callers. A failed read, whether the query returns an error or rejects, is recorded for the digest and rejects, so `extractDateTime` skips the rules for that text, and the next call reads again, up to `MAX_RULE_READS` (3) failed reads per source per run. The cache and the failure count last one run: `runScrapers` calls `clearRuleCache` first. The same reader, `ruleTableReads` (`lib/rules/learned-rules.ts`), serves `price_patterns` and `category_keywords`. `tryRules` passes the rules to `runSandboxedRules` (same file, shared with the price rules), which checks each regex with `isRegexPatternSafe` and `safeRegexTest`, then runs `extract_logic` through `runExtractSandboxed`. A result needs a `date`, and `parseRuleResult` takes it only as a calendar date in `YYYY-MM-DD` and times only as `HH:MM` (an `end` of exactly `24:00` is kept, and `clampHHMM` writes it as 23:00), padding a one-digit month, day or hour; any other value is a rule failure for the digest (#400).
   3. Layer 2, `parseMultiSessionNotes` (`lib/dates/schedule-parser.ts`), runs only when the text has no explicit `D Mon YYYY` or `YYYY-MM-DD` date.
   4. Layer 3 loads the handler registered for the source in the `sourceHandlers` map and calls its `handle`, with the `DateHints` the source passed (only sistic does: its listing's `startDate` and `endDate`).
   5. Layer 3.5 runs `parseMultiSessionNotes` for text that does have an explicit date.
3. `scheduleToISO` turns a `ScheduleResult` into `YYYY-MM-DDTHH:MM:SS+08:00` through `fromSGTWallClock`. It clamps the hour to 0..23 first.
4. When the chain returns null or no time, the source calls `applyDateAutoFix`. It skips events that already hold more than one pending occurrence. It shares one call per `(source, raw_date_text)` through `dedupedDeepSeekCall`, then calls `processAutoFix`.
5. `processAutoFix` asks `askDate` (`lib/deepseek/date-answer.ts`), which reads `deepseek_date_cache` first and on a miss calls DeepSeek once for the date (phase 1). `processAutoFix` applies answers at confidence 70 or higher. At 80 or higher, with `rule_feasible` (or `is_reusable` from an older prompt) and no active rule that already parses the text, `learnDateRule` makes a second call for a rule (phase 2). The rule then passes `checkRuleCandidate` (`isRuleBodySafe`, then `isRegexPatternSafe`) and `validateRuleBeforePersist` before `saveRule` writes it. Then `askDate` stores the answer, positive or negative, as `answerToCache` allows. `applyOccurrenceAutoFix` asks the same way, with its own `DatePolicy` and no rule.
6. `validateRuleBeforePersist` (`lib/rules/rule-validator.ts`) runs the candidate on its own examples, then on the 25 newest `events` rows of the source that do not wait for review. A matched sample whose clock time is more than 30 minutes off rejects the rule, unless its row is stored at SGT midnight, a day without its hour (#735). The day the rule reads is not compared, so a wrong date passes. When the rows cannot be read, the rule passes on its own examples and the digest says so.
7. For recurring events luma, meetup, esplanade, sportshub and eventbrite call `attachPendingOccurrences` (`lib/occurrences/pending-occurrences.ts`), eventbrite only when the description lists no sessions; gbtb and sistic take the same steps with rules of their own, and natgallery reads its "When:" prose instead. The first step is `shouldGenerateOccurrences` (`lib/occurrences/occurrence-classifier.ts`). A yes sets `is_recurring` and `recurrence_pattern`. `parseOccurrenceText` returns either concrete `occurrences` or `weekdays` plus a date range, and `generateOccurrences` expands the weekdays, capped at 366 days. The rows go on `event._pendingOccurrences`.
8. `upsertEvents` calls `applyOccurrenceAutoFix` for a recurring event with no rows. It asks DeepSeek for one session and applies it at confidence 80 or higher.
9. After the upsert, `persistPendingOccurrences` looks up each event id and calls `upsertOccurrences`. `defineSource` passes it as `upsertEvents`' `afterWrite` callback, so it gets only the rows that were written. It isolates failures per event. A recurring event with no rows is demoted to `is_recurring: false` so the site still shows it.
10. `autofix-buffer.ts`, `occurrence-fallback-stats.ts`, and the rule-failure and rule-read-failure records in `learned-rules.ts` collect what the orchestrator puts in the digest. A rule failure is one record per rule (`kind` date or price, source, `pattern_name`, first error, count), and it reaches Needs action through `health-history.ts`. A rule-read failure is one record per table and source (`kind` date, price or category, the last as source `all sources`), and reaches Needs action the same way. A candidate rule that throws while `validateRuleBeforePersist` judges it is only logged.

The handler registry in `date-handler.ts` has four keys: `sistic`, `sportshub`, `gbtb`, and `nparks`. The other sources call their own date parsers instead.

## File map

Regenerate the line counts with this command from `apps/scraper/src/lib`:

```sh
wc -l dates/*.ts occurrences/*.ts rules/*.ts autofix/*.ts jsonld/*.ts deepseek/date-thinking-policy.ts health/occurrence-fallback-stats.ts run/parse-step-mode.ts $(ls handlers/*.ts | grep -v -e '-price.ts' -e '_price-base.ts')
```

The slice has 60 files and 14,134 lines.
The slice has 60 files and 14,134 lines.

### Chain and shared parsers

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `lib/dates/date-handler.ts` | Handler chain, source registry, `ScheduleResult` to ISO | `extractDateTime`, `scheduleToISO`, `registerHandler` | 207 |
| `lib/dates/date-utils.ts` | ISO fast path, the month table and its regex, day strings, time and range helpers | `parseISODateTime`, `MONTH_MAP`, `MONTH_RE`, `ymd`, `ymdIfReal`, `ymdOrReport`, `parseTimeToHHMM`, `parseTimeRange` | 209 |
| `lib/dates/sgt-time.ts` | Luxon wrapper for every SGT conversion | `SGT`, `fromSGTWallClock`, `fromISO`, `fromDate`, `toUtcIso`, `sgtDateParts`, `sgtInstant`, `sgtDate`; on a day string: `sgtMidnightMs`, `addDays`, `weekdayOf`, `dayDiff` | 128 |
| `lib/dates/schedule-parser.ts` | Recurring, multi-session, dated-session-line, and grouped-date prose to one next date, with "today" and the year window taken from the SGT clock. A text that is only schedule is read with the grammar of `occurrence-text-parser.ts`; the two files import each other | `ScheduleResult`, `DAY_MAP`, `parseMultiSessionNotes`, `parseRecurringSchedule`, `parseEventDateExplicit`, `parseListedSessions` (eventbrite descriptions), `groupedSessionYear` | 1089 |
| `lib/deepseek/date-thinking-policy.ts` | Decides whether a raw date text needs thinking mode | `dateTextNeedsThinking` | 146 |

### Occurrences

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `lib/occurrences/occurrence-classifier.ts` | Does this text describe a recurring event | `shouldGenerateOccurrences` | 47 |
| `lib/occurrences/occurrence-text-parser.ts` | Session prose to occurrences or weekdays plus `schedulePattern`, and `slots` for a week with more than one time. Grouped dates take their year from `groupedSessionYear` | `parseOccurrenceText`, `parseDatedSchedule`; for `schedule-parser.ts` the grammar and `readPureLines`, `readPureDates`; `isOneRun` | 1612 |
| `lib/occurrences/occurrence-generator.ts` | Expand weekdays or nth-weekday into rows, read SGT clock from an ISO, SGT day of a run's last session, first and last day of a schedule, day and instant a session past midnight ends | `generateOccurrences`, `extractTimeFromISO`, `lastSessionDate`, `scheduleDays`, `sessionEndIso`, `sessionEndDay`, `runEndDay` | 249 |
| `lib/occurrences/pending-occurrences.ts` | Put the sessions of a row's date text on the row, the row's own days and times standing in for what the text leaves out | `attachPendingOccurrences`, `buildPendingOccurrences` | 43 |
| `lib/occurrences/persist-occurrences.ts` | Per-event fault-isolated write, orphan demotion; leaves an event alone that was confirmed meanwhile with another time | `persistPendingOccurrences` | 142 |
| `lib/occurrences/occurrence-backstop.ts` | One session from DeepSeek for a recurring event with no rows, inside `upsertEvents` | `applyOccurrenceAutoFix` | 114 |
| `lib/health/occurrence-fallback-stats.ts` | Counter for the non-atomic occurrence write path | `recordOccurrenceFallback`, `getOccurrenceFallbackHits`, `resetOccurrenceFallbackHits` | 22 |

### Learned rules and the DeepSeek backstop

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `lib/rules/learned-rules.ts` | What the learned-rule tables share. `ruleTableReads` is the per-run cached, shared and retried read all three use. `runSandboxedRules` runs a date or price rule, `checkRuleCandidate` is the gate before one is saved. The rule throws and failed reads of the run, for the digest | `ruleTableReads`, `runSandboxedRules`, `checkRuleCandidate`, `drainRuleFailures`, `drainRuleReadFailures`, `MAX_RULE_READS` | 316 |
| `lib/rules/rule-engine.ts` | Load, run, and save `date_format_rules`, and check what a rule returned | `loadRules`, `tryRules`, `saveRule`, `isCoveredByActiveRule`, `clearRuleCache`, `hashSuffix` | 234 |
| `lib/rules/rule-safety.ts` | `node:vm` sandbox for rule bodies and regexes | `runExtractSandboxed`, `safeRegexTest`, `isRuleBodySafe` (re-export) | 259 |
| `lib/rules/rule-validator.ts` | Self-check and regression check before a rule is saved | `validateRuleBeforePersist` | 279 |
| `lib/rules/active-rules.ts` | Count active rules for the digest | `getActiveRuleCount` | 44 |
| `lib/rules/date-rule-learning.ts` | Phase 2 of the date backstop: is a rule worth a call, the call, the gates, the save | `learnDateRule`, `RuleVerdict` | 136 |
| `lib/autofix/auto-fix.ts` | One raw date text to the dates to apply and the rule learned from it | `processAutoFix`, `AutoFixResult` | 60 |
| `lib/autofix/date-backstop.ts` | Mutate an event from the date answer. The price and occurrence backstops are in `lib/price/` and `lib/occurrences/` | `applyDateAutoFix` | 114 |
| `lib/autofix/autofix-buffer.ts` | Per-process buffer of autofix outcomes for the digest | `recordDateAutoResolved`, `recordDateNeedsReview`, `withdrawDateOutcome`, `drainAutoFix` | 127 |

`lib/rules/rule-safety.ts` re-exports `isRuleBodySafe` from `packages/rule-safety`. `learned-rules.ts` imports `isRegexPatternSafe` from that package directly.

### JSON-LD

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `lib/jsonld/jsonld-extractor.ts` | First `@type: "Event"` node of an HTML page, or its one node of an Event subtype | `extractEventJsonLd` | 83 |
| `lib/jsonld/detail-override.ts` | Ask for each event's own page, up to a cap, and take its start and end when they are half an hour or more off the listing's (luma, meetup). `onPage` gives the source each page for what else it reads there | `overrideFromDetailJsonLd` | 104 |
| `lib/jsonld/jsonld-event-safe.ts` | Placeholder-date predicate | `looksLikePlaceholderInstant` | 41 |
| `lib/jsonld/json-ld-authoritative-sources.ts` | Sources that `src/audit.ts` keeps out of DeepSeek autofix | `JSON_LD_AUTHORITATIVE_SOURCES` | 20 |

### Per-source handlers

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `handlers/eventbrite.ts` | Search result to row: Singapore filter, zone conversion, title date range; price and sold out from the ticket classes; which descriptions to fetch, and what one adds to the times | `isSingaporeEvent`, `eventbriteToEvent`, `toISOTimestamp`, `readTicketClasses`, `pricedTickets`, `selectDescriptionCandidates`, `applyDescribedTimes`, `endWithLastSession` | 443 |
| `handlers/onepa-description.ts` | The text of a onePA event from its place, what it says and the club that runs it, and the same text without the place, for the categories and the duplicate check (#853) | `describeOnepa`, `withoutPlace` | 49 |
| `handlers/sistic.ts` | `event_date` ranges with structured-year override | `parseSisticDate`, `parseDateField`, `handle` | 170 |
| `handlers/sistic-listing.ts` | A row of the SISTIC events API to an event, and the checks against the run that the row states | `sisticListingTimes`, `sisticListingToEvent`, `isWithinStructuredRun`, `contradictsStructuredStartYear`, `structuredRunHasEnded` | 161 |
| `handlers/sistic-detail.ts` | What the SISTIC event-detail API says of the ticket sale, the schedule and the sessions, except for the DeepSeek answer | `mapDetailToTicketFields`, `pageRun` and `applyPageRun` (the run by the listing and the page, one table), `parseDetailScheduleLocal`, `detailDeepSeekText`, `parseDetailTimeOnly`, `applyDetailSchedule`, `keepPageTimes`, `detailOccurrences`, `endByShows`, `isDatedByShows`, `sisticNeedsDetailTime`, `isScheduleText`, `hasCalendarDate`, `hasShowsOfOneDay` | 893 |
| `handlers/sistic-spelling.ts` | Rewrites a SISTIC schedule in a form that one page has as one that the parsers read (#868) | `spellSchedule` | 208 |
| `handlers/sistic-line-up.ts` | The weekly SISTIC shows without those that the line-up of the page leaves out, when it is sure to be the whole programme (#899) | `byLineUp` | 236 |
| `handlers/sistic-place.ts` | Where a SISTIC event takes place, and of a tour the part in Singapore (#872) | `placeOf`, `keepStopsInSingapore` | 171 |
| `handlers/foreign-places.ts` | Cities and halls abroad, for the SISTIC and National Gallery scrapers and the social posts | `FOREIGN_VENUE_TOKENS`, `namesForeignPlace`, `isForeignCity` | 81 |
| `handlers/singapore-towns.ts` | Towns and meeting places in Singapore, for the community names of the dedup and the trips of meetup (#893) | `TOWNS`, `PLACES` | 22 |
| `handlers/sportshub.ts` | Card date ranges, detail-page date, time, and midnight checks | `parseDateString`, `extractKallangDate`, `extractKallangTextCardTime`, `extractKallangJsonLdInstant`, `needsTimeEnrichment`, `handle` | 386 |
| `handlers/sportshub-listing.ts` | A card of the Kallang listing blob to a row, and the shows that a page names in cards | `parseCardListingJson`, `showsOnCards`, `BASE_URL` | 278 |
| `handlers/sportshub-detail.ts` | What a Kallang event page changes about its row: day, Dates panel, price, release text, a row per match, hour | `applyKallangDetail` | 235 |
| `handlers/sportshub-time.ts` | The order in which a Kallang page is asked for the hour of a show, and the end of a run of days without one | `applyKallangTime`, `settleClocklessRun` | 232 |
| `handlers/sportshub-dates-panel.ts` | The Kallang "Event Date" panel to calendar days | `extractKallangDatesPanel`, `splitMergedDateLine` | 451 |
| `handlers/sportshub-match-split.ts` | Split a multi-match page into one event per match | `splitKallangSeries`, `extractKallangPriceColumns`, `extractKallangEventTimesByDate`, `parseClock` | 432 |
| `handlers/sportshub-price-table.ts` | Ticket price from the category table | `extractKallangPriceTable`, `namesTicketPrices` | 91 |
| `lib/handlers/kallang-detail.ts` | An event's own part of its page, that part as text, and the on-sale signature | `kallangOwnPart`, `detailToText`, `dropPromoCarousels`, `dropEscapedDataLayer`, `onsaleSignature`, `assertSignatureConsistent` | 329 |
| `handlers/gbtb.ts` | Range, until, from, single, "Daily", "Ongoing" and "Every" weekday dates, short or spelled-out months, "today" in SGT. A day it cannot read returns null to the later layers. The year of a run whose weekdays are those of the year before (#868) | `parseDateRangeDetailed`, `inYearOfWeekdays`, `handle`, `showsAhead`, `attachRunSessions` | 451 |
| `handlers/gbtb-listing.ts` | An event of the gbtb calendar API to a row: the text of its spans, the `source_id`, the shows that are free by their title | `gbtbItemToEvent`, `gbtbInfoText`, `gbtbSourceId`, `GBTBItem`, `GBTBResponse`, `GBTB_SITE` | 100 |
| `handlers/nparks.ts` | Card date range and AM/PM time range | `parseDateRange`, `handle` | 101 |
| `handlers/nparks-listing.ts` | Listing cards to rows: title links, type and cost pill, days with their opening and closing time, free rule, page count | `parseEventCards`, `resolveNparksCardTimes`, `parseLastPage`, `normalizeEventType`, `slugFromPath` | 256 |
| `handlers/mandai.ts` | `dateLabels` to start, end, and occurrences | `parseMandaiDateLabels` | 273 |
| `handlers/mandai-filter.ts`, `handlers/mandai-source-url.ts` | Drop non-event cards, pick a working `source_url` | `isLikelyMandaiEvent`, `resolveMandaiSourceUrl` | 40, 82 |
| `handlers/esplanade-event.ts` | Sitemap URL filter, `__NEXT_DATA__` reader, US date format | `extractEsplanadeNextData`, `parseEsplanadeDate`, `parseEsplanadeIsoInstant`, `explainEsplanadeMiss`, `filterEsplanadeEventUrls` | 439 |
| `handlers/natgallery-when.ts`, `handlers/natgallery-ticket.ts` | "When:" prose block, days and hours of a festival programme, ticket price block | `extractWhenBlock`, `whenLineEndsOn`, `extractProgrammeTimes`, `readProgrammeSessions`, `extractTicketBlock`, `parseTicketPrice` | 255, 144 |
| `handlers/sentosa-listing.ts` | An event of the listing API, or of the listing the events page embeds, to a row: HTML strip, free rule, listing finder | `apiEventToEvent`, `jssItemToEvent`, `findEventListingComponent`, `parseResultCount`, `stripHtml` | 267 |
| `handlers/sentosa-page.ts` | An event page's embedded state to a row: its own event, never the `associatedEvents`; free rule for a whole page | `readSentosaPage`, `pageToEvent`, `sentosaEventSlug`, `readJssState` | 128 |
| `handlers/sentosa.ts`, `handlers/stb.ts` | Floor to SGT midnight, where an end before 6am is that of the night before; parse `MM-DD-YYYY` | `parseSentosaDate`, `parseSentosaEnd`, `parseDate` | 78, 22 |
| `handlers/visitsg-cards.ts` | visitsg listing cards to rows: entity decode, brace-walking extractor, free wording, `source_id` checked against the stored rows | `decodeEntities`, `extractCards`, `cardToEvent`, `cardEnd`, `isVisitSgFree`, `toSourceId`, `cardSourceIds` | 277 |
| `handlers/visitsg-venue.ts` | Which venue sites visitsg reads, and the dates and price of such a page: JSON-LD event, Singapore leg of a tour, offers, then body text | `venueOf`, `readVenuePage`, `applyVenuePatch` | 481 |
| `lib/run/parse-step-mode.ts` | `--mode` argv parsing for `src/index.ts` | `parseStepMode`, `VALID_MODES` | 47 |

## Data shapes

- `ScheduleResult` (`lib/dates/schedule-parser.ts:43`) is `{ date, start, endDate, end, endDay? }`. `date` and `endDate` are SGT `YYYY-MM-DD`. `start` and `end` are SGT `HH:MM`. `endDay` is the day an `end` in the small hours falls on, set only by a parser that knows it (#399). `RuleResult` in `lib/rules/rule-engine.ts:7` has the first four fields.
- `scheduleToISO` emits `YYYY-MM-DDTHH:MM:SS+08:00`. `DATE_POLICY` (`lib/deepseek/date-answer.ts`) emits the same form through `formatSgtIso`.
- The older range parsers (`handlers/nparks.ts`, `handlers/gbtb.ts`, `handlers/sistic.ts`) return UTC midnight ISO (`...T00:00:00.000Z`) for a date with no time. That instant is 08:00 SGT. `needsTimeEnrichment` in `handlers/sportshub.ts` treats it as a "no time" sentinel. `parseDate` in `handlers/stb.ts` returns SGT midnight (`...T00:00:00+08:00`), like `scheduleToISO` (#261).
- `OccurrenceInsert` (`packages/types/src/event.ts`) is `{ date, start_time, end_time }`. `start_time` is SGT `HH:MM`, not an instant.
- `OccurrenceTextResult` holds either `occurrences` or `weekdays` with `startTime`, `endTime`, `startDate`, `endDate`, and an optional `SchedulePattern`.
- `ScraperEvent` fields written here: `start_time`, `end_time`, `raw_date_text`, `is_recurring`, `recurrence_pattern`, `_pendingOccurrences`, `review_status`.
- `DateFormatRule` (`packages/types/src/event.ts`) mirrors a `date_format_rules` row. `extract_logic` is a JavaScript function body written by DeepSeek.
- `AutoFixResult` (`lib/autofix/auto-fix.ts`) carries `resolved` with the ISO pair, the `DateAnswer` behind it (`skipped`, `unanswered`, or `answered` with dates, confidence and response), and what became of the learned rule.

Tables:

| Table | Read by | Written by |
| --- | --- | --- |
| `date_format_rules` | `loadRules`, `getActiveRuleCount` | `saveRule` (upsert on `source, regex_pattern`) |
| `events` | `validateRuleBeforePersist` (samples), `persistPendingOccurrences` and `applyOccurrenceAutoFix` (id lookup) | `persistPendingOccurrences` (orphan demotion only) |
| `event_occurrences` | `applyOccurrenceAutoFix` (row count) | `upsertOccurrences` in `lib/store/upsert.ts`, called from `persistPendingOccurrences` |
| `deepseek_date_cache` | `askDate`, for `processAutoFix` and `applyOccurrenceAutoFix` | the same |

## Invariants and traps

- SGT arithmetic goes through `lib/dates/sgt-time.ts`. CLAUDE.md forbids raw `new Date(string)`, manual `+8h`, and `Intl` zone conversion. A day and an `HH:MM` become a `+08:00` string through `formatSgtIso` of `packages/types/src/time.ts`, which joins without checking: the caller makes sure both exist, as `scheduleToISO` does. Where a parser needs `new Date`'s reading of a text (a day past the end of its month rolls over), it passes the `Date` to `fromDate`.
- Handler order and the reason Layer 0 runs before rules: [data-pipeline.md section 2](../data-pipeline.md#2-datetime-extraction-self-healing-system) and [scraper-workflow.md section 2.3](../scraper-workflow.md#23-date-resolution).
- Learned rules are untrusted code. The three gates run before every save, and the sandbox runs on every execution: [data-pipeline.md section 1](../data-pipeline.md#1-key-patterns--learned-rule-safety--deepseek-accounting).
- Phase 2 runs only where the training text is the text rules later execute on: [scraper-workflow.md, "Where phase 2 may run"](../scraper-workflow.md#where-phase-2-may-run-and-what-gates-it).
- Cache rows need an explicit `created_at`, and confirming answers must be cached too: [data-pipeline.md section 3](../data-pipeline.md#3-database--tables-caches-invariants).
- A recurring event renders only through `event_occurrences`. That is why `persistPendingOccurrences` demotes an empty one: [web-architecture.md section 2](../web-architecture.md#2-query-layer--packagessupabase-client) and [scraper-workflow.md section 2.6](../scraper-workflow.md#26-occurrence-expansion--recurring-events).
- `generateOccurrences` caps every branch at 366 days. Do not move the cap inside one branch.
- `applyDateAutoFix` returns early when an event has more than one pending occurrence. Sports Hub `dates[]` rows depend on it.
- `tryRules` records a throwing rule as a failure and keeps going. Do not turn it back into a silent skip. A failed `date_format_rules` read is reported too, never cached as "no rules".
- Changing any parser, regex, table, or handler here is MODIFY in the CLAUDE.md sense and needs the four-step audit.
- `lib/handlers/` does no I/O. `tests/lib/handlers/no-io.test.ts` walks the runtime imports of every handler and fails on any module outside its pure list (`categorize`, `date-utils`, `html-utils`, `jsonld-event-safe`, `jsonld-extractor`, `occurrence-generator`, `occurrence-text-parser`, `schedule-parser`, `sgt-time`, `structure-warnings`, `luxon`, and `@sg-today/types`). A fetch or a database call belongs in `sources/`.

## Overlap and duplication

Full entries are in the findings file for this round.

- What DATE-02 left of the pasted occurrence block. gbtb: a run is open all seven days unless its text says "every", and an end without a clock time counts as midnight of the last day. sistic: it shares the days (`scheduleDays`), but an event is marked recurring only once it has a session, 00:00 UTC counts as no time, and a run without a first day gets no weeks. natgallery: the first session becomes the row's start, and a placeholder end is capped at a year.
- What DATE-06 left, because each differs from the shared one: the full month names in `handlers/mandai.ts`, the weekday table of `handlers/gbtb.ts`, and the month regexes with full names or `sept` (`schedule-parser.ts`, `handlers/gbtb.ts`, `handlers/sportshub.ts`, `onsale/onsale-parse.ts`).
- Eleven 12-hour clock parsers in eleven files of `lib/`. DATE-07 joined two that were equal.
- Nine `D Mon YYYY - D Mon YYYY` range parsers. DATE-08.
- `parseMultiSessionNotes` and `parseOccurrenceText` parse the same SISTIC notes with two grammars. DATE-09.
- Two JSON-LD walks. `extractEventJsonLd` picks one event of the page. `handlers/sportshub.ts` goes on to the next event when the first has no date it accepts. DATE-10.
- Two tag-strip chains in `parseMultiSessionNotes` that decode entities differently from `toPlainText`. DATE-12.
