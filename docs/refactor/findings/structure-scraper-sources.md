# Structure findings: scraper sources

Slice: the 17 files in `apps/scraper/src/sources/`. They hold 8,012 lines and 148 named functions. 14 functions are over 80 lines and 11 have more than 25 branches. None takes more than 5 parameters. Four files are over 500 lines: `sistic.ts` (1,250), `sports-hub.ts` (1,113), `eventbrite.ts` (776) and `stb.ts` (757). The longest function is `scrapeSportsHub` (695 lines, 121 branches, depth 7). Counted from `functions.tsv` and `files.tsv` with `grep apps/scraper/src/sources/ | awk`.

Three structural problems matter most.

1. The end of a scrape is an unwritten contract. 16 of 17 files call `upsertEvents` themselves, 10 call `persistPendingOccurrences`, 1 calls `reportAbandonedRows` and 7 call `recordFetchFailure`. Nothing makes a source do any of it. SSRC-01 moves the tail into one `defineSource` wrapper and makes the rest checkable by a guard test.
2. Fetch caps are silent. The slice has 20 fetch caps. 4 reach the digest, and only one of those says it is a budget truncation. SSRC-02 makes a cap impossible to write without a report.
3. Five scrape functions each do five jobs in one body, with shared mutable state. They are listing walk, mapping, detail parsing, DeepSeek backstop and the tail. The parsing is pure and synchronous in every case. It sits inside the async loops only because nothing pulled it out. SSRC-03 to SSRC-08 name the pieces and the `lib/handlers/` files they move to.

The first pass already covers the duplicated pieces (PIPE-01 to PIPE-19, DATE-02). This file does not repeat them. It says where each one plugs into the new shape.

### SSRC-01 One source contract, owned by `defineSource`, replacing the per-source tail
- kind: implicit-contract
- where: apps/scraper/src/runner.ts:6-89, apps/scraper/src/lib/orchestrator.ts:232-258, apps/scraper/src/sources/sports-hub.ts:1040-1053, apps/scraper/src/sources/sistic.ts:1243-1249, apps/scraper/src/sources/eventbrite.ts:770-775, apps/scraper/src/sources/gardens-by-the-bay.ts:318-324, apps/scraper/src/sources/stb.ts:239-240, apps/scraper/src/sources/nparks.ts:449-450, apps/scraper/src/sources/sentosa.ts:448-467, apps/scraper/src/sources/mandai.ts:396-410, apps/scraper/src/sources/esplanade.ts:417-422, apps/scraper/src/sources/national-gallery.ts:347-353, apps/scraper/src/sources/luma.ts:481-486, apps/scraper/src/sources/meetup.ts:346-351, apps/scraper/src/sources/nlb.ts:195-200, apps/scraper/src/sources/onepa.ts:255-258, apps/scraper/src/lib/upsert.ts:76, apps/scraper/src/lib/persist-occurrences.ts:36-39
- now: `ScraperFn` is `() => Promise<{found, created, updated}>`, so the type says nothing about what a source must do. Each source writes its own tail. PIPE-03 lists the gaps. Three more come from reading this slice. (a) Completeness is a property of one run, not of the source. sistic `break`s its page walk on an HTTP error (sistic.ts:965-983), sportshub falls back to legacy slugs (sports-hub.ts:424-435), and sentosa falls back to JSS (sentosa.ts:456-467). A static `listing: "complete"` flag, as PIPE-03 proposes, would run the abandoned-row check on those partial runs and report every unread row as abandoned. (b) `upsertEvents` takes the source key from `events[0].source` (upsert.ts:76) and never checks the rest. (c) CLAUDE.md rule 1 says a zero that is never legitimate must throw. Only mandai and natgallery throw. sportshub prints `ZERO events parsed` at `console.error` (sports-hub.ts:443-452) and then returns `{found: 0}` with status success, which is the 60-day failure shape the comment above it describes.
- target shape: keep `ScraperFn` and `runScraper` unchanged. Add one file, `apps/scraper/src/lib/run/source-run.ts` (`lib/source-run.ts` if D6 picks "after"), that turns a declarative spec into a `ScraperFn`. A source file then exports a spec and the `scrape<Name>` that `defineSource` returns.

  ```ts
  // lib/run/source-run.ts
  export interface SourceSpec {
    source: string
    /** Best case. The abandoned-row check runs only when this is "complete" AND the run stayed complete. */
    listing: "complete" | "partial"
    /** CLAUDE.md rule 1. An empty batch fails the run. */
    emptyIsError: boolean
    collect(ctx: SourceContext): Promise<ScraperEvent[]>
    /** After upsert and occurrence persistence. sentosa's stale-row sweep is the only user. */
    afterUpsert?(events: readonly ScraperEvent[], run: { complete: boolean }): Promise<void>
  }

  export interface SourceContext {
    readonly source: string
    /** PIPE-01's recorded fetch, bound to this source. A refusal or network error is already recorded. */
    fetchText(url: string, opts?: PoliteFetchOptions): Promise<Fetched<string>>
    fetchJson(url: string, opts?: PoliteFetchOptions): Promise<Fetched<unknown>>
    /** SSRC-02. Returns the first `cap` items and reports a budget truncation when more were eligible. */
    withinBudget<T>(items: readonly T[], cap: number, report: CapReport): T[]
    /** SSRC-02. A page walk or other limit cut the listing. Reports it and marks the run partial. */
    truncated(report: CapReport & { eligible?: number }): void
    /** recordStructureWarning with this source's key. */
    warn(w: Omit<StructureWarning, "source" | "count">): void
    /** This run read less than the listing for a reason the context cannot see (a fallback path). */
    markPartial(reason: string): void
  }

  export type Fetched<T> =
    | { ok: true, body: T, finalUrl: string }
    | { ok: false, status?: number, error?: string }

  export interface CapReport { selector: string, detail(eligible: number, cap: number): string, url?: string }

  export function defineSource(spec: SourceSpec, fetchImpl?: typeof politeFetch): ScraperFn
  ```

  `defineSource` runs, in order: `collect(ctx)`. Throw `EmptyBatchError` when the batch is empty and `emptyIsError` is set. Throw when any event's `source` differs from `spec.source`. Call `upsertEvents(events)` and `persistPendingOccurrences(source, events)`. Call `reportAbandonedRows(source, ids)` when `spec.listing === "complete"` and the context saw no recorded fetch failure, no truncation and no `markPartial`. Call `afterUpsert`. Return `{ found: events.length, created, updated }`. `found` keeps today's meaning. Every source today returns the length of the exact array it passed to `upsertEvents` (read in all 16 tails above). `persistPendingOccurrences` costs nothing for the five sources that skip it today. It issues no query for an event with no pending rows and `is_recurring` false (persist-occurrences.ts:36-39).

  `ALL_SOURCES` becomes a list of specs, and `fn` is derived as `defineSource(spec)`. A hand-written `fn` can no longer be listed. `index.ts:52` and `audit.ts:54-57` read `s.source` and `s.fn` and do not change.

  The stages every source goes through, as the shape `collect` should have. Each stage is a named function. The rule for where it lives is checkable, because pure stages go to `lib/handlers/` and `lib/handlers/` imports no I/O today. Only `recordStructureWarning` is imported there, by `sportshub-dates-panel.ts:53` and `sportshub-match-split.ts:38`.

  | Stage | Signature | File | I/O allowed |
  | --- | --- | --- | --- |
  | list | `list<Name>(ctx: SourceContext): Promise<Row[]>` | `sources/<key>.ts` | `ctx.fetch*` only |
  | parse a body | `parse<Name>Listing(body: string): Row[]`, or `parse<Name>Page(raw: unknown): Page \| null` for JSON (SSRC-09) | `lib/handlers/<key>-listing.ts` | none |
  | map | `<name>ToEvent(row: Row, …): ScraperEvent \| null` | `lib/handlers/<key>-listing.ts` | none |
  | dates | `extractDateTime(text, key)` plus the source's own accept predicate (first pass, "Not duplication") | `sources/<key>.ts` | rule-table read |
  | detail | `apply<Name>Detail(event: ScraperEvent, body: string): ScraperEvent[]` (one row, or several on a split) | `lib/handlers/<key>-detail.ts` | none |
  | enrich | `applyDateAutoFix`, `applyPriceAutoFix`, `extractOnSale`, `loadKnownOnSaleIds`, run with `mapWithConcurrency` (PIPE-04) | `sources/<key>.ts` | DeepSeek, DB |
  | occurrences | `attachRecurringOccurrences(event): void` (PIPE-02, DATE-02) | `lib/occurrence-generator.ts` | none |
  | upsert, persist, report | `defineSource` | `lib/run/source-run.ts` | DB |

  A heavy source then reads like this (sportshub, after SSRC-03).

  ```ts
  export const sportsHubSource: SourceSpec = {
    source: "sportshub",
    listing: "complete",
    emptyIsError: false, // step 4 flips it
    collect: collectSportsHub,
  }
  export const scrapeSportsHub = defineSource(sportsHubSource)

  async function collectSportsHub(ctx: SourceContext): Promise<ScraperEvent[]> {
    const listed = await listSportsHub(ctx)
    await applyKallangDatePipeline(listed)
    const events = await readKallangDetails(ctx, listed)
    await mapWithConcurrency(events.filter(needsKallangAutofix), DEEPSEEK_CONCURRENCY, (e) => applyDateAutoFix(e, "sportshub"))
    await extractKallangReleaseTimes(events)
    events.forEach(attachRecurringOccurrences)
    return events
  }
  ```

  The occurrence stage stays a call the source makes. Calling it for every source from `defineSource` would start generating occurrences for nlb, onepa, nparks, visitsg, sentosa and mandai, which is a behaviour change.

  Relation to PIPE-03. Build on it, with two replacements. PIPE-03 puts the tail in `runScraper` and changes what a source returns. That changes three callers (`runScrapers`, `index.ts:94`, `audit.ts:57`) and every source test that asserts on the mocked `upsertEvents`. `upsertEvents` appears 342 times across 33 test files (`rg -c upsertEvents tests/sources` plus three `tests/lib` files). `defineSource` keeps the `upsertEvents` call inside the `ScraperFn`, so those tests pass unchanged while each source moves. PIPE-03's static `listing` field stays as the best case, and the per-run completeness from the context is added on top of it.
