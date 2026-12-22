# Structure findings: scraper sources

Slice: the 17 files in `apps/scraper/src/sources/`. They hold 8,624 lines and 164 named functions. 16 functions are over 80 lines and 12 have more than 25 branches. None takes more than 5 parameters. Six files are over 500 lines: `sistic.ts` (1,343), `sports-hub.ts` (1,142), `stb.ts` (815), `eventbrite.ts` (781), `sentosa.ts` (652) and `luma.ts` (511). The longest function is `scrapeSportsHub` (718 lines, 128 branches, depth 7). Counted from `functions.tsv` and `files.tsv` with `grep apps/scraper/src/sources/ | awk`.

Three structural problems matter most.

1. The end of a scrape is an unwritten contract. 16 of 17 files call `upsertEvents` themselves, and 10 of those hook `persistPendingOccurrences` onto its `afterWrite` option. 7 call `reportAbandonedRows`, and 6 of those count the coverage they pass by hand. 13 call `recordFetchFailure`, at 34 hand-written call sites. Nothing makes a source do any of it. SSRC-01 moves the tail into one `defineSource` wrapper and makes the rest checkable by a guard test.
2. Most fetch caps are silent. The slice has 20 fetch caps. 7 reach the digest, and 4 of those say they are a budget truncation. SSRC-02 moves the ones that already report onto one helper. Making the others report would change existing output and is not done (D10 in #69).
3. Five scrape functions each do five jobs in one body, with shared mutable state. They are listing walk, mapping, detail parsing, DeepSeek backstop and the tail. The parsing is pure and synchronous in every case. It sits inside the async loops only because nothing pulled it out. SSRC-03 to SSRC-08 name the pieces and the `lib/handlers/` files they move to.

The first pass already covers the duplicated pieces (PIPE-01 to PIPE-19, DATE-02). This file does not repeat them. It says where each one plugs into the new shape.

### SSRC-01 One source contract, owned by `defineSource`, replacing the per-source tail
- kind: implicit-contract
- where: apps/scraper/src/runner.ts:6-93, apps/scraper/src/lib/orchestrator.ts:264-290, apps/scraper/src/sources/sports-hub.ts:1063-1082, apps/scraper/src/sources/sistic.ts:1329-1342, apps/scraper/src/sources/eventbrite.ts:775-780, apps/scraper/src/sources/gardens-by-the-bay.ts:369-381, apps/scraper/src/sources/stb.ts:260-268, apps/scraper/src/sources/nparks.ts:491-493, apps/scraper/src/sources/sentosa.ts:632-651, apps/scraper/src/sources/mandai.ts:413-424, apps/scraper/src/sources/esplanade.ts:423-427, apps/scraper/src/sources/national-gallery.ts:382-392, apps/scraper/src/sources/luma.ts:506-510, apps/scraper/src/sources/meetup.ts:389-393, apps/scraper/src/sources/nlb.ts:218-219, apps/scraper/src/sources/onepa.ts:255-258, apps/scraper/src/lib/upsert.ts:89-95, apps/scraper/src/lib/persist-occurrences.ts:36-39, apps/scraper/src/lib/abandoned-rows.ts:57-97, apps/scraper/src/lib/fetch-failure-stats.ts:78, apps/scraper/src/lib/fetch-failure-stats.ts:114
- now: `ScraperFn` is `() => Promise<{found, created, updated}>`, so the type says nothing about what a source must do. Each source writes its own tail. 16 call `upsertEvents`, and 10 of them hook occurrence persistence on with `afterWrite: (written) => persistPendingOccurrences(source, written)` (upsert.ts:89-95). 7 call `reportAbandonedRows`. 13 files hand-write 34 `recordFetchFailure` calls, each repeating the same block: record `status` on `!res.ok`, and in the `catch` turn the error into a string and record `error`. gbtb, nlb, sentosa and sistic's `fetchDetail` each add their own `SyntaxError` branch that files a 200 with a non-JSON body as a structure warning. luma, meetup and visitsg each build their own `failed` array and hand it to `recordSweepFailures` (fetch-failure-stats.ts:114, #126). PIPE-03 lists the gaps. Three more come from reading this slice. (a) Completeness is a property of one run, not of the source. The fix for #75 (PR #194) works that way. A paged source passes what this run read against upstream's own total as a `ListingCoverage` (abandoned-rows.ts:57), and a run that fell short skips the check and writes a skip line to the digest. But six files count that coverage by hand (gbtb, natgallery, nparks, visitsg, sistic and sportshub, in `pages`, `records`, `cards`, `event pages` and `AEM cardListing blob`), and mandai passes none. sistic, gbtb and nparks each write their own "an empty page before upstream's total is a gap" warning. sportshub's listing is one blob, so it passes `{ read: 0 or 1, total: 1 }`: a run a fallback parser fed reads 0 of 1 and skips the check (sports-hub.ts:1076-1080, #242), because the fallback's href ids never match the stored rows. sentosa's JSS fallback (sentosa.ts:640-651) runs no check, because sentosa never calls it. The ids passed are not always the events written, either. sistic passes `seen`, which holds entries dropped as expired. natgallery and mandai pass `listed`, and nparks passes `seen`. Per `docs/data-pipeline.md` §5, the set must be every id the listing named, before any per-card filter. (b) `upsertEvents` takes the source key from `events[0].source` (upsert.ts:95) and never checks the rest. (c) CLAUDE.md rule 1 says a zero that is never legitimate must throw. mandai, natgallery and visitsg throw. When the AEM listing answered but its blob parsed to nothing, sportshub records a structure warning (sports-hub.ts:466-477). When no fallback parser found any either, it still returns `{found: 0}` with status success (:479-481).
- target shape: keep `ScraperFn` and `runScraper` unchanged. Add one file, `apps/scraper/src/lib/run/source-run.ts`, that turns a declarative spec into a `ScraperFn`. A source file then exports a spec and the `scrape<Name>` that `defineSource` returns.

  ```ts
  // lib/run/source-run.ts
  export interface SourceSpec {
    source: string
    /** Only a "complete" source gets the abandoned-row check. Whether this run read it all comes from Collected.coverage. */
    listing: "complete" | "partial"
    collect(ctx: SourceContext): Promise<Collected>
    /** After upsert and occurrence persistence. sentosa's stale-row sweep is the only user. partial holds the reasons this run's markPartial calls gave. */
    afterUpsert?(events: readonly ScraperEvent[], run: { complete: boolean, partial: readonly string[] }): Promise<void>
  }

  export interface Collected {
    /** The rows for upsertEvents, including the rows sistic writes for #127. */
    events: ScraperEvent[]
    /** Every id the listing named, before any per-card filter (data-pipeline.md §5). Defaults to the events' ids. */
    listedIds?: ReadonlySet<string>
    /** How much of the listing this run read: the ListingCoverage passed to reportAbandonedRows today. */
    coverage?: ListingCoverage
    /** Cards the listing names but this run did not write (sportshub's cards without dates, #294 / PR #327). Passed today as reportAbandonedRows' 4th argument: they count as still listed and get their own Watch line. Empty when omitted. */
    unwritten?: ReadonlySet<string>
    /** Defaults to events.length. sistic does not count its correction rows in found. */
    found?: number
  }

  export interface SourceContext {
    readonly source: string
    /** PIPE-01's recorded fetch, bound to this source. A refusal, a network error and a 200 with a non-JSON body are already recorded. A record keeps the URL, which reaches the digest and scrape_health_snapshots, so a request with a secret in its URL does not come here (every eventbrite request carries ?token=, see SSRC-06). */
    fetchText(url: string, opts?: PoliteFetchOptions): Promise<Fetched<string>>
    fetchJson(url: string, opts?: PoliteFetchOptions): Promise<Fetched<unknown>>
    /** #126's batched detail reads. Fetches each URL and hands the failures to recordSweepFailures once. */
    sweep(urls: readonly string[], opts?: PoliteFetchOptions): Promise<Fetched<string>[]>
    /** SSRC-02. Returns the first `cap` items and, when more were eligible, records the warning that site records today. It does not affect the abandoned-row check. */
    withinBudget<T>(items: readonly T[], cap: number, report: CapReport): T[]
    /** SSRC-02. A page-walk cap cut the listing. Records the warning that site records today and gives afterUpsert complete: false (it adds nothing to partial). */
    truncated(report: CapReport & { eligible?: number }): void
    /** recordStructureWarning with this source's key. */
    warn(w: Omit<StructureWarning, "source" | "count">): void
    /** This run read less than the listing for a reason the context cannot see (a fallback path). */
    markPartial(reason: string): void
  }

  export type Fetched<T> =
    | { ok: true, body: T, finalUrl: string }
    | { ok: false, status?: number, error?: string }

  export interface CapReport { selector: string, detail(eligible: number, cap: number): string, url?: string, truncation?: "budget" }

  export function defineSource(spec: SourceSpec, fetchImpl?: typeof politeFetch): ScraperFn
  ```

  `defineSource` runs, in order: `collect(ctx)`. An empty batch goes on as usual, and each source keeps its own zero handling: making an empty batch throw (CLAUDE.md rule 1) would move a dead source from the zero-found line to the failed list, and `zero-streaks.ts:54` skips failed rows, so its "days dry" count would stop growing. That would change existing output and is not done (D10 in #69). Throw when any event's `source` differs from `spec.source`. Call `upsertEvents(events, { afterWrite: (written) => persistPendingOccurrences(source, written) })`, and let the `UpsertEventsError` it throws propagate, because `runScraper` reads the fetched count from it (runner.ts:81-85). Call `reportAbandonedRows(source, listedIds, coverage)` when `spec.listing === "complete"`. `coverage` goes in as it is. `ctx.truncated` and `markPartial` do not change it and only give `afterUpsert` `complete: false`. gbtb, nparks and sistic, the sources that run the check and whose page walk a cap can cut, already count a coverage that reads as short when that happens, so the check still skips and the skip line stays byte for byte the same. `ctx.withinBudget` cuts a detail cap and does not affect the check. Call `afterUpsert`. Return `{ found, created, updated }`. `found` keeps today's meaning. Every source except sistic returns the length of the exact array it passed to `upsertEvents` (read in all 16 tails above). sistic passes `validInserts` plus its correction rows and returns `validInserts.length` (sistic.ts:1331-1342), so it sets `Collected.found`. `persistPendingOccurrences` costs nothing for the six sources that skip it today (nlb, nparks, onepa, reddit, sentosa and stb; reddit is disabled). It issues no query for an event with no pending rows and `is_recurring` false (persist-occurrences.ts:36-39).

  `ALL_SOURCES` becomes a list of specs, and `fn` is derived as `defineSource(spec)`. A hand-written `fn` can no longer be listed. `index.ts:52` and `audit.ts:54-57` read `s.source` and `s.fn` and do not change.

  The stages every source goes through, as the shape `collect` should have. Each stage is a named function. The rule for where it lives is checkable, because pure stages go to `lib/handlers/` and `lib/handlers/` imports no I/O today. Only `recordStructureWarning` is imported there, by `sportshub-dates-panel.ts:53` and `sportshub-match-split.ts:38`.

  | Stage | Signature | File | I/O allowed |
  | --- | --- | --- | --- |
  | list | `list<Name>(ctx: SourceContext): Promise<{ rows: Row[], coverage?: ListingCoverage }>` | `sources/<key>.ts` | `ctx.fetch*` only |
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
    collect: collectSportsHub,
  }
  export const scrapeSportsHub = defineSource(sportsHubSource)

  async function collectSportsHub(ctx: SourceContext): Promise<Collected> {
    const { events: listed, coverage } = await listSportsHub(ctx)
    await applyKallangDatePipeline(listed)
    const events = await readKallangDetails(ctx, listed)
    await mapWithConcurrency(events.filter(needsKallangAutofix), DEEPSEEK_CONCURRENCY, (e) => applyDateAutoFix(e, "sportshub"))
    await extractKallangReleaseTimes(events)
    events.forEach(attachRecurringOccurrences)
    return { events, coverage }
  }
  ```

  The occurrence stage stays a call the source makes. Calling it for every source from `defineSource` would start generating occurrences for nlb, onepa, nparks, visitsg, sentosa and mandai, which is a behaviour change.

  Relation to PIPE-03. Build on it, with two replacements. PIPE-03 puts the tail in `runScraper` and changes what a source returns. That changes three callers (`runScrapers`, `index.ts:94`, `audit.ts:57`) and every source test that asserts on the mocked `upsertEvents`. `upsertEvents` appears 374 times across 37 test files (`rg -c upsertEvents tests/sources` plus three `tests/lib` files). `defineSource` keeps the `upsertEvents` call inside the `ScraperFn`, so those tests pass unchanged while each source moves. PIPE-03's static `listing` field stays and decides whether the check runs at all. Whether this run read the whole listing comes from the `ListingCoverage` #75 already uses, and the context's truncations and `markPartial` calls do not change it.
- steps:
  1. Add `lib/run/source-run.ts` and `tests/lib/source-run.test.ts`. The test covers an empty batch (does not throw), `found` defaulting to `events.length`, a mixed-source batch (throws), `listedIds` that differ from `events` (sistic's expired entries), the skip line when the coverage falls short, the coverage passed to the check unchanged and `afterUpsert` receiving `complete: false` after a truncation or `markPartial`, the check still run after a `ctx.withinBudget` cut, `afterWrite` wiring occurrence persistence, and `afterUpsert` receiving `complete` and `partial`. No source uses it yet.
  2. Move sources one per commit, mandai first, because its `reportAbandonedRows` call passes no coverage and is the simplest. Replace the tail with `defineSource`. The seven sources that already call `reportAbandonedRows` (sportshub, gbtb, nparks, sistic, natgallery, visitsg, mandai, per the table in `docs/data-pipeline.md` §5) get `listing: "complete"` and move their hand-counted coverage and id sets into `Collected` unchanged. The rest get `listing: "partial"`. No digest line is added or removed. sportshub's one-blob coverage (#242) moves into `Collected.coverage` the same way, and its unwritten dateless cards (today's 4th argument, #327) move into `Collected.unwritten`; dropping them would make the Watch line vanish silently, so the commit that moves sportshub has a test pinning that line, and the skip line on its fallback path stays byte for byte the same. Each source's existing test file stays green unchanged.
  3. Type `ALL_SOURCES` as `readonly SourceSpec[]` and derive `fn`. Add `tests/sources/source-contract.test.ts`. It fails when a `sources/*.ts` file imports `upsert.js`, `persist-occurrences.js`, `abandoned-rows.js` or `fetch-failure-stats.js` (type-only imports excepted). The half that bans direct `politeFetch` and global `fetch` calls is not added in this unit. After PIPE-01, eventbrite, meetup and reddit and the gbtb, nparks and sports-hub detail loops still call `politeFetch` directly, and luma and heritage and the meetup and stb detail loops still go through a `fetchFn` that defaults to the global `fetch`. No candidate moves the meetup listing, the luma category pages, reddit (disabled) or heritage (not moved out yet) onto `ctx`, and eventbrite's requests carry `?token=` in the URL and do not move onto `ctx` either (SSRC-06). Adding that half later gets its own issue. A request that does move onto `ctx` (stb's venue pages in SSRC-08, for example) must keep sending its own `BROWSER_HEADERS`, the only User-Agent it carries (see PIPE-08). The guard that `lib/handlers/` does no I/O is added by #143 (T9), so it is not added here.
  4. In the same commit as step 3, rewrite the CLAUDE.md sentence on `reportAbandonedRows` and "scrapers are thin", and the caller table in `docs/data-pipeline.md` §5. Rewrite `docs/scraper-workflow.md` §2.2 and §4.1 together with `docs/scraper-workflow.zh-CN.md` (bilingual rule).
- pinned by: `tests/runner.test.ts`, `tests/lib/orchestrator.test.ts`, `tests/scraper-schedule.test.ts`, `tests/lib/abandoned-rows.test.ts`, `tests/sources/abandoned-rows-coverage.test.ts`, `tests/lib/persist-occurrences-orphan-guard.test.ts`, and every `tests/sources/*.test.ts` that mocks `upsertEvents`. Add `tests/lib/source-run.test.ts` first.
- depends on: none to start. #264 (fix first). It stops visitsg from writing a card with no readable start date and keeps such cards in the id set passed to `reportAbandonedRows` (stb.ts:217-219, 263-267), the set step 2 moves into `Collected.listedIds` unchanged; it lands on a fix/264 branch and merges into the integration branch before this candidate. This candidate changes no behavior. Only the step 2 commit that moves visitsg waits. A failed UPDATE of sentosa's stale-row sweep is already a `kind: "database"` structure warning (sentosa.ts:74-84, #237), and it moves into `afterUpsert` with the sweep. PIPE-01 lands first in P3 as a standalone `fetchRecorded(source, url)`, and SSRC-01 wraps it in `ctx.fetchText`, `ctx.fetchJson` and `ctx.sweep`. That way the source key is bound once, the 34 hand-written failure records and the four non-JSON branches collapse into one place, and the context can count failures. PIPE-02's helper becomes the occurrences stage.
- size: about 150 lines added in one new file, about 100 tail and coverage-counting lines removed / 17 sources, `orchestrator.ts`, 2 test files, 5 docs
- risk: medium. No row and no digest line changes. The skip line on sportshub's fallback path, which #242 added, is kept as it is. No parser, rule or allow-list changes.
- verdict: do. It is the design that makes "thin" checkable, and it lets each source move without touching its tests.

### SSRC-02 The fetch caps that already report go through one helper
- kind: implicit-contract
- where: listing caps at apps/scraper/src/sources/eventbrite.ts:251 and 256, apps/scraper/src/sources/gardens-by-the-bay.ts:24 and 78, apps/scraper/src/sources/meetup.ts:28 and 316, apps/scraper/src/sources/nlb.ts:12 and 130, apps/scraper/src/sources/onepa.ts:14 and 238, apps/scraper/src/sources/nparks.ts:17 and 357, apps/scraper/src/sources/sports-hub.ts:59 and 436, apps/scraper/src/sources/heritage.ts:34 and 297, apps/scraper/src/sources/sistic.ts:169 and 1167-1177, apps/scraper/src/sources/sentosa.ts:182-183 and 233-244. Detail caps at apps/scraper/src/sources/eventbrite.ts:24 and 534, apps/scraper/src/sources/eventbrite.ts:35 and 449-454, apps/scraper/src/sources/gardens-by-the-bay.ts:29 and 283, apps/scraper/src/sources/nparks.ts:22 and 438-451, apps/scraper/src/sources/sports-hub.ts:61, 571 and 994-1003, apps/scraper/src/sources/sistic.ts:174 and 774-811, apps/scraper/src/sources/esplanade.ts:67 and 352-371, apps/scraper/src/sources/stb.ts:386 and 556-577, apps/scraper/src/sources/luma.ts:105 and 403, apps/scraper/src/sources/meetup.ts:34 and 239-254
- now: 20 caps. Seven reach the digest: sistic's `listingPagination` and `detailFetchBudget`, sportshub's `MAX_DETAIL_FETCHES`, esplanade's budget warning, visitsg's `ENRICH_FETCH_LIMIT`, sentosa's `MAX_PAGES_PER_MONTH` and meetup's `ONLINE_TZ_FETCH_LIMIT` (#236). Only the last four (esplanade, visitsg, sentosa and meetup) set `truncation: "budget"`, so sistic's two and sportshub's are filed as parser breaks (sportshub's is #281). gbtb's and nparks's `MAX_PAGES` show up only indirectly: a walk that stops short of upstream's total skips the abandoned-row check and writes `abandoned-row check skipped (read 5 of 16 pages)`, but no line says a cap cut it. Two more log to the console only (eventbrite.ts:449-453, nparks.ts:444-451). The other nine are silent, luma's `DETAIL_FETCH_LIMIT` among them (#280). Two examples show the cost. sportshub's warning fires at `toEnrich.length >= MAX_DETAIL_FETCHES` on the already-sliced list (sports-hub.ts:571, 994), so it fires at exactly 100 even when nothing was dropped (#281). nparks's listing has 16 pages and `MAX_PAGES` is 5, so every run reads about 45 events, and the digest only ever shows that skip line (#75 left the cap to the owner).
- target shape: `ctx.withinBudget(items, cap, report)` for slices and `ctx.truncated(report)` for page walks, both on `SourceContext` (SSRC-01). Only the caps that report today move onto them. Each records the same warning as today, byte for byte: the caller passes `selector`, `detail`, `url` and `truncation`, and sistic's two still pass no `truncation`. `ctx.withinBudget` does not affect the abandoned-row check. A detail cap does not affect it today (stb.ts:263-267 counts coverage in cards and sistic.ts:1336-1340 in records, neither tied to a detail cap), and it does not after the move. `ctx.truncated` does not change the coverage passed to the check either (SSRC-01). A page walk calls `ctx.truncated` when it exits on the cap while upstream still says there is more (`totalPages` in gbtb, the last-page number in nparks, `hasNextPage` in nlb, `resultCount` in sentosa, `total_records` in sistic). The console-only and silent caps stay as they are, so there is no guard test that every `MAX_*` appears in a `withinBudget(` or `truncated(` call.
- steps:
  1. Move the caps that report today onto the helper, one source at a time: sistic's `listingPagination` and `detailFetchBudget`, esplanade, visitsg, sentosa's `MAX_PAGES_PER_MONTH` and meetup's `ONLINE_TZ_FETCH_LIMIT`, then sportshub once #281 is fixed, gbtb, nparks and nlb once #262 is fixed, and luma once #280 is fixed. Keep each `selector`, `detail`, `url` and `truncation` byte for byte, so the key `health-history.ts:129` counts days on stays the same, and so do the digest's sections and headline. sentosa's JSS-fallback warning (sentosa.ts:466-483) is not our cap and stays as it is.
- pinned by: `tests/sources/sistic-pagination-cap.test.ts`, `tests/lib/sistic-on-sale.test.ts:372`, `tests/lib/sports-hub-onsale.test.ts`, `tests/sources/esplanade.test.ts`, `tests/sources/stb.test.ts` (the venue-page fetch budget), `tests/sources/sentosa.test.ts` (month paging and the truncation report), `tests/sources/meetup.test.ts` (the online detail-page budget), `tests/lib/health-history.test.ts:84-90`, `tests/lib/email-health-summary.test.ts:187`, `tests/lib/structure-warnings.test.ts`. Add `tests/lib/source-run.test.ts` cases for `withinBudget` at cap minus 1, cap and cap plus 1.
- depends on: SSRC-01. #262 (fix first). It makes gbtb's, nparks's and nlb's `MAX_PAGES` record a budget truncation when it cuts the page walk (gardens-by-the-bay.ts:78, nparks.ts:357, nlb.ts:130); it lands on a fix/262 branch and merges into the integration branch before this candidate. This candidate changes no behavior. Once it has merged, those three belong to step 1 with the other reporting caps. #280, fixed first. It makes luma's `DETAIL_FETCH_LIMIT` record a budget truncation when more than 30 events qualify (luma.ts:105, 403). It lands first on its own `fix/280` branch. This finding does not change behavior. #281, fixed first. It makes sportshub's `MAX_DETAIL_FETCHES` warning fire only when events were really left unread, and gives it `truncation: "budget"` (sports-hub.ts:571, 994-1003). It lands first on its own `fix/281` branch. This finding does not change behavior. Once they have merged, luma's and sportshub's caps belong to step 1 too. sportshub's cap cannot move before #281 merges: today it fires on `>=` over the already-sliced list, and `ctx.withinBudget` records only when more items were eligible. For luma's cap the owner decides first, in #280's fix, and for nparks's `MAX_PAGES` in #262's fix.
- size: about 50 lines changed / 10 source files, 1 test file
- risk: low. No row and no digest line changes. Making the console-only and silent caps reach the digest, giving sistic's two `truncation: "budget"`, raising a cap, and letting a detail cap skip the abandoned-row check would all change existing output and are not done (D10 in #69).
- verdict: do.

### SSRC-03 Split `scrapeSportsHub` into a listing reader, a pure detail reader and a time-strategy table
- kind: long-function
- where: apps/scraper/src/sources/sports-hub.ts:366-1083 (`scrapeSportsHub`), apps/scraper/src/sources/sports-hub.ts:116-365 (listing parsers), apps/scraper/src/sources/sports-hub.ts:1100-1142 (`readSportsHubLiveListing`)
- now: 718 lines, 128 branches, depth 7, five closures (`fetchListing`, `collect`, `needsTime`, `mergeDateWithTime`, `sgtDateComponents`) and four collections shared across the body (`inserts`, `seen`, `toEnrich`, `matchSplits`). The detail loop alone is lines 576-932. It reads date drift, the on-sale signature, the Dates panel, the price, the per-match split and a seven-step time chain, all inside one `batch.map` callback whose early `return`s decide which later steps run. Example: to find where a concert's final `start_time` comes from, a reader traces nine assignments (lines 506, 620, 673, 775, 796, 839, 866, 892, 915). Whether the last five run depends on `panelResolved` (668-669), the split `return` (757) and a regex for an AEM marker (822). The comment at 969-974 counts "EIGHT" with line numbers that no longer match. Everything between the fetch at 584 and the catch at 920 is synchronous and pure apart from structure warnings and fetch-failure records. `readSportsHubLiveListing` repeats the AEM fetch with its own headers (1101-1107) and the detail fetch-and-split (1112-1140).
- target shape:
  - `lib/handlers/sportshub-listing.ts` (move). `parseCardListingJson(html: string): ScraperEvent[]`, `cardToEvent`, `aemSlug`, `dayAfter`, `decodeHtmlEntities`, `parseEventCards(html: string): ScraperEvent[]`, `resolveUrl`, `slugFromHref`, `EVENTS_URL`.
  - `lib/handlers/sportshub-detail.ts` (new, pure).
    - `applyKallangDetail(event: ScraperEvent, html: string): ScraperEvent[]`. It copies `event`, then runs the steps below in today's order. It returns the split rows when `splitKallangSeries` returns some, else `[copy]`.
    - `applyKallangDateDrift(event: ScraperEvent, html: string): void`, lines 609-628.
    - `stashKallangOnSaleSignature(event: ScraperEvent, html: string): void`, lines 658-664. It runs before the panel, as today.
    - `applyKallangDatesPanel(event: ScraperEvent, panel: KallangDatesPanel | null): { panelResolved: boolean }`, lines 666-719.
    - `applyKallangPrice(event: ScraperEvent, html: string): void`, lines 735-740.
  - `lib/handlers/sportshub-time.ts` (new, pure).
    - `mergeDateWithTime(existingISO: string | null, newDate: string): string`, from the closure at 536-558.
    - `sgtDateComponents(iso: string)`, from 567-569.
    - `resolveKallangTime(html: string, base: { start_time: string, end_time: string | null }): KallangTime | null`, where `KallangTime = { start_time: string, end_time?: string | null, via: KallangTimeVia }`.
    - The order lives in `KALLANG_TIME_STRATEGIES: readonly KallangTimeStrategy[]`, with `KallangTimeStrategy = (page: { html: string, text: string }, base) => KallangTime | "stop" | null`. The entries are `jsonLdInstant` (773-781), `eventTimePanel` (791-801), `aemTemplateStop` (822), `showTime` (827-845), `doorsOpen` (851-873), `dailyHours` (876-903) and `heldAt` (906-919). `"stop"` is a real outcome. The AEM guard stops the chain, and so does an invalid hour in `doorsOpen` (864 `return`s), while an invalid hour in `showTime` falls through. A table makes that difference visible, where today it hides in which branch says `return`.
  - `sources/sports-hub.ts` keeps I/O. `listSportsHub(ctx): Promise<{ events: ScraperEvent[], coverage: ListingCoverage }>` holds Path A, the DOM fallback and Path B (411-445), plus the blob coverage #242 added (`fromBlob`) and the structure warning for a blob that yields 0 (466-477). `applyKallangDatePipeline(events)` holds 501-508. `readKallangDetails(ctx, events): Promise<ScraperEvent[]>` does `ctx.withinBudget` for the cap, `mapWithConcurrency(…, 5)` for each fetch plus `applyKallangDetail`, a `resolveKallangTime` call when the row is not panel-resolved and still `needsTimeEnrichment`, and the flatten and dedupe from 939-950 in listing order. `extractKallangReleaseTimes(events)` holds 987-1025. `collectSportsHub` is the 10-line body shown in SSRC-01.
  - `readSportsHubLiveListing` calls `fetchAemListing(ctx)` and `fetchKallangDetailHtml(ctx, url)` from the same file. It keeps its own fail-safe rules (throw on a listing failure, keep the listing id on a detail failure).
- steps:
  1. Add a characterization test first. `tests/sources/sports-hub-detail-characterization.test.ts` drives `scrapeSportsHub` over every page in `tests/fixtures/kallang/` and `tests/fixtures/sportshub/` with a mocked fetch and snapshots the rows passed to `upsertEvents`.
  2. Move the listing parsers to `sportshub-listing.ts`. Re-export them from `sources/sports-hub.ts` so the four test files that import them stay unchanged.
  3. Lift the two closures to `sportshub-time.ts` and the time chain into `resolveKallangTime` with the strategy table. Keep every regex byte for byte. The snapshot from step 1 must not move.
  4. Lift the rest of the detail body into `applyKallangDetail`. The detail loop becomes a fetch plus one call.
  5. Extract `listSportsHub` and `extractKallangReleaseTimes`, then move to `defineSource` (SSRC-01) and `ctx.withinBudget` (SSRC-02).
  6. Point test imports at the handler files and drop the re-exports. Update the sportshub time-strategy order in `docs/scraper-workflow.md` and its zh-CN copy, which still lists "JSON-LD → daily-operating-hours → held/scheduled → Show Time".
- pinned by: `tests/sources/sports-hub.test.ts` (46 tests), `tests/sources/sports-hub-aem.test.ts` (19), `tests/sources/sports-hub-fixture.test.ts`, `tests/sources/sports-hub-match-split.test.ts`, `tests/lib/sports-hub-fetch-telemetry.test.ts`, `tests/lib/sports-hub-onsale.test.ts`, `tests/lib/handlers/sportshub*.test.ts`. Add the step 1 snapshot first.
- depends on: #183 (fix first). It changes the date-only placeholder `cardToEvent` writes (sports-hub.ts:224-225), and step 2 moves that function; PR #233 is not merged yet. Only step 2 waits. #259 (fix first). It changes how `cardToEvent` and the legacy `parseEventCards` append the venue to the description and then cut it at 500 characters (sports-hub.ts:194-198, 334-336), and step 2 moves both functions; it lands on a fix/259 branch and merges into the integration branch before this candidate. This candidate changes no behavior. Only step 2 waits. #281, fixed first. It changes the check and the warning of sportshub's detail cap (sports-hub.ts:571, 994-1003), and step 5 moves that cap onto `ctx.withinBudget`. It lands first on its own `fix/281` branch. This finding does not change behavior. Only step 5 waits for it. #293 and #294, fixed first. #293 changes the `source_id` the fallback parsers produce (sports-hub.ts:132-134, 343, 418-445, 1064), so a fallback run writes no second row for a show that is already stored; #294 changes when a card without `dates` is dropped (sports-hub.ts:183-186, 1076-1080), so a show still on the listing is not reported as an abandoned row. Step 2 moves those parsers, and step 5 extracts `listSportsHub` and moves the abandoned-row check; each fix lands first on its own `fix/N` branch. This finding does not change behavior. Steps 2 and 5 wait. SSRC-01 for step 5, PIPE-04 for the concurrency call. Step 3 and SSRC-10 together cover and replace PIPE-12. This finding is the sportshub half. The 12-hour math stays inside the sportshub strategies with its own guards, so it is not shared.
- size: about 690 lines moved, `scrapeSportsHub` from 718 to about 60 lines / 4 source files, about 6 test files re-pointed
- risk: medium. Steps 2 to 4 are moves. They do not change what any parser accepts. The hazard is order. The on-sale signature is stashed before the split, and a split skips the time chain. The step 1 snapshot pins both. The ADD-only rule is not engaged unless a regex changes on the way, and none should. The detail loop's catch wraps the whole parse (sports-hub.ts:919-927), so a parse throw is recorded as a fetch failure today. `readKallangDetails` keeps that catch and the record it writes, or `mapWithConcurrency` would return the throw as a value and the digest would lose the line.
- verdict: do.

### SSRC-04 Split `fetchDetailTime` into pure steps around the DeepSeek call, and give `scrapeSistic` one row type instead of three side tables
- kind: long-function
- where: apps/scraper/src/sources/sistic.ts:42-59 (`formatErrorReason`, frozen, not edited), 357-394 (`fetchDetail`), 412-720 (`fetchDetailTime`), 751-891 (`enrichWithDetailTimes`), 964-1343 (`scrapeSistic`)
- now: `fetchDetailTime` is 309 lines with 66 branches and five strategies. Step 2 (505-694) is a 190-line DeepSeek cache-call-apply block between two cheap pure steps. The function also takes an out-parameter (`rawSink`, 415-420) because its return type could not grow. Its outer `catch {}` (716-718) swallows any throw from the body. `fetchDetail` records a non-OK status, a network error and a body-read failure itself, files a 200 with a non-JSON body as a structure warning, and returns null (357-394, #94). `scrapeSistic` is 380 lines with 71 branches. It keys three side tables by alias or array index (`aliasMap` 980, `boundsMap` 984, `needsAutoFix` 977), and a fourth (`detailMap`, 1197) is filled by a callee through a parameter. `boundsMap` has one more reader: the expired-entry correction #127 added (1280-1313). That block reads the DB with `loadUnendedRowIds`, decides with `structuredRunHasEnded` which expired entries are written back to correct a stored row, and records a structure warning when the two disagree, all inline in the body. It also makes the array `upsertEvents` receives differ from the `found` returned (1331-1342). Example: to learn why an event lost its `end_time`, a reader follows `aliasMap` to an index, into `enrichWithDetailTimes`, into five strategies, and back to "Fix B" (873-881). The price-floor pass (1215-1257) is a pure decision written inline. `formatErrorReason` has no production caller (`rg formatErrorReason` finds only its test).
- target shape:
  - `lib/handlers/sistic-detail.ts` (new, pure).
    - Moved as they are: `isScheduleText`, `hasCalendarDate`, `normalizeOverflowTime`, `isWithinStructuredRun`, `structuredRunHasEnded`, `contradictsStructuredStartYear`, `parseOnSaleDate`, `mapDetailToTicketFields`, `splitIso` and the `SisticDetailResponse` type.
    - `parseDetailScheduleLocal(detail: SisticDetailResponse, bounds: RunBounds): ScheduleResult | null` holds steps 1 and 1b (429-501).
    - `detailDeepSeekText(detail: SisticDetailResponse): string | null` holds step 2's gate and prompt text (505-527).
    - `parseDetailTimeOnly(detail: SisticDetailResponse): ScheduleResult | null` holds steps 3 and 4 (698-713).
    - `applyDetailSchedule(event: ScraperEvent, schedule: ScheduleResult, nowMs: number): void` holds 828-881, with the clock passed in.
    - `selectDetailCandidates(rows: readonly SisticRow[], knownOnSaleIds: Set<string> | undefined): { candidates: SisticRow[], forTime: number, forOnSale: number }` holds 774-790. The cap moves to `ctx.withinBudget`.
    - `splitExpired(events: ScraperEvent[], nowMs: number): { live: ScraperEvent[], expired: ScraperEvent[] }` holds 1275-1287.
  - `lib/handlers/sistic-price.ts` gains `sisticDetailPriceFloor(event: ScraperEvent, detail: SisticDetailResponse | undefined): number | null`, the 1215-1257 cascade. This is an ADD to an existing file.
  - `lib/handlers/sistic-listing.ts` (new, pure).
    - `pickSisticListingTimes(extracted: ScheduleResult | null, ev: SisticListingRow, today: Date): { start: string, end: string | null, missed: boolean }` holds 1078-1109.
    - `sisticListingToEvent(ev: SisticListingRow, sourceId: string, times): ScraperEvent` holds 1111-1146.
  - `sources/sistic.ts` keeps I/O.
    - `interface SisticRow { event: ScraperEvent, alias: string, bounds: RunBounds, needsAutoFix: boolean, detail?: SisticDetailResponse }` replaces the four tables.
    - `listSistic(ctx): Promise<{ rows: SisticListingRow[], coverage: ListingCoverage }>` holds the page walk (992-1155), the empty-page gap warning and the pagination report (1167-1177).
    - `resolveDetailSchedule(detail, bounds, alias): Promise<ScheduleResult | null>` is `parseDetailScheduleLocal(...) ?? (await askDetailDeepSeek(...)) ?? parseDetailTimeOnly(detail)`. That is today's order, because steps 1 and 1b return before step 2 and a step-2 miss falls through to steps 3 and 4.
    - `askDetailDeepSeek` keeps lines 515-693 unchanged until PIPE-09 replaces it.
    - `collectSistic` lists, maps to rows, fetches details for the candidates, applies ticket fields, price floor and occurrences (`generateSisticOccurrences` reads `row.detail`), splits off the expired rows, reads the stored rows and picks #127's correction rows, runs autofix, and returns `{ events: [...live, ...corrections], listedIds: seen, coverage, found: live.length }`.
  - `fetchDetailTime(alias, bounds)` stays exported as `fetchDetail` plus `resolveDetailSchedule`, without `rawSink`, so its roughly 20 test assertions stay valid.
- steps:
  1. `formatErrorReason` has no production caller. It is frozen: it stays in `sources/sistic.ts`, step 2 does not move it, and P8 decides. Its `describe` block (sistic.test.ts:2518-2549) stays with it.
  2. Move the pure helpers named above to `sistic-detail.ts` and `sistic-listing.ts`, with re-exports from `sources/sistic.ts`.
  3. Extract `parseDetailScheduleLocal`, `detailDeepSeekText` and `parseDetailTimeOnly`. Keep each strip expression as it is. Steps 1b and 2 decode `&amp;` and `&nbsp;`, while steps 3 and 4 only strip tags (487-491 against 699 and 708). Merging them would be a MODIFY.
  4. Extract `applyDetailSchedule`, `sisticDetailPriceFloor` and `splitExpired`.
  5. Introduce `SisticRow`. `enrichWithDetailTimes` keeps its current signature as an adapter over rows for the 78 assertions that call it. A later commit re-points those tests and deletes the adapter and `rawSink`.
  6. Move to `defineSource` and `ctx.fetchJson`. The hand-written failure records and non-JSON branches in `fetchDetail` and the page walk go to `ctx.fetchJson`, and the digest lines stay the same.
- pinned by: `tests/sources/sistic.test.ts` (118 tests, including the cached-negative-answer cases for `fetchDetailTime` and #127's expired-entry correction), `tests/sources/sistic-fixture.test.ts`, `tests/sources/sistic-pagination-cap.test.ts`, `tests/sources/abandoned-rows-coverage.test.ts`, `tests/lib/sistic-fetch-telemetry.test.ts`, `tests/lib/sistic-on-sale.test.ts`, `tests/lib/handlers/sistic-price.test.ts`, `tests/lib/handlers/sistic.test.ts`. Add a direct test of `parseDetailScheduleLocal` over the payloads in `tests/sources/sistic-fixture.test.ts` before step 3.
- depends on: SSRC-01 and SSRC-02 for step 6, PIPE-09 for the DeepSeek block, PIPE-11 for the hand-built `+08:00` strings inside `applyDetailSchedule`, which move unchanged. #272 (fix first). It either drops the `review_status: null` sistic writes on every row (sistic.ts:1145, inside the code `sisticListingToEvent` takes) or makes `upsertEvents` keep a `confirmed` that a null would overwrite, as the owner chooses; it lands on a fix/272 branch and merges into the integration branch before this candidate. This candidate changes no behavior. #271 (fix first). It changes nparks's use of a UTC date as its fallback marker, and its fix notes ask for sistic's identical fallback (sistic.ts:1105-1107, inside the code `pickSisticListingTimes` takes) to be checked in the same change; it lands on a fix/271 branch and merges into the integration branch before this candidate. This candidate changes no behavior. Both hold back only the step that extracts `pickSisticListingTimes` and `sisticListingToEvent`. #285 (fix first). The DeepSeek block builds an ISO string from unchecked answer fields (sistic.ts:613-619, 685-690); the fix for #285 checks the fields at the boundary in `deepseek.ts`, so this block then only sees well-formed answers. This finding does not change the block: step 3 splits `fetchDetailTime`, and the block becomes `askDetailDeepSeek`; the fix lands on a fix/285 branch and merges into the integration branch before this finding. This finding changes no behavior. Only step 3 waits.
- size: about 500 lines moved, `scrapeSistic` from 380 to about 90 lines, `fetchDetailTime` from 309 to about 10 / 4 source files, about 5 test files
- risk: medium. Moves only. The DeepSeek block is not rewritten here, so cache keys, floors and the "remember on both exits" rule stay where they are. #127's correction rule moves unchanged and still writes an expired entry back only when its `end_date` has passed too.
- verdict: do.

### SSRC-05 sistic fetches the same detail payload twice, the second time one event at a time
- kind: mixed-responsibility
- where: apps/scraper/src/sources/sistic.ts:903-962 (`generateSisticOccurrences`), apps/scraper/src/sources/sistic.ts:1197-1198 and 1272
- now: `generateSisticOccurrences(inserts, aliasMap, details?)` reads the `detailMap` the time-enrichment pass filled and calls `fetchDetail` only for an event with no payload, including one whose earlier request failed (sistic.ts:923-925). `scrapeSistic` passes `detailMap` in at 1272. `tests/sources/sistic.test.ts` pins one detail request per event per scrape.
- verdict: fixed by #93 (PR #180), nothing left. Replacing `detailMap` with `SisticRow.detail` belongs to SSRC-04 step 5.

### SSRC-06 Split `scrapeEventbrite`, and type the search result at the boundary instead of `any`
- kind: long-function
- where: apps/scraper/src/sources/eventbrite.ts:289-781 (`scrapeEventbrite`), 38-135 (three detail fetchers), 253-283 (`searchEventbrite`)
- now: 493 lines, 109 branches. Search results are `any` at five sites (253, 254, 277, 296, 301), so every field read in the mapping loop (330-413) is unchecked. The loop rebuilds a 23-entry `MONTH_NAMES` table for each result (344-368) to read an end date out of the title. Description candidates carry an index into `rawEvents` and `allEvents`, two arrays over the same objects (491-506, 535, 548). The description block (508-737) has three exits that write the same `raw_date_text` excerpt (560-561, 617-618, 654-655) and holds the DeepSeek flow that PIPE-09 names. The three detail fetchers each end in `if (!res.ok) return null` and a bare `catch { return null }` (41, 54, 69, 72, 106, 132). An image, description or price refusal is indistinguishable from "none", which is CLAUDE.md rule 2 and is defect #289.
- target shape:
  - `lib/handlers/eventbrite.ts` (new, pure).
    - `interface EventbriteResult` with every field optional, `id` included. A result with no `id` becomes an `"undefined"` source id today, and dropping such results would change existing output, so it is not done (D10 in #69).
    - `parseEventbriteResult(raw: unknown): EventbriteResult | null`.
    - `eventbriteToEvent(eb: EventbriteResult, opts: { onSaleColumn: boolean }): ScraperEvent` holds 337-412. The env read stays in the caller.
    - `titleRangeEndDate(title: string): string | null` holds 369-380, with the month table hoisted.
    - `priceFromTicketClasses(data: unknown): EventbritePrice | null` holds 108-131.
    - `selectDescriptionCandidates(pairs: readonly { eb: EventbriteResult, event: ScraperEvent }[]): DescriptionCandidate[]` holds 487-506.
    - `applyDescriptionSchedule(event: ScraperEvent, parsed: ScheduleResult, apiStartDate: string | undefined, description: string): void` holds 547-565.
    - `appendDescriptionExcerpt(event: ScraperEvent, description: string): void` replaces the three copies.
    - Moved as they are: `toISOTimestamp`, `isSingaporeEvent`, `isSingaporeEventDetail`, `hasLocationSignal`, `isLocatedInSingapore`, `isMidnightUTC`, `SINGAPORE_PLACE_ID`.
  - `sources/eventbrite.ts` keeps `listEventbrite(ctx): Promise<EventbriteResult[]>` (the two searches, the merge and the two location warnings, 301-328 and 415-426), the image, price and description fetchers, which like the search keep calling `politeFetch` directly, with both caps left console-only or silent as today (SSRC-02), the DeepSeek block until PIPE-09, and `collectEventbrite`.
- steps:
  1. Add `parseEventbriteResult` with a test built from the search fixtures already in `tests/sources/eventbrite.test.ts`. Use it at the boundary in `searchEventbrite`. No behaviour change, but `any` is gone. The eventbrite part of SSRC-09 defers to this step.
  2. Move the pure helpers listed above, with re-exports for the existing test imports.
  3. Extract `eventbriteToEvent`, `titleRangeEndDate` and `priceFromTicketClasses`.
  4. Extract `selectDescriptionCandidates`, `applyDescriptionSchedule` and `appendDescriptionExcerpt`. Replace the index-coupled arrays with `{ eb, event }` pairs.
  5. Move to `defineSource`. The search and the three detail requests do not move onto `ctx.fetchJson`. Their URLs all carry the API key as `?token=` (eventbrite.ts:40, 66, 103, 268), `recordFetchFailure` keeps the url as it is (fetch-failure-stats.ts:78-90), and a recorded failure reaches the digest and `scrape_health_snapshots` (health-history.ts:113-121). They keep calling `politeFetch` directly. Recording the detail failures is defect #289 and comes with its fix, not with this finding.
- pinned by: `tests/sources/eventbrite.test.ts` (96 tests, including `toISOTimestamp`, `isSingaporeEvent` and price cases), `tests/lib/inline-rule-learning-text.test.ts` (it reads this file's text, so check it after each move), `scripts/retire-non-sg-eventbrite.ts`, which imports `isSingaporeEventDetail` and must be re-pointed.
- depends on: SSRC-01 for step 5, PIPE-09 for the DeepSeek block, DATE-06 for the month table, PIPE-11 for `toISOTimestamp`'s `Intl` math, which moves unchanged. #266 (fix first). It changes the description block's order, which calls `parseRecurringSchedule` first (eventbrite.ts:545), and the lines right after that write the result into `start_time` and `end_time` (547-558), which step 4 extracts as `applyDescriptionSchedule`; it lands on a fix/266 branch and merges into the integration branch before this candidate. This candidate changes no behavior. Only step 4 waits. #285 (fix first). The DeepSeek block builds an ISO string from unchecked answer fields, and `new Date(...).toISOString()` throws a RangeError on an answer like `7pm` (eventbrite.ts:643-651, 692-699); the fix for #285 checks the fields at the boundary in `deepseek.ts` and makes the empty `catch` at :733 log the error. This finding does not change the block, which stays in `sources/eventbrite.ts`; step 4 extracts `applyDescriptionSchedule` and `appendDescriptionExcerpt` from the same description block (508-737); the fix lands on a fix/285 branch and merges into the integration branch before this finding. This finding changes no behavior. Only step 4 waits. #289 (fix first). It makes the 3 detail fetchers record a failure (eventbrite.ts:38-135), with `?token=` stripped from the URL before it is recorded. Those 3 functions stay in `sources/eventbrite.ts`, and step 3 extracts `priceFromTicketClasses` (108-131) from the price fetcher; the fix lands on a fix/289 branch and merges into the integration branch before this finding. This finding changes no behavior. Only step 3 waits.
- size: about 250 lines moved, `scrapeEventbrite` from 493 to about 80 (about 260 until PIPE-09 lands) / 3 files plus 1 script
- risk: medium. Moves and a boundary type. `parseEventbriteResult` must accept every shape the current code tolerates, a result with no `id` included.
- verdict: do.

### SSRC-07 gbtb queries the DB once per "Until X" item inside the page loop
- kind: mixed-responsibility
- where: apps/scraper/src/sources/gardens-by-the-bay.ts:67-382 (`scrapeGBTB`), 152-177 (the per-item read), 156-161 and 210-215 (the same source id built twice), 223-225 (free rule), 312-367 (occurrence variant)
- now: 316 lines, 66 branches, depth 6. The listing loop does all of this in one body: fetch, record fetch failures and a 200 with a non-JSON body (89-113), count pages for the abandoned-row check (`pagesRead`, `totalPages`, 115-116), parse, decide the date kind, await a Supabase read for each "until" item, map the event, check the last page, and record a gap warning when a page before the last comes back empty (251-260). A read error fails the run before any write (162-175, #95), so a transient DB error no longer writes the end date over the start. It is still a per-item read, though, so N "until" items cost N requests. The source id expression is written twice. The free rule mixes a phrase regex with a title allow-list in one expression.
- target shape:
  - `lib/handlers/gbtb-listing.ts` (new, pure).
    - The `GBTBItem` and `GBTBResponse` types.
    - `gbtbSourceId(item: GBTBItem): string | null`.
    - `gbtbInfoText(item: GBTBItem): string`.
    - `isGbtbFree(title: string, infoText: string, description: string | null): boolean`.
    - `gbtbItemToEvent(item: GBTBItem, times: { start: string, end: string | null }): ScraperEvent`.
    - `gbtbImageUrl(item: GBTBItem): string | null`.
  - `sources/gardens-by-the-bay.ts` keeps I/O.
    - `listGbtb(ctx): Promise<{ items: GBTBItem[], coverage: ListingCoverage }>` holds the page walk, the gap warning and `ctx.truncated` on `totalPages`.
    - `loadStoredStartTimes(ids: string[]): Promise<Map<string, string>>` reads all "until" items with `.in("source_id", ids)` and throws on error. It reads 50 ids per chunk with the `inChunks(ids, 50, …)` that PIPE-20 adds in #147, so the URL stays short, the same as `upsertEvents` (upsert.ts:82 and 136-137, #89) and `loadUnendedRowIds` (ended-rows.ts:116 and 161-166, #127), and is not one more hand-written copy.
    - `resolveGbtbTimes(infoText: string, sourceId: string, stored: Map<string, string>): Promise<{ start: string, end: string | null, needsAutoFix: boolean }>` holds 140-197.
    - The detail-price loop runs on `mapWithConcurrency`. Its cap (gardens-by-the-bay.ts:29, 283) reports nothing today and stays a plain slice (SSRC-02).
    - `collectGbtb` ends with the occurrence stage.
- steps:
  1. Add a test to `tests/sources/gbtb.test.ts`. Two "until" items must issue one events read.
  2. Move the pure helpers. `slugFromUrl` keeps its export, because it defines gbtb's `source_id` (first pass, "Not duplication").
  3. Replace the per-item read with the batched read. Keep today's behaviour: a read error fails the run, before any write.
  4. Move to `defineSource`. The occurrence variant becomes PIPE-02's helper with its gbtb option.
- pinned by: `tests/sources/gbtb.test.ts` (38 tests, including "does NOT call applyDateAutoFix on the 'until X' branch" at 538 and the case that a failed read fails before any write), `tests/sources/gbtb-fixture.test.ts`, `tests/lib/handlers/gbtb.test.ts`, `tests/lib/handlers/gbtb-price.test.ts`. The test mock at gbtb.test.ts:9-35 stubs `maybeSingle` and must learn `.in()`.
- depends on: SSRC-01, PIPE-02 for the occurrence variant, PIPE-20 in #147 (`inChunks`) for the batched read. #262 (fix first). It makes gbtb's page walk record a budget truncation when `MAX_PAGES` cuts it (gardens-by-the-bay.ts:78), and step 4 moves that walk into `listGbtb`; it lands on a fix/262 branch and merges into the integration branch before this candidate. This candidate changes no behavior. Only step 4 waits.
- size: about 130 lines moved, `scrapeGBTB` from 316 to about 60 / 2 source files, 2 test files
- risk: medium. Only the way rows are read changes, and the error behaviour stays as it is. The free rule and the date logic move unchanged. Editing the title allow-list would be a MODIFY.
- verdict: do.

### SSRC-08 Move visitsg's venue-page parsers out of the source and make the price write one function
- kind: misplaced-logic
- where: apps/scraper/src/sources/stb.ts:317-450 (venue registry, `parseIsoDate`, `extractOfferPrice`), 460-536 (`extractSingaporeSubEvent`), 552-672 (`enrichFromVenueJsonLd`), 674-815 (`extractBodyPrice` and its regexes), 170-269 (`scrapeVisitSG`)
- now: 815 lines. About 470 of them are pure parsers for third-party venue pages, which have nothing to do with fetching visitsingapore.com. `enrichFromVenueJsonLd` (121 lines, 27 branches, depth 6) mixes the venue lookup, a budget cut with its report (556-577), a raw `fetch` with its own headers and timeout, a hand-written failure collection (`failed` plus `recordSweepFailures`, #126), JSON-LD selection, a per-venue date parser and three copies of the price write (610-613, 639-642, 653-656). It fetches one page at a time in a plain loop. A page that will not parse is skipped (663-665). `scrapeVisitSG` records a refused listing (175-189) and throws on zero readable cards (196-203).
- target shape:
  - `lib/handlers/visitsg-cards.ts` (move, pure).
    - `decodeEntities`, `extractCards`, `isVisitSgFree`, `toSourceId`, `VisitSGCard`.
    - New `visitSgCardToEvent(card: VisitSGCard, now: Date): ScraperEvent` from 205-255.
  - `lib/handlers/visitsg-venue.ts` (move plus one new function, pure).
    - Moved: `VenueId`, `VENUE_PATTERNS`, `venueOf`, `parseIsoDate`, `extractOfferPrice`, `extractSingaporeSubEvent`, `extractBodyPrice`.
    - `readVenuePage(html: string, venue: VenueId, priceMissing: boolean): VenuePatch | null`, with `VenuePatch = { start_time?: string, end_time?: string, price?: ExtractedPrice }`. It reproduces 600-660 exactly. The direct Event comes first, then the Singapore sub-event, then body price when there is no JSON-LD. Offers come before body price.
    - `applyVenuePatch(ev: EventInsert, patch: VenuePatch): boolean` is the one price write. It returns `touched`.
  - `sources/stb.ts` keeps `scrapeVisitSG` as a spec, the venue loop as `ctx.withinBudget` plus `ctx.sweep` plus `readVenuePage` plus `applyVenuePatch`, and `enrichPriceFromPatterns`, which SEXT-08 in #158 replaces with the shared `enrichPriceFromProse`. This finding does not touch it.
- steps:
  1. Move the parsers with re-exports, and extract `visitSgCardToEvent` from 205-255. `VENUE_PATTERNS` moves as it is, and new entries stay ADD-only.
  2. Extract `readVenuePage` and `applyVenuePatch`. Keep the `fetchFn` parameter on `enrichFromVenueJsonLd`, because the tests pass a stub.
  3. Move the listing and venue fetches to `ctx`. `ctx.fetchText` takes over the listing's failure record and `ctx.sweep` the venue pages' failure roll-up, with #126's rule kept (escalate only on a block or more than 10% failed). The venue requests keep sending stb's `BROWSER_HEADERS` and the 10 s timeout. Today they go through a `fetchFn` that defaults to the global `fetch`, so that constant is the only User-Agent they carry (see PIPE-08). The digest lines stay the same.
- pinned by: `tests/sources/stb.test.ts` (48 tests, including `enrichFromVenueJsonLd` cases and the venue-page fetch budget), `tests/sources/visitsg-fixture.test.ts`, `tests/sources/mandai-price-fallback.test.ts` (its visitsg half, merged from `stb-price-fallback.test.ts`), `tests/sources/visitsg-recorded.test.ts`. Add a `readVenuePage` table test over the venue pages the stb tests already inline, before step 2.
- depends on: SSRC-01. The price-pattern fallback belongs to SEXT-08 in #158 and is not touched here. `extractOfferPrice` moves as it is, and the sources' offer readers stay as they are, unmerged. OPS-08 notes `NOISE_PHRASES_RE` drifted from the verifier's copy. This move does not touch it. #263 (fix first). It changes how `toSourceId` builds the id of a card that links to a home page or a same-named path (stb.ts:76-83), and step 1 moves that function to `visitsg-cards.ts`; it lands on a fix/263 branch and merges into the integration branch before this candidate. This candidate changes no behavior. #264 (fix first). It stops a card with no readable start date from falling back to the scrape time (stb.ts:217-219), the mapping `visitSgCardToEvent` is taken from; it lands on a fix/264 branch and merges into the integration branch before this candidate. This candidate changes no behavior. Both hold back only step 1.
- size: about 530 lines moved, `stb.ts` from 815 to about 170 / 3 files
- risk: low for the moves. `extractBodyPrice` is a price parser, so it moves byte for byte. Editing it is a MODIFY.
- verdict: do.

### SSRC-09 Upstream JSON is cast to interfaces that claim more than the code trusts
- kind: missing-boundary-parse
- where: apps/scraper/src/sources/sistic.ts:176-216, 376, 1013, 1025-1051, apps/scraper/src/sources/gardens-by-the-bay.ts:31-49, 94, 119, apps/scraper/src/sources/sentosa.ts:111-149, 273, 429, apps/scraper/src/sources/nlb.ts:93, apps/scraper/src/sources/onepa.ts:138, 172, apps/scraper/src/sources/meetup.ts:125, apps/scraper/src/sources/stb.ts:156, apps/scraper/src/sources/eventbrite.ts:42, 70, 107, 276, apps/scraper/src/sources/reddit.ts:17
- now: 15 sites take `res.json()` or `JSON.parse` straight into a type with `as`, or leave it `any`. Only sentosa's month API (273) has a type that matches the code. Every field is optional, `resultCount` is declared `unknown` and narrowed by `parseResultCount` (145-149), and a `data.events` that is not an array records a structure warning (284-295), all added by #97. At the other 14, the types say more than the code believes. `SisticEvent.title` is `string` and `alias` is `string`, yet the code writes `ev.title ?? ""` (1048) and `ev.alias || ev.id` (1051). `SisticResponse.data` is required, yet the code writes `data.data ?? []` (1029). That `?? []` is also where a renamed field reads as zero. While `total_records` is still there, the empty-page check #75 added (1030-1043) records a gap warning. When it is renamed too, `totalRecords` reads 0, the walk ends quietly, and the run reports `found: 0` with status success. gbtb's `data.items?.length ? data.items : (data.searchResults ?? [])` (119) does the same, with a gap warning only while `totalPages` is still there. A reader cannot tell from the type which fields are real.
- target shape: the two patterns already in this slice. sportshub's `AemCard` declares each field `unknown` and `cardToEvent` narrows it (sports-hub.ts:116-127 and 170-246), and sentosa's month API parses `resultCount` and `events` at the boundary. Each JSON source gets a `parse<Name>Page(raw: unknown): <Name>Page | null` in its `lib/handlers/<key>-listing.ts`. For example, `parseSisticPage(raw: unknown): { totalRecords: number, rows: SisticListingRow[] } | null` and `parseGbtbPage(raw: unknown): { items: GBTBItem[], totalPages?: number } | null`. The fields are optional where the code already defends. A null result calls `ctx.warn` with the selector it expected. `ctx.fetchJson` returns `unknown` (SSRC-01), so a new source cannot skip the step. No new dependency. The package has no schema library, and these guards are a few lines each.
- steps:
  1. sistic first, since the most code reads its fields. eventbrite defers to step 1 of SSRC-06 in #155, and this finding does not repeat it.
  2. gbtb and sentosa's JSS path (429) next, each with a test that a renamed top-level field raises a structure warning. For sentosa's month API, only move the parse it already has into `parseSentosaMonthPage`.
  3. nlb, onepa, meetup, stb (the `VisitSGCard` site, stb.ts:156) and reddit last.
- pinned by: `tests/sources/sistic.test.ts`, `tests/sources/gbtb.test.ts`, `tests/sources/sentosa.test.ts`, `tests/sources/nlb.test.ts`, `tests/sources/onepa.test.ts`, `tests/sources/meetup.test.ts`. Add one shape-drift test per source.
- depends on: SSRC-01 (`ctx.fetchJson`, `ctx.warn`)
- size: about 150 lines added, 14 casts removed / 9 files
- risk: low for the types. A new structure warning on a shape change is an ADD.
- verdict: do for sistic; eventbrite is SSRC-06's. maybe for the rest, where the payload is small and the fallbacks are few.

### SSRC-10 `nparks.parseEventCards` holds a link scan, a card mapper, clock math and leftover debug logging
- kind: long-function
- where: apps/scraper/src/sources/nparks.ts:142-336 (`parseEventCards`), 144-159 and 184-188 (debug logging), 243-300 (time resolution), 311-315 (free rule), 338-494 (`scrapeNParks`), 438-451 (the same filter written twice)
- now: 195 lines, 47 branches. Lines 144-159 print the HTML length, a 200-character "First title context" and the char code of the quote before `event-card-title` on every page. Line 184 prints a line for every card that fails to match. That is debugging output left in a production parser, and it buries the real `[nparks]` lines in the run log. The 12-hour math is written twice with the nparks-specific guards (256-270, 285-299). `scrapeNParks` is 157 lines and builds the detail filter twice (439 and 445) only to compare its length with the cap. It also counts pages for the abandoned-row check: it reads the last-page number from the pager (`parseLastPage`, 137-140) and records a gap warning when a page before the last comes back empty (`warnIfGap`, 347-355), both added by #75.
- target shape:
  - `lib/handlers/nparks-listing.ts` (new, pure). It holds `findNparksCardLinks(html: string): NparksCardLink[]` (162-188), `nparksCardToEvent(link: NparksCardLink): EventInsert | null` (190-332), `resolveNparksCardTimes(dateBlockText: string, start: string | null, end: string | null): { start: string | null, end: string | null }` (242-300, which covers and replaces PIPE-12's nparks half, with its `h <= 12` guard and clamp kept), and the moved `parseLastPage`, `normalizeEventType`, `slugFromPath` and `TYPE_HEAD_MAP`.
  - `parseEventCards(html)` becomes `findNparksCardLinks(html).map(nparksCardToEvent)`.
  - `sources/nparks.ts` keeps `fetchPage`, the page walk (returning a `ListingCoverage`, with the gap warning on `ctx.warn`), the date pipeline with its midnight guard (416-421), and the detail loop, whose cap still logs to the console only (SSRC-02).
- steps:
  1. Move the parsers with re-exports of `parseEventCards` and `parseLastPage`. The debug logging moves with the parser unchanged.
  2. Move to `defineSource` and `ctx`.
- pinned by: `tests/sources/nparks.test.ts` (44 tests), `tests/sources/nparks-fixture.test.ts`, `tests/sources/abandoned-rows-coverage.test.ts`, `tests/lib/handlers/nparks.test.ts`, `tests/lib/handlers/nparks-price.test.ts`
- depends on: SSRC-01, SSRC-02. #271 (fix first). It changes nparks's use of a UTC date as "today" and as its fallback marker (lib/handlers/nparks.ts:57-61, sources/nparks.ts:238-240 and 416-421), and step 1 moves the card mapper that holds 238-240; it lands on a fix/271 branch and merges into the integration branch before this candidate. This candidate changes no behavior. Step 1 and later wait. #262 (fix first). It makes nparks's page walk record a budget truncation when `MAX_PAGES` cuts it (nparks.ts:357), and step 2 moves that walk onto `ctx`; it lands on a fix/262 branch and merges into the integration branch before this candidate. This candidate changes no behavior. Only step 2 waits.
- size: about 200 lines moved / 2 files
- risk: low. Moves only. The free rule and the clock guards move unchanged. Deleting the debug logging at 144-159 and 184-185 would change the Actions run log, which is existing output, and is not done (D10 in #69).
- verdict: do.

### SSRC-11 sentosa maps two listing shapes inline and runs its sweep from inside the source
- kind: mixed-responsibility
- where: apps/scraper/src/sources/sentosa.ts:416-572 (`scrapeViaJss`), 574-652 (`scrapeSentosa`), 54-90 (`sweepStaleSentosaRows`), 185-318 (`fetchMonthEvents` and `fetchMonthPage`)
- now: `scrapeViaJss` is 157 lines with 47 branches. It fetches the page through `fetchJssPage` (refusals are recorded), extracts the `__JSS_STATE__` script, walks components, uses `resultCount` to judge whether the embedded events are the whole listing and records two kinds of structure warning, then coerces each of ten fields across two payload shapes, all inside one `try` that turns every failure into `[]`. `scrapeSentosa` maps the API shape a second way (600-629) and runs the sweep only on the API path. That rule lives in the position of one `await` line (636). The month API pages to `resultCount` and reports a short month, the page cap and APIM refusals (185-318, #97). When a month comes back short, the sweep still runs. It only sets rows whose `end_time` has passed to inactive. A failed sweep UPDATE does not throw. It records a `kind: "database"` structure warning (sentosa.ts:74-84, #237).
- target shape:
  - `lib/handlers/sentosa-listing.ts` (new, pure) holds `parseSentosaJss(html: string): JssEventItem[] | null`, `jssItemToEvent(item: JssEventItem): ScraperEvent | null` (487-565), `apiEventToEvent(ev: SentosaEvent): ScraperEvent` (600-629), and the moved `firstString`, `stripHtml`, `findEventListingComponent`, `parseResultCount` and free regex.
  - `sources/sentosa.ts` exports a spec whose `collect` tries the API and falls back to JSS with `ctx.markPartial("JSS fallback")`. The month walk's truncations move to `ctx.truncated`. `afterUpsert(events, run)` runs `sweepStaleSentosaRows` when `run.partial` is empty, which is after every API run, a run with a short month included, as today. The JSS fallback has called `markPartial`, so it does not sweep. The JSS rule becomes data, not position.
- steps:
  1. Move the pure pieces with re-exports.
  2. Move to `defineSource` with `afterUpsert`. The sweep still runs after every API run, so behaviour does not change.
- pinned by: `tests/sources/sentosa.test.ts` (68 tests, including month paging, APIM refusals, the truncation report and #237's failed sweep), `tests/lib/handlers/sentosa.test.ts`
- depends on: SSRC-01. PIPE-15 decides the sweep's status value. This finding only moves the call.
- size: about 240 lines moved / 2 files
- risk: low. Moves only. The sweep's timing, guard and status stay as they are. Sweeping only when `complete` is true would make an API run with a short month skip the sweep too, which would change existing output and is not done (D10 in #69).
- verdict: maybe. The file is not the largest problem, but it is the only `afterUpsert` user and it proves that hook.

### SSRC-12 Two exported `needsTimeEnrichment` functions mean different things
- kind: naming
- where: apps/scraper/src/sources/sistic.ts:730-740, apps/scraper/src/lib/handlers/sportshub.ts:198, callers at apps/scraper/src/sources/sistic.ts:783 and 1266, apps/scraper/src/sources/sports-hub.ts:525 and 961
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
- where: apps/scraper/src/sources/stb.ts (key `visitsg`), apps/scraper/src/sources/gardens-by-the-bay.ts (key `gbtb`), apps/scraper/src/sources/national-gallery.ts (key `natgallery`), apps/scraper/src/sources/sports-hub.ts (key `sportshub`, while its handlers are `lib/handlers/sportshub-*.ts`), apps/scraper/src/lib/orchestrator.ts:264-290
- now: four of 17 files are named for something other than the key that every log line, digest row, `scraper_runs.source` and `events.source` carries. Searching `visitsg` finds `stb.ts` only through its log prefix. The `lib/handlers/` files already use the keys (`sportshub-*`, `gbtb*`, `natgallery*`), so the two directories disagree.
- target shape: `sources/<key>.ts` for every key. The renames are `visitsg.ts`, `gbtb.ts`, `natgallery.ts` and `sportshub.ts`. The `scrape<Name>` export names stay as they are.
- steps:
  1. `git mv` the four files in the same commit that moves each to `defineSource` (SSRC-01 step 2), so each file is touched once. Re-point imports in `orchestrator.ts`, `scripts/retire-abandoned-rows.ts` and the test files.
- pinned by: `tests/lib/orchestrator.test.ts`, `tests/scraper-schedule.test.ts`, the moved files' tests
- depends on: SSRC-01. #183, #259, #261, #262, #263, #264 and #281 (fix first). A rename moves the whole file, and each of these fixes edits a renamed file (#183, #259 and #281 edit sports-hub.ts, #262 edits gardens-by-the-bay.ts, #261, #263 and #264 edit stb.ts). #183 changes `cardToEvent`'s placeholder (sports-hub.ts:224-241), #259 how the description is built (sports-hub.ts:194-198, 334-336), #281 the detail cap's warning (sports-hub.ts:571, 994-1003), #262 the page cap's report (gardens-by-the-bay.ts:78), #261 `parseDate` in `lib/handlers/stb.ts`, which makes the comment at stb.ts:346-352 that says these rows store UTC midnight wrong, #263 `toSourceId` (stb.ts:76-83), and #264 the start-date fallback (stb.ts:217-219). Each lands on a fix/N branch and merges into the integration branch before this candidate. This candidate changes no behavior. Only the rename of the matching file waits, and national-gallery.ts does not wait. If a file that waits has already moved to `defineSource` by then, it is renamed in a commit of its own.
- size: 4 renames, about 30 import lines / about 23 files
- risk: low. No `source_id` and no source key changes.
- verdict: maybe. Cheap, but worth doing only inside SSRC-01's wave.

## Target layout

```
apps/scraper/src/
  lib/
    run/source-run.ts             SourceSpec, Collected, SourceContext, Fetched, defineSource: collect, upsert with occurrences, abandoned check, afterUpsert
    handlers/
      eventbrite.ts               EventbriteResult and its parser, result-to-event map, title end date, ticket-class price, description candidates, SG location rules
      gbtb-listing.ts             GBTB item and page types, page parser, source id, free rule, item-to-event map
      nparks-listing.ts           card-link scan, card-to-event map, card clock times, last-page number, event-type normaliser
      sentosa-listing.ts          JSS state parser, JSS and API item-to-event maps, field coercion, resultCount parse, free regex
      sistic-detail.ts            detail response type, local schedule steps, time-only steps, DeepSeek gate text, schedule apply, candidate selection, ticket fields, on-sale parse, expiry checks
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
| `sources/activesg.ts` | `sources/activesg.ts` | nothing. A spec only (it is in `KNOWN_EMPTY_SOURCES`) |
| `sources/esplanade.ts` | `sources/esplanade.ts` | tail only. No candidate moves the JSON-LD mapping out |
| `sources/eventbrite.ts` | `sources/eventbrite.ts` | pure helpers and mapping to `lib/handlers/eventbrite.ts` (SSRC-06) |
| `sources/gardens-by-the-bay.ts` | `sources/gbtb.ts` | types, source id, free rule, map to `lib/handlers/gbtb-listing.ts` (SSRC-07) |
| `sources/heritage.ts` | `sources/heritage.ts` | nothing yet. Two specs (`heritage-museum`, `heritage-fest`), still out of `ALL_SOURCES` |
| `sources/luma.ts` | `sources/luma.ts` | tail only. JSON-LD override per PIPE-07 |
| `sources/mandai.ts` | `sources/mandai.ts` | tail only. Already throws on a parse failure |
| `sources/meetup.ts` | `sources/meetup.ts` | tail only. JSON-LD override per PIPE-07, dead strip loop per PIPE-18 |
| `sources/national-gallery.ts` | `sources/natgallery.ts` | tail only |
| `sources/nlb.ts` | `sources/nlb.ts` | tail only. The fix for #262 adds the page cap report, and SSRC-02 step 1 moves it onto `ctx.truncated` |
| `sources/nparks.ts` | `sources/nparks.ts` | card parser to `lib/handlers/nparks-listing.ts` (SSRC-10) |
| `sources/onepa.ts` | `sources/onepa.ts` | tail only. The page cap is not reported today and stays unreported (SSRC-02, D10 in #69) |
| `sources/reddit.ts` | `sources/reddit.ts` | tail only. Still disabled |
| `sources/sentosa.ts` | `sources/sentosa.ts` | JSS and API maps to `lib/handlers/sentosa-listing.ts`. Sweep to `afterUpsert` (SSRC-11) |
| `sources/sistic.ts` | `sources/sistic.ts` | pure steps to `sistic-detail.ts` and `sistic-listing.ts`, price floor to `sistic-price.ts` (SSRC-04) |
| `sources/sports-hub.ts` | `sources/sportshub.ts` | parsers to `sportshub-listing.ts`, detail body to `sportshub-detail.ts`, time chain to `sportshub-time.ts` (SSRC-03) |
| `sources/stb.ts` | `sources/visitsg.ts` | cards to `visitsg-cards.ts`, venue parsers to `visitsg-venue.ts` (SSRC-08) |
| (new) | `lib/run/source-run.ts` | the contract (SSRC-01, SSRC-02) |

`lib/handlers/<key>.ts` keeps only the `handle(rawText, context)` entry that `lib/date-handler.ts:20-31` loads by key. The new `-listing`, `-detail` and `-time` files follow the existing `<key>-<aspect>.ts` naming (`sportshub-price.ts`, `sportshub-dates-panel.ts`). `lib/run/source-run.ts` is added by SSRC-01 in #154, and its folder follows the target layout in #144, which lands before it (D6 in #69). The files #155 adds while splitting the sources all sit in `lib/handlers/`.

## Leave as is

- `sources/mandai.ts:300-425` (`scrapeMandai`, 126 lines, 24 branches). Linear, one job, and it already throws on a broken template. It is the model for rule 1. Only its tail moves.
- `sources/esplanade.ts:333-428` (`scrapeEsplanade`, 96 lines). Already list, select with a reported budget, detail, map and tail. It is the existing proof that the SSRC-01 shape fits.
- `sources/esplanade.ts:129-142` (`selectDetailUrls`). A pure budget selection with a test. It moves onto `ctx.withinBudget` only for the report.
- `sources/national-gallery.ts:347-393` (`scrapeNatGallery`, 47 lines). Throws when the sitemap is missing. Tail only.
- `sources/stb.ts:109-168` (`extractCards`, 60 lines). One job, pure and tested. It moves files and does not change, except that step 3 of SSRC-09 (optional) replaces the cast at line 156.
- `sources/stb.ts:731-815` (`extractBodyPrice`, 85 lines, 27 branches). A linear ordered cascade. It moves byte for byte, because restructuring a price parser is a MODIFY.
- `sources/sports-hub.ts:284-364` (legacy `parseEventCards`, 81 lines). Linear and only a fallback. It moves untouched.
- `sources/sistic.ts:317-342` (`hasCalendarDate`). Dense, but every clause carries a dated incident. It moves untouched.
- `sources/sistic.ts:237-290` (`parseOnSaleDate`, `mapDetailToTicketFields`). Small, pure and documented. They move untouched.
- `sources/sentosa.ts:54-90` (`sweepStaleSentosaRows`). PIPE-15 owns its semantics.
- The per-source date accept predicates (`nparks.ts:416-421`, `sistic.ts:1078-1083`, `sports-hub.ts:505`, `gardens-by-the-bay.ts:180-183`). The first pass judged them per-source content, and I agree. Each is one expression.
- `sources/activesg.ts`, `sources/reddit.ts`. Under 45 lines each.

## Could not check

- `sources/luma.ts` and `sources/meetup.ts` beyond their scrape functions, the cap lines and the lines PIPE-07 cites. I did not read `normalizeEvent`, `fetchCategoryPage` or the geo filters line by line, so I propose no handler moves for them.
- `sources/mandai.ts:1-299`, `sources/heritage.ts` internals, `sources/national-gallery.ts:1-346`, `sources/onepa.ts:1-227` and `sources/nlb.ts:1-193`. I read their tails, caps and fetch sites only.
- The `lib/handlers/` files and `lib/` modules the sources call. I read their exports and import lines only, as the kickoff directs.
- The test files. I read import lists, `describe` names, mock setups and counts only, not assertions.
- No test was run.