- steps:
  1. Add `lib/run/source-run.ts` and `tests/lib/source-run.test.ts`. The test covers an empty batch with `emptyIsError` (throws), `found === events.length`, a mixed-source batch (throws), the abandoned check skipped after a recorded fetch failure, a truncation or `markPartial`, and `afterUpsert` receiving `complete`. No source uses it yet.
  2. Move sources one per commit, sportshub first because it has all three tail calls. Replace the tail with `defineSource`. Leave `listing: "partial"` everywhere except sportshub, so no new warnings appear. Each source's existing test file stays green unchanged.
  3. Type `ALL_SOURCES` as `readonly SourceSpec[]` and derive `fn`. Add `tests/sources/source-contract.test.ts`. It fails when a `sources/*.ts` file imports `upsert.js`, `persist-occurrences.js`, `abandoned-rows.js` or `fetch-failure-stats.js`, or calls `politeFetch` or global `fetch` (the last two land with PIPE-01). The guard that `lib/handlers/` does no I/O is added by #143 (T9), so it is not added here.
  4. Set `emptyIsError: true` per source, one commit each, for every source except activesg, reddit and mandai (mandai keeps its 403/429 skip until the owner decides). This is a behaviour change. A dead source moves from the zero-found line to the failed list, and `zero-streaks.ts:55` skips failed rows, so its "days dry" count stops growing. Check that with the email owner before the first flip. For visitsg this step is the fix for #120, and mandai's 403/429 is #119; each lands first on its own fix branch. This step changes existing output. It waits for decision D10 in #69 and is not done by default.
  5. Set `listing: "complete"` for each source whose listing is never capped (candidates are sistic, mandai, visitsg and natgallery, not esplanade, luma, eventbrite or meetup, as PIPE-03 says). Each one ADDs abandoned-row warnings, so each needs the owner's go-ahead. Wiring the abandoned-row check is the fix for #75. It lands first on its own `fix/75` branch. This finding does not change behavior. When a source moves to `defineSource`, it gets `listing: "complete"` only if #75 already wired it.
  6. In the same commit as step 3, rewrite the CLAUDE.md sentence on `reportAbandonedRows` and "scrapers are thin". Rewrite `docs/scraper-workflow.md` §2.2 and §4.1 together with `docs/scraper-workflow.zh-CN.md` (bilingual rule).
- pinned by: `tests/runner.test.ts`, `tests/lib/orchestrator.test.ts`, `tests/scraper-schedule.test.ts`, `tests/lib/abandoned-rows.test.ts`, `tests/lib/persist-occurrences-orphan-guard.test.ts`, and every `tests/sources/*.test.ts` that mocks `upsertEvents`. Add `tests/lib/source-run.test.ts` first.
- depends on: none to start. PIPE-01 lands first in P3 as a standalone `fetchRecorded(source, url)`, and SSRC-01 wraps it in `ctx.fetchText` and `ctx.fetchJson`. That way the source key is bound once and the context can count failures. PIPE-02's helper becomes the occurrences stage.
- size: about 120 lines added in one new file, about 70 tail lines removed / 17 sources, `orchestrator.ts`, 2 test files, 4 docs
- risk: medium. Steps 1 to 3 change no row and no digest line. Step 4 is a deliberate signal change, one commit per source. Step 5 follows #75. No parser, rule or allow-list changes.
- verdict: do. It is the design that makes "thin" checkable, and it lets each source move without touching its tests.

### SSRC-02 Every fetch cap reports itself, through one helper
- kind: implicit-contract
- where: listing caps at apps/scraper/src/sources/eventbrite.ts:246 and 251, apps/scraper/src/sources/gardens-by-the-bay.ts:19 and 69, apps/scraper/src/sources/meetup.ts:21 and 274, apps/scraper/src/sources/nlb.ts:10 and 112, apps/scraper/src/sources/onepa.ts:14 and 238, apps/scraper/src/sources/nparks.ts:14 and 315, apps/scraper/src/sources/sports-hub.ts:55 and 426, apps/scraper/src/sources/heritage.ts:34, apps/scraper/src/sources/sistic.ts:151 and 1112-1122, apps/scraper/src/sources/sentosa.ts:157-158 and 177. Detail caps at apps/scraper/src/sources/eventbrite.ts:19 and 529, apps/scraper/src/sources/eventbrite.ts:30 and 444-449, apps/scraper/src/sources/gardens-by-the-bay.ts:24 and 230, apps/scraper/src/sources/nparks.ts:19 and 396-409, apps/scraper/src/sources/sports-hub.ts:57, 542 and 965-974, apps/scraper/src/sources/sistic.ts:156 and 735-772, apps/scraper/src/sources/esplanade.ts:62 and 352-366, apps/scraper/src/sources/stb.ts:358 and 527, apps/scraper/src/sources/luma.ts:96 and 392, apps/scraper/src/sources/meetup.ts:26 and 223
- now: 20 caps. Four reach the digest. sistic's `listingPagination` and `detailFetchBudget`, sportshub's `MAX_DETAIL_FETCHES` and esplanade's budget warning. Only esplanade sets `truncation: "budget"`, so the other three are filed as parser breaks. Two more log to the console only (eventbrite.ts:444-448, nparks.ts:402-409). Fourteen are silent. Three examples show the cost. sportshub's warning fires at `toEnrich.length >= MAX_DETAIL_FETCHES` on the already-sliced list, so it fires at exactly 100 even when nothing was dropped. stb's `ENRICH_FETCH_LIMIT` counts pages that changed an event, not pages fetched (stb.ts:527, 557, 605), so the fetch count has no bound and the name says the opposite (#96, reproduced). sentosa asks for `pageNumber: 1, pageSize: 9` per month and logs `resultCount` without comparing it (sentosa.ts:157-158, 177), while its own comment says a scrape "typically returns 7-9 rows" (sentosa.ts:9-14). Inferred, not measured: a month with more than 9 events loses the rest (filed as #97, which needs one live request to confirm).
- target shape: `ctx.withinBudget(items, cap, report)` for slices and `ctx.truncated(report)` for page walks, both on `SourceContext` (SSRC-01). Both record `truncation: "budget"` and mark the run partial. A page walk calls `ctx.truncated` when it exits on the cap while upstream still says there is more (`continuation` in eventbrite, `hasNextPage` in meetup and nlb, `totalPages` in gbtb, `resultCount` in sentosa, `total_records` in sistic). Guard test in `tests/sources/source-contract.test.ts`. Every `const MAX_*` and `*_LIMIT` in `sources/*.ts` must appear in a `withinBudget(` or `truncated(` call in the same file.
- steps:
  1. Move the four reporting sites onto the helper. Keep each `selector` and `detail` string byte for byte. `health-history.ts:126` keys a signal on `truncation`, `selector` and `detail`, so the move from break to budget resets each history once. Say so in the commit.
  2. Convert the console-only and silent caps one commit per source. Each ADDs a digest line only on a run where the cap binds. This is an intended new signal and changes no existing output. It gets its own commit, and the PR description lists the new lines.
  3. Rename stb's limit to what it counts (`ENRICH_APPLY_LIMIT`), or bound the fetches. Pick the rename. Bounding the fetches is the fix for #96. It lands first on its own `fix/96` branch. This finding does not change behavior.
  4. For caps that guard DeepSeek spend or upstream load (eventbrite `MAX_DESC_FETCHES`, luma, meetup), the owner picks between raising the cap and living with a daily budget line. `truncation: "upstream"` is not available, because a guard test pins luma as its only user.
- pinned by: `tests/sources/sistic-pagination-cap.test.ts`, `tests/lib/sistic-on-sale.test.ts:372`, `tests/lib/sports-hub-onsale.test.ts`, `tests/sources/esplanade.test.ts`, `tests/lib/health-history.test.ts:81-87`, `tests/lib/email-health-summary.test.ts:224`, `tests/lib/structure-warnings.test.ts`. Add `tests/lib/source-run.test.ts` cases for `withinBudget` at cap minus 1, cap and cap plus 1.
- depends on: SSRC-01
- size: about 60 lines changed / 12 source files, 1 test file
- risk: medium. No row changes. New digest lines appear wherever a cap binds today, and that is the point. The sentosa claim (#97) needs one live request to confirm, which needs the owner's go-ahead.
- verdict: do.

### SSRC-03 Split `scrapeSportsHub` into a listing reader, a pure detail reader and a time-strategy table
- kind: long-function
- where: apps/scraper/src/sources/sports-hub.ts:360-1054 (`scrapeSportsHub`), apps/scraper/src/sources/sports-hub.ts:112-359 (listing parsers), apps/scraper/src/sources/sports-hub.ts:1071-1113 (`readSportsHubLiveListing`)
- now: 695 lines, 121 branches, depth 7, five closures (`fetchListing`, `collect`, `needsTime`, `mergeDateWithTime`, `sgtDateComponents`) and four collections shared across the body (`inserts`, `seen`, `toEnrich`, `matchSplits`). The detail loop alone is lines 547-903. It reads date drift, the on-sale signature, the Dates panel, the price, the per-match split and a seven-step time chain, all inside one `batch.map` callback whose early `return`s decide which later steps run. Example: to find where a concert's final `start_time` comes from, a reader traces nine assignments (lines 477, 591, 644, 746, 767, 810, 837, 863, 886). Whether the last five run depends on `panelResolved` (639-640), the split `return` (728) and a regex for an AEM marker (793). The comment at 940-945 counts "EIGHT" with line numbers that no longer match. Everything between the fetch at 555 and the catch at 891 is synchronous and pure apart from structure warnings. `readSportsHubLiveListing` repeats the AEM fetch with its own headers (1072-1078) and the detail fetch-and-split (1083-1111).
- target shape:
  - `lib/handlers/sportshub-listing.ts` (move). `parseCardListingJson(html: string): ScraperEvent[]`, `cardToEvent`, `aemSlug`, `dayAfter`, `decodeHtmlEntities`, `parseEventCards(html: string): EventInsert[]`, `resolveUrl`, `slugFromHref`, `EVENTS_URL`.
  - `lib/handlers/sportshub-detail.ts` (new, pure).
    - `applyKallangDetail(event: ScraperEvent, html: string): ScraperEvent[]`. It copies `event`, then runs the steps below in today's order. It returns the split rows when `splitKallangSeries` returns some, else `[copy]`.
    - `applyKallangDateDrift(event: ScraperEvent, html: string): void`, lines 580-599.
    - `stashKallangOnSaleSignature(event: ScraperEvent, html: string): void`, lines 629-635. It runs before the panel, as today.
    - `applyKallangDatesPanel(event: ScraperEvent, panel: KallangDatesPanel | null): { panelResolved: boolean }`, lines 637-690.
    - `applyKallangPrice(event: ScraperEvent, html: string): void`, lines 706-711.
  - `lib/handlers/sportshub-time.ts` (new, pure).
    - `mergeDateWithTime(existingISO: string | null, newDate: string): string`, from the closure at 507-529.
    - `sgtDateComponents(iso: string)`, from 538-540.
    - `resolveKallangTime(html: string, base: { start_time: string, end_time: string | null }): KallangTime | null`, where `KallangTime = { start_time: string, end_time?: string | null, via: KallangTimeVia }`.
    - The order lives in `KALLANG_TIME_STRATEGIES: readonly KallangTimeStrategy[]`, with `KallangTimeStrategy = (page: { html: string, text: string }, base) => KallangTime | "stop" | null`. The entries are `jsonLdInstant` (744-752), `eventTimePanel` (762-772), `aemTemplateStop` (793), `showTime` (798-816), `doorsOpen` (822-844), `dailyHours` (847-874) and `heldAt` (877-890). `"stop"` is a real outcome. The AEM guard stops the chain, and so does an invalid hour in `doorsOpen` (835 `return`s), while an invalid hour in `showTime` falls through. A table makes that difference visible, where today it hides in which branch says `return`.
  - `sources/sports-hub.ts` keeps I/O. `listSportsHub(ctx): Promise<ScraperEvent[]>` holds Path A, the DOM fallback and Path B (402-435). `applyKallangDatePipeline(events)` holds 472-479. `readKallangDetails(ctx, events): Promise<ScraperEvent[]>` does `ctx.withinBudget` for the cap, `mapWithConcurrency(…, 5)` for each fetch plus `applyKallangDetail`, a `resolveKallangTime` call when the row is not panel-resolved and still `needsTimeEnrichment`, and the flatten and dedupe from 910-921 in listing order. `extractKallangReleaseTimes(events)` holds 958-996. `collectSportsHub` is the 10-line body shown in SSRC-01.
  - `readSportsHubLiveListing` calls `fetchAemListing(ctx)` and `fetchKallangDetailHtml(ctx, url)` from the same file. It keeps its own fail-safe rules (throw on a listing failure, keep the listing id on a detail failure).
- steps:
  1. Add a characterization test first. `tests/sources/sports-hub-detail-characterization.test.ts` drives `scrapeSportsHub` over every page in `tests/fixtures/kallang/` and `tests/fixtures/sportshub/` with a mocked fetch and snapshots the rows passed to `upsertEvents`.
  2. Move the listing parsers to `sportshub-listing.ts`. Re-export them from `sources/sports-hub.ts` so the four test files that import them stay unchanged.
  3. Lift the two closures to `sportshub-time.ts` and the time chain into `resolveKallangTime` with the strategy table. Keep every regex byte for byte. The snapshot from step 1 must not move.
  4. Lift the rest of the detail body into `applyKallangDetail`. The detail loop becomes a fetch plus one call.
  5. Extract `listSportsHub` and `extractKallangReleaseTimes`, then move to `defineSource` (SSRC-01) and `ctx.withinBudget` (SSRC-02).
  6. Point test imports at the handler files and drop the re-exports. Update the sportshub time-strategy order in `docs/scraper-workflow.md` and its zh-CN copy, which still lists "JSON-LD → daily-operating-hours → held/scheduled → Show Time".
- pinned by: `tests/sources/sports-hub.test.ts` (45 tests), `tests/sources/sports-hub-aem.test.ts` (19), `tests/sources/sports-hub-fixture.test.ts`, `tests/sources/sports-hub-match-split.test.ts`, `tests/lib/sports-hub-fetch-telemetry.test.ts`, `tests/lib/sports-hub-onsale.test.ts`, `tests/lib/handlers/sportshub*.test.ts`. Add the step 1 snapshot first.
- depends on: SSRC-01 for step 5, PIPE-04 for the concurrency call. Step 3 and SSRC-10 together cover and replace PIPE-12. This finding is the sportshub half. The 12-hour math stays inside the sportshub strategies with its own guards, so it is not shared.
- size: about 680 lines moved, `scrapeSportsHub` from 695 to about 60 lines / 4 source files, about 6 test files re-pointed
- risk: medium. Steps 2 to 4 are moves. They do not change what any parser accepts. The hazard is order. The on-sale signature is stashed before the split, and a split skips the time chain. The step 1 snapshot pins both. The ADD-only rule is not engaged unless a regex changes on the way, and none should.
- verdict: do.

### SSRC-04 Split `fetchDetailTime` into pure steps around the DeepSeek call, and give `scrapeSistic` one row type instead of three side tables
- kind: long-function
- where: apps/scraper/src/sources/sistic.ts:36-53 (`formatErrorReason`, frozen, not edited), 338-355 (`fetchDetail`), 373-681 (`fetchDetailTime`), 712-852 (`enrichWithDetailTimes`), 928-1250 (`scrapeSistic`)
- now: `fetchDetailTime` is 309 lines with 66 branches and five strategies. Step 2 (466-655) is a 190-line DeepSeek cache-call-apply block between two cheap pure steps. The function also takes an out-parameter (`rawSink`, 376-381) because its return type could not grow. Its outer `catch {}` (677-679) swallows network errors from `fetchDetail`, which only records non-OK statuses (346-352), so a detail-API network outage is silent (#94, reproduced). `scrapeSistic` is 323 lines. It keys three side tables by alias or array index (`aliasMap` 944, `boundsMap` 948, `needsAutoFix` 941), and a fourth (`detailMap`, 1142) is filled by a callee through a parameter. Example: to learn why an event lost its `end_time`, a reader follows `aliasMap` to an index, into `enrichWithDetailTimes`, into five strategies, and back to "Fix B" (834-842). The price-floor pass (1160-1202) is a pure decision written inline. `formatErrorReason` has no production caller (`rg formatErrorReason` finds only its test).
- target shape:
  - `lib/handlers/sistic-detail.ts` (new, pure).
    - Moved as they are: `isScheduleText`, `hasCalendarDate`, `normalizeOverflowTime`, `isWithinStructuredRun`, `contradictsStructuredStartYear`, `parseOnSaleDate`, `mapDetailToTicketFields`, `splitIso` and the `SisticDetailResponse` type.
    - `parseDetailScheduleLocal(detail: SisticDetailResponse, bounds: RunBounds): ScheduleResult | null` holds steps 1 and 1b (390-462).
    - `detailDeepSeekText(detail: SisticDetailResponse): string | null` holds step 2's gate and prompt text (466-488).
    - `parseDetailTimeOnly(detail: SisticDetailResponse): ScheduleResult | null` holds steps 3 and 4 (659-674).
    - `applyDetailSchedule(event: ScraperEvent, schedule: ScheduleResult, nowMs: number): void` holds 789-842, with the clock passed in.
    - `selectDetailCandidates(rows: readonly SisticRow[], knownOnSaleIds: Set<string> | undefined): { candidates: SisticRow[], forTime: number, forOnSale: number }` holds 735-751. The cap moves to `ctx.withinBudget`.
    - `dropExpired(events: ScraperEvent[], nowMs: number): ScraperEvent[]` holds 1220-1224.
  - `lib/handlers/sistic-price.ts` gains `sisticDetailPriceFloor(event: ScraperEvent, detail: SisticDetailResponse | undefined): number | null`, the 1160-1202 cascade. This is an ADD to an existing file.
  - `lib/handlers/sistic-listing.ts` (new, pure).
    - `pickSisticListingTimes(extracted: ScheduleResult | null, ev: SisticListingRow, today: Date): { start: string, end: string | null, missed: boolean }` holds 1024-1055.
    - `sisticListingToEvent(ev: SisticListingRow, sourceId: string, times): ScraperEvent` holds 1057-1091.
  - `sources/sistic.ts` keeps I/O.
    - `interface SisticRow { event: ScraperEvent, alias: string, bounds: RunBounds, needsAutoFix: boolean, detail?: SisticDetailResponse }` replaces the four tables.
    - `listSistic(ctx): Promise<SisticListingRow[]>` holds the page walk (953-1100) and the pagination report.
    - `resolveDetailSchedule(detail, bounds, alias): Promise<ScheduleResult | null>` is `parseDetailScheduleLocal(...) ?? (await askDetailDeepSeek(...)) ?? parseDetailTimeOnly(detail)`. That is today's order, because steps 1 and 1b return before step 2 and a step-2 miss falls through to steps 3 and 4.
    - `askDetailDeepSeek` keeps lines 476-654 unchanged until PIPE-09 replaces it.
    - `collectSistic` lists, maps to rows, fetches details for the candidates, applies ticket fields, price floor and occurrences (SSRC-05), drops expired rows, runs autofix and returns.
  - `fetchDetailTime(alias, bounds)` stays exported as `fetchDetail` plus `resolveDetailSchedule`, without `rawSink`, so its roughly 20 test assertions stay valid.
- steps:
  1. `formatErrorReason` has no production caller. It is frozen: it stays in `sources/sistic.ts`, step 2 does not move it, and P8 decides. Its `describe` block (sistic.test.ts:2390-2421) stays with it.
  2. Move the pure helpers named above to `sistic-detail.ts` and `sistic-listing.ts`, with re-exports from `sources/sistic.ts`.
  3. Extract `parseDetailScheduleLocal`, `detailDeepSeekText` and `parseDetailTimeOnly`. Keep each strip expression as it is. Steps 1b and 2 decode `&amp;` and `&nbsp;`, while steps 3 and 4 only strip tags (448-452 against 660 and 669). Merging them would be a MODIFY.
  4. Extract `applyDetailSchedule` and `sisticDetailPriceFloor`.
  5. Introduce `SisticRow`. `enrichWithDetailTimes` keeps its current signature as an adapter over rows for the 78 assertions that call it. A later commit re-points those tests and deletes the adapter and `rawSink`.
  6. Move to `defineSource` and `ctx.fetchJson`. Recording network errors on the detail API is the fix for #94. It lands first on its own `fix/94` branch. This finding does not change behavior.
- pinned by: `tests/sources/sistic.test.ts` (110 tests, including the cached-negative-answer cases for `fetchDetailTime`), `tests/sources/sistic-fixture.test.ts`, `tests/sources/sistic-pagination-cap.test.ts`, `tests/lib/sistic-fetch-telemetry.test.ts`, `tests/lib/sistic-on-sale.test.ts`, `tests/lib/handlers/sistic-price.test.ts`, `tests/lib/handlers/sistic.test.ts`. Add a direct test of `parseDetailScheduleLocal` over the payloads in `tests/sources/sistic-fixture.test.ts` before step 3.
- depends on: SSRC-01 and SSRC-02 for step 6, PIPE-09 for the DeepSeek block, PIPE-11 for the hand-built `+08:00` strings inside `applyDetailSchedule`, which move unchanged.
- size: about 450 lines moved, `scrapeSistic` from 323 to about 70 lines, `fetchDetailTime` from 309 to about 10 / 4 source files, about 5 test files
- risk: medium. Moves only. The DeepSeek block is not rewritten here, so cache keys, floors and the "remember on both exits" rule stay where they are. Recording detail-API network errors belongs to #94.
- verdict: do.

### SSRC-05 sistic fetches the same detail payload twice, the second time one event at a time
- kind: mixed-responsibility
- where: apps/scraper/src/sources/sistic.ts:859-926 (`generateSisticOccurrences`), apps/scraper/src/sources/sistic.ts:1142-1143 and 1217, apps/scraper/src/sources/sistic.ts:324-337 (the `fetchDetail` header)
- now: `enrichWithDetailTimes` fills `detailMap` with every payload it fetched. Then `generateSisticOccurrences(inserts, aliasMap)` is called without it and calls `fetchDetail(alias)` again for each event that passes `shouldGenerateOccurrences` (881). Those calls run in a plain `for … await` loop, one at a time. The header of `fetchDetail` says it was extracted so the two callers "share ONE code path" and the same alias would not cost two calls. They share the function but still pay the request twice. Its `catch { continue }` (883-887) also drops a network failure.
- target shape: `generateSisticOccurrences(rows: SisticRow[], fetchMissing: (alias: string) => Promise<SisticDetailResponse | null>)`. It reads `row.detail` first and fetches only rows that have none. Rows are read the same way, so occurrence output does not change.
- steps:
  1. Add a test to `tests/sources/sistic.test.ts`. A recurring event whose detail was fetched during time enrichment must cause exactly one detail request in a whole `scrapeSistic` run.
  2. Pass the payload map through. Fall back to a fetch only for rows without a payload.
- pinned by: `tests/sources/sistic.test.ts` (`generateSisticOccurrences` cases), `tests/lib/sistic-fetch-telemetry.test.ts`, `tests/lib/persist-occurrences-orphan-guard.test.ts`
- depends on: none. It is simpler after SSRC-04 step 5.
- size: about 10 lines / 1 file plus 1 test
- risk: low. Same payload, fewer requests. The count saved per run was not measured. It equals the number of events that pass `shouldGenerateOccurrences` and already have a payload (inferred).
- verdict: this is a defect in itself, filed as #93. Fix it test first on the `fix/93` branch.

### SSRC-06 Split `scrapeEventbrite`, and type the search result at the boundary instead of `any`
- kind: long-function
- where: apps/scraper/src/sources/eventbrite.ts:284-776 (`scrapeEventbrite`), 33-130 (three detail fetchers), 248-278 (`searchEventbrite`)
- now: 493 lines, 109 branches. Search results are `any` at five sites (248, 249, 272, 291, 296), so every field read in the mapping loop (325-408) is unchecked. The loop rebuilds a 23-entry `MONTH_NAMES` table for each result (339-363) to read an end date out of the title. Description candidates carry an index into `rawEvents` and `allEvents`, two arrays over the same objects (486-501, 530, 543). The description block (503-732) has three exits that write the same `raw_date_text` excerpt (555-556, 612-613, 649-650) and holds the DeepSeek flow that PIPE-09 names. The three detail fetchers each end in `if (!res.ok) return null` and a bare `catch { return null }` (36, 49, 64, 67, 101, 127). An image, description or price refusal is indistinguishable from "none", which is CLAUDE.md rule 2.
- target shape:
  - `lib/handlers/eventbrite.ts` (new, pure).
    - `interface EventbriteResult` with every field optional except `id`.
    - `parseEventbriteResult(raw: unknown): EventbriteResult | null`.
    - `eventbriteToEvent(eb: EventbriteResult, opts: { onSaleColumn: boolean }): ScraperEvent` holds 332-407. The env read stays in the caller.
    - `titleRangeEndDate(title: string): string | null` holds 364-375, with the month table hoisted.
    - `priceFromTicketClasses(data: unknown): EventbritePrice | null` holds 103-126.
    - `selectDescriptionCandidates(pairs: readonly { eb: EventbriteResult, event: ScraperEvent }[]): DescriptionCandidate[]` holds 482-501.
    - `applyDescriptionSchedule(event: ScraperEvent, parsed: ScheduleResult, apiStartDate: string | undefined, description: string): void` holds 542-560.
    - `appendDescriptionExcerpt(event: ScraperEvent, description: string): void` replaces the three copies.
    - Moved as they are: `toISOTimestamp`, `isSingaporeEvent`, `isSingaporeEventDetail`, `hasLocationSignal`, `isLocatedInSingapore`, `isMidnightUTC`, `SINGAPORE_PLACE_ID`.
  - `sources/eventbrite.ts` keeps `listEventbrite(ctx): Promise<EventbriteResult[]>` (the two searches, the merge and the two location warnings, 296-323 and 410-421), the image, price and description fetchers on `ctx.fetchJson` with `ctx.withinBudget` for both caps, the DeepSeek block until PIPE-09, and `collectEventbrite`.
- steps:
  1. Add `parseEventbriteResult` with a test built from the search fixtures already in `tests/sources/eventbrite.test.ts`. Use it at the boundary in `searchEventbrite`. No behaviour change, but `any` is gone.
  2. Move the pure helpers listed above, with re-exports for the existing test imports.
  3. Extract `eventbriteToEvent`, `titleRangeEndDate` and `priceFromTicketClasses`.
  4. Extract `selectDescriptionCandidates`, `applyDescriptionSchedule` and `appendDescriptionExcerpt`. Replace the index-coupled arrays with `{ eb, event }` pairs.
  5. Move to `defineSource` and `ctx.fetchJson`. This records detail-fetch failures and ADDs digest lines. This is an intended new signal and changes no existing output. It gets its own commit, and the PR description lists the new lines.
- pinned by: `tests/sources/eventbrite.test.ts` (94 tests, including `toISOTimestamp`, `isSingaporeEvent` and price cases), `tests/lib/inline-rule-learning-text.test.ts` (it reads this file's text, so check it after each move), `scripts/retire-non-sg-eventbrite.ts`, which imports `isSingaporeEventDetail` and must be re-pointed.
- depends on: SSRC-01 and SSRC-02 for step 5, PIPE-09 for the DeepSeek block, DATE-06 for the month table, PIPE-11 for `toISOTimestamp`'s `Intl` math, which moves unchanged.
- size: about 250 lines moved, `scrapeEventbrite` from 493 to about 80 (about 260 until PIPE-09 lands) / 3 files plus 1 script
- risk: medium. Moves and a boundary type. `parseEventbriteResult` must accept every shape the current code tolerates. Make it permissive and drop only results with no `id`, which today become `"undefined"` source ids. That one case is a behaviour change, so give it its own commit and test. This step changes existing output. It waits for decision D10 in #69 and is not done by default.
- verdict: do.

### SSRC-07 gbtb queries the DB once per "Until X" item inside the page loop and ignores the error
- kind: mixed-responsibility
- where: apps/scraper/src/sources/gardens-by-the-bay.ts:62-325 (`scrapeGBTB`), 124-141 (the per-item read), 128-133 and 167-172 (the same source id built twice), 180-182 (free rule), 259-316 (occurrence variant)
- now: 264 lines, 58 branches, depth 6. The listing loop fetches, parses, decides the date kind, awaits a Supabase read for each "until" item, maps the event and checks the last page, all in one body. The read is `const { data: existing } = await supabase…maybeSingle()` (134-139), so a read error leaves `existing` null and the start collapses to the end date (140). `upsertEvents` does not protect `start_time` from being overwritten (module doc, step 5), so one transient DB error rewrites every running exhibition's start to its last day (#95, reproduced). The source id expression is written twice. The free rule mixes a phrase regex with a title allow-list in one expression. A failed listing request breaks the loop silently, filed as #71.
- target shape:
  - `lib/handlers/gbtb-listing.ts` (new, pure).
    - The `GBTBItem` and `GBTBResponse` types.
    - `gbtbSourceId(item: GBTBItem): string | null`.
    - `gbtbInfoText(item: GBTBItem): string`.
    - `isGbtbFree(title: string, infoText: string, description: string | null): boolean`.
    - `gbtbItemToEvent(item: GBTBItem, times: { start: string, end: string | null }): ScraperEvent`.
    - `gbtbImageUrl(item: GBTBItem): string | null`.
  - `sources/gardens-by-the-bay.ts` keeps I/O.
    - `listGbtb(ctx): Promise<GBTBItem[]>` holds the page walk and `ctx.truncated` on `totalPages`.
    - `loadStoredStartTimes(ids: string[]): Promise<Map<string, string>>` is one `.in("source_id", ids)` query for all "until" items that throws on error.
    - `resolveGbtbTimes(infoText: string, sourceId: string, stored: Map<string, string>): Promise<{ start: string, end: string | null, needsAutoFix: boolean }>` holds 112-154.
    - The detail-price loop runs on `ctx.withinBudget` and `mapWithConcurrency`.
    - `collectGbtb` ends with the occurrence stage.
- steps:
  1. Add a test to `tests/sources/gbtb.test.ts`. Two "until" items must issue one events read. Failing the run on a read error, instead of writing start equal to end, is the fix for #95. It lands first on its own `fix/95` branch. This finding does not change behavior.
  2. Move the pure helpers. `slugFromUrl` keeps its export, because it defines gbtb's `source_id` (first pass, "Not duplication").
  3. Replace the per-item read with the batched read. It keeps the error behaviour #95 put in place.
  4. Move to `defineSource`. The occurrence variant becomes PIPE-02's helper with its gbtb option.
- pinned by: `tests/sources/gbtb.test.ts` (29 tests, including "does NOT call applyDateAutoFix on the 'until X' branch" at 503), `tests/sources/gbtb-fixture.test.ts`, `tests/lib/handlers/gbtb.test.ts`, `tests/lib/handlers/gbtb-price.test.ts`. The test mock at gbtb.test.ts:4-19 stubs `maybeSingle` and must learn `.in()`.
- depends on: SSRC-01, PIPE-02 for the occurrence variant
- size: about 120 lines moved, `scrapeGBTB` from 264 to about 60 / 2 source files, 2 test files
- risk: medium. #95 changes the error behaviour first, so this finding only changes how the rows are read. The free rule and the date logic move unchanged. Editing the title allow-list would be a MODIFY.
- verdict: do.

### SSRC-08 Move visitsg's venue-page parsers out of the source and make the price write one function
- kind: misplaced-logic
- where: apps/scraper/src/sources/stb.ts:289-422 (venue registry, `parseIsoDate`, `extractOfferPrice`), 432-508 (`extractSingaporeSubEvent`), 521-614 (`enrichFromVenueJsonLd`), 616-757 (`extractBodyPrice` and its regexes), 160-241 (`scrapeVisitSG`)
- now: 757 lines. About 470 of them are pure parsers for third-party venue pages, which have nothing to do with fetching visitsingapore.com. `enrichFromVenueJsonLd` (94 lines, 24 branches, depth 6) mixes the venue lookup, a raw `fetch` with its own headers and timeout, JSON-LD selection, a per-venue date parser and three copies of the price write (553-556, 582-585, 596-599). It fetches one page at a time in a plain loop. Every failure is skipped (538, 606-608). Its limit counts successes, not fetches (SSRC-02, #96). `scrapeVisitSG` swallows a refused listing into `{found: 0}` (165-175), filed as #71.
- target shape:
  - `lib/handlers/visitsg-cards.ts` (move, pure).
    - `decodeEntities`, `extractCards`, `isVisitSgFree`, `toSourceId`, `VisitSGCard`.
    - New `visitSgCardToEvent(card: VisitSGCard, now: Date): EventInsert` from 185-234.
  - `lib/handlers/visitsg-venue.ts` (move plus one new function, pure).
    - Moved: `VenueId`, `VENUE_PATTERNS`, `venueOf`, `parseIsoDate`, `extractOfferPrice`, `extractSingaporeSubEvent`, `extractBodyPrice`.
    - `readVenuePage(html: string, venue: VenueId, priceMissing: boolean): VenuePatch | null`, with `VenuePatch = { start_time?: string, end_time?: string, price?: ExtractedPrice }`. It reproduces 543-603 exactly. The direct Event comes first, then the Singapore sub-event, then body price when there is no JSON-LD. Offers come before body price.
    - `applyVenuePatch(ev: EventInsert, patch: VenuePatch): boolean` is the one price write. It returns `touched`.
  - `sources/stb.ts` keeps `scrapeVisitSG` as a spec, the venue loop as `ctx.fetchText` plus `readVenuePage` plus `applyVenuePatch`, and `enrichPriceFromPatterns` until PIPE-06 moves it.
- steps:
  1. Move the parsers with re-exports. `VENUE_PATTERNS` moves as it is, and new entries stay ADD-only.
  2. Extract `readVenuePage` and `applyVenuePatch`. Keep the `fetchFn` parameter on `enrichFromVenueJsonLd`, because the tests pass a stub.
  3. Move the listing and venue fetches to `ctx`. Recording a refused listing is the fix for #71. It lands first on its own `fix/71` branch. This finding does not change behavior. Recording venue-page failures is an intended new signal and changes no existing output. It gets its own commit, and the PR description lists the new lines.
  4. Rename the limit (SSRC-02 step 3).
- pinned by: `tests/sources/stb.test.ts` (40 tests, including `enrichFromVenueJsonLd` cases), `tests/sources/visitsg-fixture.test.ts`, `tests/sources/stb-price-fallback.test.ts`. Add a `readVenuePage` table test over the venue pages the stb tests already inline, before step 2.
- depends on: SSRC-01, PIPE-06 (price-pattern fallback), PCD-10 (offer readers). OPS-08 notes `NOISE_PHRASES_RE` drifted from the verifier's copy. This move does not touch it.
- size: about 500 lines moved, `stb.ts` from 757 to about 150 / 3 files
- risk: low for the moves. `extractBodyPrice` is a price parser, so it moves byte for byte. Editing it is a MODIFY.
- verdict: do.

### SSRC-09 Upstream JSON is cast to interfaces that claim more than the code trusts
- kind: missing-boundary-parse
- where: apps/scraper/src/sources/sistic.ts:158-198, 354, 974, 986-997, apps/scraper/src/sources/gardens-by-the-bay.ts:26-44, 84, 91, apps/scraper/src/sources/sentosa.ts:100-119, 170-171, 279, apps/scraper/src/sources/nlb.ts:90, apps/scraper/src/sources/onepa.ts:138, 172, apps/scraper/src/sources/meetup.ts:117, apps/scraper/src/sources/stb.ts:146, apps/scraper/src/sources/eventbrite.ts:37, 65, 102, 271, apps/scraper/src/sources/reddit.ts:17
- now: 15 sites take `res.json()` or `JSON.parse` straight into a type with `as`, or leave it `any`. The types say more than the code believes. `SisticEvent.title` is `string` and `alias` is `string`, yet the code writes `ev.title ?? ""` (994) and `ev.alias || ev.id` (997). `SisticResponse.data` is required, yet the code writes `data.data ?? []` (990). That `?? []` is also where a renamed field turns into a silent zero. `events.length === 0` ends the walk (991) and the run reports `found: 0` with status success. gbtb's `data.items?.length ? data.items : (data.searchResults ?? [])` (91) does the same. A reader cannot tell from the type which fields are real.
- target shape: the pattern already in this slice. sportshub's `AemCard` declares each field `unknown` and `cardToEvent` narrows it (sports-hub.ts:112-123 and 166-241). Each JSON source gets a `parse<Name>Page(raw: unknown): <Name>Page | null` in its `lib/handlers/<key>-listing.ts`. For example, `parseSisticPage(raw: unknown): { totalRecords: number, rows: SisticListingRow[] } | null` and `parseGbtbPage(raw: unknown): { items: GBTBItem[], totalPages?: number } | null`. The fields are optional where the code already defends. A null result calls `ctx.warn` with the selector it expected. `ctx.fetchJson` returns `unknown` (SSRC-01), so a new source cannot skip the step. No new dependency. The package has no schema library, and these guards are a few lines each.
- steps:
  1. eventbrite (SSRC-06 step 1) and sistic first, since the most code reads their fields.
  2. gbtb and sentosa next, each with a test that a renamed top-level field raises a structure warning.
  3. nlb, onepa, meetup and reddit last.
- pinned by: `tests/sources/sistic.test.ts`, `tests/sources/gbtb.test.ts`, `tests/sources/sentosa.test.ts`, `tests/sources/nlb.test.ts`, `tests/sources/onepa.test.ts`, `tests/sources/meetup.test.ts`. Add one shape-drift test per source.
- depends on: SSRC-01 (`ctx.fetchJson`, `ctx.warn`)
- size: about 150 lines added, 15 casts removed / 9 files
- risk: low for the types. A new structure warning on a shape change is an ADD.
- verdict: do for eventbrite and sistic. maybe for the rest, where the payload is small and the fallbacks are few.

### SSRC-10 `nparks.parseEventCards` holds a link scan, a card mapper, clock math and leftover debug logging
- kind: long-function
- where: apps/scraper/src/sources/nparks.ts:115-309 (`parseEventCards`), 117-132 and 157-161 (debug logging), 216-273 (time resolution), 284-288 (free rule), 311-451 (`scrapeNParks`), 396-409 (the same filter written twice)
- now: 195 lines, 47 branches. Lines 117-132 print the HTML length, a 200-character "First title context" and the char code of the quote before `event-card-title` on every page. Line 157 prints a line for every card that fails to match. That is debugging output left in a production parser, and it buries the real `[nparks]` lines in the run log. The 12-hour math is written twice with the nparks-specific guards (229-243, 258-272). `scrapeNParks` builds the detail filter twice (397 and 403) only to compare its length with the cap.
- target shape:
  - `lib/handlers/nparks-listing.ts` (new, pure). It holds `findNparksCardLinks(html: string): NparksCardLink[]` (135-161), `nparksCardToEvent(link: NparksCardLink): EventInsert | null` (163-305), `resolveNparksCardTimes(dateBlockText: string, start: string | null, end: string | null): { start: string | null, end: string | null }` (215-273, which covers and replaces PIPE-12's nparks half, with its `h <= 12` guard and clamp kept), and the moved `normalizeEventType`, `slugFromPath` and `TYPE_HEAD_MAP`.
  - `parseEventCards(html)` becomes `findNparksCardLinks(html).map(nparksCardToEvent)`.
  - `sources/nparks.ts` keeps `fetchPage`, the page walk, the date pipeline with its midnight guard (374-379), and the detail loop on `ctx.withinBudget`.
- steps:
  1. Delete the debug logging at 117-132 and 157-158. Keep the `Found N events` line (161). No behaviour change.
  2. Move the parsers with a re-export of `parseEventCards`.
  3. Move to `defineSource` and `ctx`.
- pinned by: `tests/sources/nparks.test.ts` (41 tests), `tests/sources/nparks-fixture.test.ts`, `tests/lib/handlers/nparks.test.ts`, `tests/lib/handlers/nparks-price.test.ts`
- depends on: SSRC-01, SSRC-02
- size: about 200 lines moved, 20 deleted / 2 files
- risk: low. Moves and log deletions. The free rule and the clock guards move unchanged.
- verdict: do.

### SSRC-11 sentosa maps two listing shapes inline and runs its sweep from inside the source
- kind: mixed-responsibility
- where: apps/scraper/src/sources/sentosa.ts:262-389 (`scrapeViaJss`), 391-468 (`scrapeSentosa`), 52-79 (`sweepStaleSentosaRows`), 148-184 (`fetchMonthEvents`)
- now: `scrapeViaJss` is 128 lines with 44 branches. It fetches, extracts the `__JSS_STATE__` script, walks components and coerces each of ten fields across two payload shapes, all inside one `try` that turns every failure into `[]`. `scrapeSentosa` maps the API shape a second way (417-445) and runs the sweep only on the API path. That rule lives in the position of one `await` line (452). Both paths swallow refusals (165-168, 265-268), filed as #71.
- target shape:
  - `lib/handlers/sentosa-listing.ts` (new, pure) holds `parseSentosaJss(html: string): JssEventItem[] | null`, `jssItemToEvent(item: JssEventItem): EventInsert | null` (305-381), `apiEventToEvent(ev: SentosaEvent): EventInsert` (417-444), and the moved `firstString`, `stripHtml`, `findEventListingComponent` and free regex.
  - `sources/sentosa.ts` exports a spec whose `collect` tries the API and falls back to JSS with `ctx.markPartial("JSS fallback")`. `afterUpsert(events, { complete })` runs `sweepStaleSentosaRows` only when `complete` is true. The JSS rule becomes data, not position.
- steps:
  1. Move the pure pieces with re-exports.
  2. Move to `defineSource` with `afterUpsert`.
  3. Whether only page 1 is read is confirmed by the live check that #97 describes. The fix goes on a `fix/97` branch, not in this finding.
- pinned by: `tests/sources/sentosa.test.ts` (46 tests), `tests/lib/handlers/sentosa.test.ts`
- depends on: SSRC-01. PIPE-15 decides the sweep's status value. This finding only moves the call.
- size: about 180 lines moved / 2 files
- risk: low. Moves. The sweep's guard and status stay as they are.
- verdict: maybe. The file is not the largest problem, but it is the only `afterUpsert` user and it proves that hook.

### SSRC-12 Two exported `needsTimeEnrichment` functions mean different things
- kind: naming
- where: apps/scraper/src/sources/sistic.ts:691-701, apps/scraper/src/lib/handlers/sportshub.ts:198, callers at apps/scraper/src/sources/sistic.ts:744 and 1211, apps/scraper/src/sources/sports-hub.ts:496 and 932
- now: sportshub's version is true for the three serialised midnight forms. sistic's version is true for midnight UTC and for any SGT hour from 00:00 to 06:59, computed by `(getUTCHours() + 8) % 24`. Same name, same parameter, different rule. A reader who learns one misreads the other. The sistic one decides which events cost a detail request, and the doc says it is the reason the on-sale gate saves nothing.
- target shape: rename sistic's to `sisticNeedsDetailTime(startTime: string): boolean` and move it to `lib/handlers/sistic-detail.ts` (SSRC-04). Keep the body unchanged. Narrowing it is a MODIFY. Because of this function, the `loadKnownOnSaleIds` gate that #60 added saves no request. This was verified as not a defect (B43 in #69's list of verified items that were not filed). Narrowing it is a performance follow-up to #60 and gets its own issue when someone does it.
- steps:
  1. Rename and move. Re-point the two callers.
- pinned by: `tests/sources/sistic.test.ts`, `tests/lib/sistic-on-sale.test.ts`, `tests/lib/handlers/sportshub.test.ts`
- depends on: none. Fold it into SSRC-04 step 2.
- size: about 15 lines / 2 files
- risk: low. Rename only.
- verdict: do.

### SSRC-13 Source file names do not match source keys
- kind: naming
- where: apps/scraper/src/sources/stb.ts (key `visitsg`), apps/scraper/src/sources/gardens-by-the-bay.ts (key `gbtb`), apps/scraper/src/sources/national-gallery.ts (key `natgallery`), apps/scraper/src/sources/sports-hub.ts (key `sportshub`, while its handlers are `lib/handlers/sportshub-*.ts`), apps/scraper/src/lib/orchestrator.ts:232-258
- now: four of 17 files are named for something other than the key that every log line, digest row, `scraper_runs.source` and `events.source` carries. Searching `visitsg` finds `stb.ts` only through its log prefix. The `lib/handlers/` files already use the keys (`sportshub-*`, `gbtb*`, `natgallery*`), so the two directories disagree.
- target shape: `sources/<key>.ts` for every key. The renames are `visitsg.ts`, `gbtb.ts`, `natgallery.ts` and `sportshub.ts`. The `scrape<Name>` export names stay as they are.
- steps:
  1. `git mv` the four files in the same commit that moves each to `defineSource` (SSRC-01 step 2), so each file is touched once. Re-point imports in `orchestrator.ts`, `scripts/retire-abandoned-rows.ts` and the test files.
- pinned by: `tests/lib/orchestrator.test.ts`, `tests/scraper-schedule.test.ts`, the moved files' tests
- depends on: SSRC-01
- size: 4 renames, about 25 import lines / about 20 files
- risk: low. No `source_id` and no source key changes.
- verdict: maybe. Cheap, but worth doing only inside SSRC-01's wave.

## Target layout

```
apps/scraper/src/
  lib/
    run/source-run.ts             SourceSpec, SourceContext, Fetched, defineSource: collect, empty check, upsert, occurrences, abandoned check, afterUpsert
    handlers/
      eventbrite.ts               EventbriteResult and its parser, result-to-event map, title end date, ticket-class price, description candidates, SG location rules
      gbtb-listing.ts             GBTB item and page types, page parser, source id, free rule, item-to-event map
      nparks-listing.ts           card-link scan, card-to-event map, card clock times, event-type normaliser
      sentosa-listing.ts          JSS state parser, JSS and API item-to-event maps, field coercion, free regex
      sistic-detail.ts            detail response type, local schedule steps, time-only steps, DeepSeek gate text, schedule apply, candidate selection, ticket fields, on-sale parse, expiry filter
      sistic-listing.ts           listing row type, page parser, listing time choice, row-to-event map
      sistic-price.ts             (existing) plus the detail price-floor cascade
      sportshub-detail.ts         applyKallangDetail: date drift, on-sale signature, Dates panel, price, split
      sportshub-listing.ts        AEM cardListing parser, legacy DOM card parser, URL and slug helpers
      sportshub-time.ts           time-strategy table, resolveKallangTime, mergeDateWithTime, sgtDateComponents
      visitsg-cards.ts            embedded card JSON extraction, entity decode, free rule, card-to-event map
      visitsg-venue.ts            venue registry, JSON-LD and sub-event readers, offer and body price, readVenuePage, applyVenuePatch
  sources/
    <key>.ts                      one SourceSpec per key: list via ctx, call handlers, enrich, return events
```

| Current file | New path | What moves out |
| --- | --- | --- |
| `sources/activesg.ts` | `sources/activesg.ts` | nothing. Spec with `emptyIsError: false` (it is in `KNOWN_EMPTY_SOURCES`) |
| `sources/esplanade.ts` | `sources/esplanade.ts` | `buildFromNextData` and the JSON-LD mapping in `fetchAndExtract` to `lib/handlers/esplanade-event.ts` (ADD exports). Tail to `defineSource` |
| `sources/eventbrite.ts` | `sources/eventbrite.ts` | pure helpers and mapping to `lib/handlers/eventbrite.ts` (SSRC-06) |
| `sources/gardens-by-the-bay.ts` | `sources/gbtb.ts` | types, source id, free rule, map to `lib/handlers/gbtb-listing.ts` (SSRC-07) |
| `sources/heritage.ts` | `sources/heritage.ts` | nothing yet. Two specs (`heritage-museum`, `heritage-fest`), still out of `ALL_SOURCES` |
| `sources/luma.ts` | `sources/luma.ts` | tail only. JSON-LD override per PIPE-07 |
| `sources/mandai.ts` | `sources/mandai.ts` | tail only. Already throws on a parse failure |
| `sources/meetup.ts` | `sources/meetup.ts` | tail only. JSON-LD override per PIPE-07, dead strip loop per PIPE-18 |
| `sources/national-gallery.ts` | `sources/natgallery.ts` | tail only |
| `sources/nlb.ts` | `sources/nlb.ts` | tail only. Page cap reports (SSRC-02) |
| `sources/nparks.ts` | `sources/nparks.ts` | card parser to `lib/handlers/nparks-listing.ts` (SSRC-10) |
| `sources/onepa.ts` | `sources/onepa.ts` | tail only. Page cap reports (SSRC-02) |
| `sources/reddit.ts` | `sources/reddit.ts` | tail only. Still disabled |
| `sources/sentosa.ts` | `sources/sentosa.ts` | JSS and API maps to `lib/handlers/sentosa-listing.ts`. Sweep to `afterUpsert` (SSRC-11) |
| `sources/sistic.ts` | `sources/sistic.ts` | pure steps to `sistic-detail.ts` and `sistic-listing.ts`, price floor to `sistic-price.ts` (SSRC-04) |
| `sources/sports-hub.ts` | `sources/sportshub.ts` | parsers to `sportshub-listing.ts`, detail body to `sportshub-detail.ts`, time chain to `sportshub-time.ts` (SSRC-03) |
| `sources/stb.ts` | `sources/visitsg.ts` | cards to `visitsg-cards.ts`, venue parsers to `visitsg-venue.ts` (SSRC-08) |
| (new) | `lib/run/source-run.ts` | the contract (SSRC-01, SSRC-02) |

`lib/handlers/<key>.ts` keeps only the `handle(rawText, context)` entry that `lib/date-handler.ts:20-31` loads by key. The new `-listing`, `-detail` and `-time` files follow the existing `<key>-<aspect>.ts` naming (`sportshub-price.ts`, `sportshub-dates-panel.ts`). `lib/run/source-run.ts` (`lib/source-run.ts` if D6 picks "after") is the one new file this group adds under `lib/`, and its folder follows the target layout in #144.

## Leave as is

- `sources/mandai.ts:298-411` (`scrapeMandai`, 114 lines, 23 branches). Linear, one job, and it already throws on a broken template. It is the model for rule 1. Only its tail moves.
- `sources/esplanade.ts:328-423` (`scrapeEsplanade`, 96 lines). Already list, select with a reported budget, detail, map and tail. It is the existing proof that the SSRC-01 shape fits.
- `sources/esplanade.ts:124-137` (`selectDetailUrls`). A pure budget selection with a test. It moves onto `ctx.withinBudget` only for the report.
- `sources/national-gallery.ts:314-354` (`scrapeNatGallery`, 41 lines). Throws when the sitemap is missing. Tail only.
- `sources/stb.ts:99-158` (`extractCards`, 60 lines). One job, pure and tested. It moves files and does not change.
- `sources/stb.ts:673-757` (`extractBodyPrice`, 85 lines, 27 branches). A linear ordered cascade. It moves byte for byte, because restructuring a price parser is a MODIFY.
- `sources/sports-hub.ts:279-358` (legacy `parseEventCards`, 80 lines). Linear and only a fallback. It moves untouched.
- `sources/sistic.ts:297-322` (`hasCalendarDate`). Dense, but every clause carries a dated incident. It moves untouched.
- `sources/sistic.ts:219-270` (`parseOnSaleDate`, `mapDetailToTicketFields`). Small, pure and documented. They move untouched.
- `sources/sentosa.ts:52-79` (`sweepStaleSentosaRows`). PIPE-15 owns its semantics.
- The per-source date accept predicates (`nparks.ts:374-379`, `sistic.ts:1024-1029`, `sports-hub.ts:476`, `gardens-by-the-bay.ts:144-153`). The first pass judged them per-source content, and I agree. Each is one expression.
- `sources/activesg.ts`, `sources/reddit.ts`. Under 45 lines each.

## Could not check

- `sources/luma.ts` and `sources/meetup.ts` beyond their scrape functions, the cap lines and the lines PIPE-07 cites. I did not read `normalizeEvent`, `fetchCategoryPage` or the geo filters line by line, so I propose no handler moves for them.
- `sources/mandai.ts:1-290`, `sources/heritage.ts` internals, `sources/national-gallery.ts:1-300`, `sources/onepa.ts:1-225` and `sources/nlb.ts:1-170`. I read their tails, caps and fetch sites only.
- The `lib/handlers/` files and `lib/` modules the sources call. I read their exports and import lines only, as the kickoff directs.
- The test files. I read import lists, `describe` names, mock setups and counts only, not assertions.
- No test was run. The sentosa page-size truncation (SSRC-02, #97) is inferred from code. Confirming it needs a live request and the owner's go-ahead.
- I did not count how many sistic events pass `shouldGenerateOccurrences` per run, so SSRC-05's saved request count is not measured.
