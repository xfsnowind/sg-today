# Structure findings: web server side, admin, lib, shared packages, workers

Slice: `apps/web/app/admin/**`, `apps/web/app/api/**`, server pages and routes under `apps/web/app/**`, `apps/web/middleware.ts`, `apps/web/lib/**`, `apps/web/i18n/**`, `packages/*/src/**`, `workers/*/src/**`. The frozen `admin/review/[id]/page.tsx` (WEB-01, P8 decides) is excluded.

Metrics, from `files.tsv` and `functions.tsv` filtered to the slice's `git ls-files` list (non-test `.ts`/`.tsx`, `"use client"` files kept only under `app/admin/`): 137 files (136 have a TSV row, `middleware.ts` has none), 16,263 lines, 4 files over 500 lines (`admin/runs/page.tsx` 1,210, `admin/review/page.tsx` 675, `lib/event-utils.ts` 610, `packages/supabase-client/src/events.ts` 577). 403 functions, 28 over 80 lines, 13 over 25 branches, 1 with more than 5 parameters (`formatTime`, 7), 7 components with 8 or more hooks (`RunsPageContent` 17, `AdminReviewPageInner` 14, `EventDetail` 13, `AdminCategoryKeywordsPage` 10, `AdminRulesPage` 10, `AdminPricePatternsPage` 8, `ConfirmDialog` 8).

The three structural problems that matter most:
1. `getEvents` resolves four interacting modes (`concertsOnly`, past, custom range, `fetchAll`) in scattered branches inside one 373-line function, and its only tests drive it through a 1,801-line PostgREST builder mock. A pure read plan plus three pure transforms would put every normalisation in one place (SWL-01, SWL-02).
2. Pure admin logic lives inside `"use client"` page files and route handlers: session grouping, audit summaries, the review queue read, the audit decision loop. None of it has a unit test, two review tests assert on page source text with regexes, and the admin API contracts are casts on both sides (SWL-04 to SWL-09).
3. Rules that every caller must remember are enforced only by comments: `count` is "not a display count" yet is still called `count` and six readers still read it, the day-range rule is written four times, the markdown route table three times, and `requireAdmin` throws a `Response` that every route casts (SWL-03, SWL-08, SWL-10, SWL-11).

### SWL-01 Split `getEvents` into a pure read plan, pure transforms and a thin I/O shell
- kind: long-function
- where: packages/supabase-client/src/events.ts:205-577 (`getEvents`), 225 and 199-203 (`mockDate`), 234-248 (range and past normalisation), 257-320 (`buildQ1`), 322-341 (past branch), 355-416 (`occurrenceQuery`, `fetchOccurrences`), 426-471 (`fetchNonRecurring`), 490-512 (occurrence flatten), 518-526 (merge), 549-550 (ended policy), 60-106 and 174-185 (`getDateRange`, `getCustomRange`)
- now: 373 lines, 68 branches, five closures over 14 destructured filter fields. Each contradiction between modes is resolved at a different site. `isPast` excludes concerts and ranges at 248. `fetchAll` is ignored for `past` only because the past branch returns at 323 before the walk is reached. `fetchOccurrences` zeroes Query 2 for concerts at 389. `keepEnded` re-checks `concertsOnly` at 549. To answer "does `{ date: "past", fetchAll: true }` walk the whole table" a reader traces four sites across 300 lines. The past branch (327-340) re-implements the non-`fetchAll` page read of `fetchNonRecurring` (433-443) line for line, and differs only in keeping ended rows instead of dropping them. The `source` filter is written once for Q1 (267-268) and once for Q2 (366-367), `.eq` for a string and `.in` for a list. The package reads `process.env.NODE_ENV` (225) to decide whether `mockDate` applies, so the clock is an input the function looks up rather than receives. The tests (`packages/supabase-client/tests/events.test.ts`, 1,801 lines) assert which `.eq`/`.or`/`.range` calls fired on a mock, so a test of "past keeps only ended rows" must also stub the whole builder chain.
- target shape:
  - `packages/supabase-client/src/plan.ts`, pure, takes no client:
    ```ts
    type QueryWindow =
      | { kind: "archive", before: string }                        // date "past", no lower bound
      | { kind: "day", start: string, end: string, now: string }   // today, tomorrow: window or ongoing at now
      | { kind: "span", start: string, end: string }               // weekend, week, next-week, from/to
    interface ReadPlan {
      window: QueryWindow,
      q1: { mode: "page", offset: number, limit: number } | { mode: "walk", offset: number },
      q2: { mode: "rows", days: { from: string, to: string } } | { mode: "countOnly", days: { from: string, to: string } } | { mode: "skip" },
      ended: "keep" | "drop" | "onlyEnded",
      category: string | null,
      source: readonly string[] | null,
      search: string | null,          // already sanitized
    }
    export function planEventRead(filters: EventFilters, now: Date): ReadPlan
    export function getDateRange(filter: DateFilter, now: Date): { start: string, end: string }
    export function getCustomRange(from: IsoDay | null, to: IsoDay | null, now: Date): { start: string, end: string }
    export function flattenOccurrence(row: OccurrenceJoinRow): Event
    export function mergeOccurrences(nonRecurring: Event[], occurrences: Event[]): Event[]
    export function applyEndedPolicy(events: Event[], policy: ReadPlan["ended"], nowMs: number): Event[]
    ```
  - `events.ts` keeps `applyWindow(q, window)` (the three `.or` clause shapes), `applyFilters(q, plan)` (source, category and search for Q1, the `event.`-prefixed and `referencedTable` variants for Q2. Q2's search is written with `referencedTable: "events"` while the embed alias is `event`. #81 checked live that this filter takes effect, so it is not a bug and is closed; the two spellings are unified here, and a mock test pins the request string after the change), `fetchNonRecurring(client, plan)`, `fetchOccurrences(client, plan)`, and `getEvents` at about 30 lines: resolve `now` from `mockDate` once, plan, run both fetches in parallel, flatten, merge, apply the ended policy, assemble `{ data, hasMore, nextOffset, dbMatchCount }`.
  - The past path becomes an ordinary plan (`q1: page`, `q2: skip`, `ended: "onlyEnded"`) and the duplicate early return is deleted.
- steps:
  1. Land SWL-02 so the plan has no concert mode.
  2. Move `getDateRange`, `getCustomRange` and `extractSGTTime` to `plan.ts` unchanged and export them. Tests stay green.
  3. Extract `flattenOccurrence`, `mergeOccurrences` and `applyEndedPolicy` and add table tests for each (timeless occurrence borrowing the parent time, SGT-midnight parent, null end, an id present in both queries, today vs search vs browse vs past).
  4. Introduce `planEventRead` and make the builders read from the plan. Delete the past branch.
  5. Add `planEventRead` table tests (one row per filter combination). Delete the mock tests that only assert a branch choice. Keep the mock tests that pin PostgREST strings (search sanitizing, `count: "exact"`, the overlap clause).
- pinned by: packages/supabase-client/tests/events.test.ts (every `getEvents` describe). Add first: plan-level tests that pin today's normalisations against the current function (past with `fetchAll` still pages, a range with `date: "past"` is not past, an active search keeps ended rows, a search that sanitizes to empty does not).
- observation: the `day` window treats `tomorrow` like `today` and includes rows ongoing at `now` (302-303), so an event that ends tonight is returned for tomorrow (inferred from reading, the clause dates from ed724a1e). Once the plan exists this is one visible line. Changing it is a behaviour decision outside this refactor.
- depends on: SWL-02, PWD-01 in #147 (exports `fetchAllPages`), SWL-10 (`IsoDay`). Step 2 moves `getDateRange` to `plan.ts` and exports it from `plan.ts` only, for the tests, not from the package barrel: the sitemap does not use it (PWD-08 is not done, see D10 in #69), so nothing outside the package calls it. #182, which waits for the owner's decision. `isEventOver` (packages/types/src/time.ts:66) and the today/tomorrow query's `end_time.gt.now` (events.ts:303) treat a date-only end, stored as 00:00 SGT on the last day, as an exact instant; the fix waits for your call on midnight-end semantics, changes both places, goes on branch `fix/182`, and merges into the integration branch before steps 3 (`applyEndedPolicy`) and 4 (the `day` window of `planEventRead`) of this finding. Until the decision, this finding does steps 1 and 2. If the owner keeps today's behavior and closes it, steps 3 and 4 do not wait for it. This finding does not change behavior.
- size: ~120 lines moved to `plan.ts`, ~40 removed / 3 source files plus tests
- risk: medium. Every public page reads through this, and the prerendered pages embed the result. Not a scraper rule, so the four-step audit does not apply. Output must stay identical, which the step-1 plan tests and `check-prerender.mjs` hold. `applyEndedPolicy` calls `isEventOver` unchanged, and this finding does not change that rule. Steps 3 and 4 wait for #182, see depends on.
- verdict: do. Highest reader load in the slice, on the layer every page trusts.

### SWL-02 Give concerts their own reader instead of a `concertsOnly` flag inside `getEvents`
- kind: flag-argument
- where: packages/types/src/event.ts:158-182 (`concertsOnly`, `orderBy`, `source`), packages/supabase-client/src/events.ts:248, 258-294, 389, 549, apps/web/lib/fetch-home-concerts.ts:27-35, apps/web/lib/fetch-exhibition-week.ts:24-28, apps/web/app/[locale]/concerts/page.tsx:79-86, apps/web/app/[locale]/home-client.tsx:416-433, apps/web/app/[locale]/concerts/concerts-client.tsx:104-106, apps/web/app/api/md/[[...path]]/route.ts:99-103
- now: `concertsOnly: true` turns `getEvents` into a different query. It ignores `date`, `from` and `to`, skips Query 2 and its count, and always drops ended rows. Four branches implement "ignore the rest of the filter" (248, 278-294, 389, 549), and each carries a comment explaining what breaks if it is forgotten. `orderBy` is set by concert callers and by no other caller (`rg -A8 'getEvents\('` over `apps/web`), so it is a concert parameter on the general filter type. `source` is no longer concert-only: `fetchExhibitionWeek` passes a list (`ALL_DAY_SOURCES`) to keep /exhibitions to the sources that can list an exhibition (the #79 fix), the type is widened to `string | readonly string[]`, and both Q1 and Q2 apply it. `EventFilters` accepts `{ concertsOnly: true, date: "past", fetchAll: true }`, which the function then has to normalise.
- target shape: `packages/supabase-client/src/concerts.ts` exports `getConcerts(client: SupabaseClient, q: ConcertQuery): Promise<EventPage>` with `interface ConcertQuery { category?: string, search?: string, source?: string, orderBy?: "start_time" | "on_sale_at", offset?: number, limit?: number, fetchAll?: boolean, mockDate?: string }`. It runs the one events query of #417 unchanged (`start_time > now`, or recurring with an embedded `event_occurrences` row that has not started; `category` contains `music`, optional extra category, search, source, order) and maps its rows with `atNextPerformance`, through the shared `fetchAllPages` and `sanitizeSearch`. `EventFilters` loses `concertsOnly` and `orderBy`, keeps `source` (`fetchExhibitionWeek` uses it), and `getEvents` loses its four concert branches.
- steps: 1 add `getConcerts` as a copy of the concert path and move the three concert describes (events.test.ts:1603-1801) to target it. The list case in the source-filter describe ("restricts to a list of sources") is not a concert case and stays with `getEvents`. 2 migrate the five callers in one commit. 3 delete the flag, the `orderBy` parameter and the four branches.
- pinned by: packages/supabase-client/tests/events.test.ts:1603-1801, apps/web/tests/concert-rail.test.tsx, apps/web/tests/lib/concert-seo-surfaces.test.ts, apps/web/e2e/test13-concerts.spec.ts
- depends on: #417 (fix first). Until #417 is fixed the concert path misses recurring concerts; carving `getConcerts` out in the old shape would set that defect in stone
- size: ~45 lines removed from `getEvents`, ~60 added in `concerts.ts` / 7 files
- risk: low. The same PostgREST requests go out as after #417.
- verdict: do. Subtract this before SWL-01.

### SWL-03 Rename `getEvents().count` so no surface can mistake it for a display number
- kind: implicit-contract
- where: packages/supabase-client/src/events.ts:552-568 and 576, apps/web/lib/fetch-home-concerts.ts:39, apps/web/app/[locale]/page.tsx:63-70, apps/web/app/[locale]/events/[date]/page.tsx:70-77, apps/web/app/[locale]/events/[date]/[category]/page.tsx:103-115, apps/web/app/[locale]/concerts/page.tsx:93, apps/web/app/[locale]/home-client.tsx:447
- now: a 17-line comment in `events.ts` and `docs/web-architecture.md` §2 say nothing user-facing may read `count`. The field is still called `count` and sits next to `data`, so the obvious reading is easy to take. For `/events/week` it is the pre-filter total the web app stopped showing on 2026-09-12 (1,035 against 279 rendered at the time). The markdown twin does not read it: `fetchEventsForDate` reads `hasMore`, and `renderEventsMarkdown` gets `truncated` and prints only the rows it holds (the #104 fix, PR #205). Six sites still read `count`: the home page and the two `/events` pages use it as the load-more seed, `fetchHomeConcerts` and the `/concerts` page return `main.count` as the rail's "See all N", and `home-client.tsx` stores the concert read's `count` in `concertCount`.
- target shape: `getEvents` returns `{ data, hasMore, nextOffset, dbMatchCount }`. The home and `/events` pages keep feeding `dbMatchCount` to the legacy load-more seed, and `fetchHomeConcerts`, `/concerts` and `home-client` keep reading it for the rail, all visibly choosing the DB total.
- steps: 1 return `dbMatchCount` alongside `count`. 2 migrate the six readers. 3 delete `count`.
- pinned by: apps/web/tests/home-page.test.tsx, apps/web/tests/api-md.test.ts (the md route does not read `count`), packages/supabase-client/tests/events.test.ts (the `count` assertions)
- depends on: SWL-02 (so `getConcerts` gets the same field name from the start)
- size: ~10 lines changed / 7 files
- risk: low. The rename changes no behavior.
- verdict: do

### SWL-04 Move the runs page's session model out of the component and split its four views
- kind: component-decomposition
- where: apps/web/app/admin/runs/page.tsx:21-104 (six interfaces), 106-153 (`groupSessions`), 155-198 (formatters and issue labels), 202-285 (`SessionRow`), 289-331 (`mergeRunsBySource`), 335-560 (`RunCard`), 564-907 (`pct`, `SessionDetail`), 602-631 (`displayAudit`), 731-897 (audit report table), 919-1210 (`RunsPageContent`)
- now: 1,210 lines and 19 functions in one `"use client"` file. The session model (`groupSessions`, `mergeRunsBySource`, four `reduce` totals, `duration`, `pct`) is pure, but it lives in the page, and no test imports it (`grep -rln groupSessions apps/web/tests` is empty). The green/yellow/red extraction bar is written three times (243-262, 412-425, 708-721). `SessionDetail` (339 lines, 38 branches, 75 JSX elements) builds `displayAudit` as either the live response or a hand-built stand-in (three `reduce`s total `ai_resolved`, `ai_failed` and `ai_unavailable` from the stored reports) with `undefined as SessionAuditResult["by_source"] | undefined` casts, so the 167-line report table must check which of the two shapes it holds on every section.
- target shape:
  - `apps/web/lib/admin/run-sessions.ts` (pure): `groupSessions(runs: ScraperRun[], gapMs = 30 * 60_000): Session[]`, `mergeRunsBySource(runs: ScraperRun[]): MergedRun[]`, `storedAuditSummary(session: Session): AuditSummary | null`, `toAuditSummary(res: SessionAuditResponse): AuditSummary`, `durationLabel(start: string, end: string | null): string | null`, `pct(n: number, total: number): string`. `AuditSummary = { total, byRules, midnight, needsReview, aiResolved, aiFailed, aiUnavailable, bySource: SourceAuditRow[] | null, rows: AuditRow[] | null, auditedAt: string | null }` is the one shape both sources produce.
  - `apps/web/app/admin/runs/extraction-bar.tsx`: `<ExtractionBar ok midnight needs total size="sm" | "md" />`.
  - `apps/web/app/admin/runs/audit-report.tsx`: `<AuditReport summary={summary} skipped={n} />` (the 731-897 table).
  - `session-row.tsx`, `run-card.tsx`, `session-detail.tsx` as siblings. `page.tsx` keeps `RunsPageContent` and the `Suspense` wrapper.
- steps: 1 move the pure helpers and types to `lib/admin/run-sessions.ts` and add unit tests (a gap of exactly 30 min, newest-first order, merged run takes the latest status and the newest report, `endTime` is the max `finished_at`). 2 extract `ExtractionBar` and replace the three copies. 3 introduce `AuditSummary` and delete the casts. 4 move the components into sibling files.
- pinned by: apps/web/tests/admin-runs-pagination.test.tsx, apps/web/tests/admin-runs-date-filter.test.tsx, apps/web/tests/admin-runs-load-error.test.tsx (list view and failed loads), apps/web/tests/admin-runs-session-audit.test.tsx (`SessionDetail` report rows, one live-audit case and one stored-audit case), apps/web/tests/admin-runs-ai-fix.test.tsx (`RunCard`'s AI-fix result line). All of them render the whole page; no test calls the pure helpers directly.
- depends on: PWD-02 (shared `ExtractionReport`, `ScraperRun`), SWL-07 (route response type). #287, fixed first. It makes the runs page show the number of failed writes, and changes `RunCard`'s AI-fix result line (runs/page.tsx:354-372) and the audit summary `SessionDetail` builds from the stored reports (604-623). Step 1 extracts `storedAuditSummary` from the latter, step 3 replaces it with `AuditSummary`, and step 4 moves both components. It lands first on its own `fix/287` branch. This finding does not change behavior. Steps 1, 3 and 4 wait for it; step 2 does not.
- size: ~450 lines moved, ~60 removed / 7 files
- risk: low. Client-only admin page, not prerendered.
- verdict: do

### SWL-05 One action-state type and one checked JSON call for admin buttons
- kind: implicit-contract
- where: apps/web/app/admin/runs/page.tsx:336-379 (AI fix), 570-600 (session audit), 925-928 and 1024-1044 (trigger), 970-1017 (`loadRuns`), apps/web/lib/admin-fetch.ts:11-21, apps/web/app/admin/review/page.tsx:198-219
- now: each button hand-rolls its own state machine. `RunCard` pairs `fixing: boolean` with `fixResult: string | null`. `SessionDetail` keeps `auditState`, `auditResult` and `auditError`, three states that must agree. The trigger keeps `triggerState` and `triggerError` and starts three `setTimeout`s that are never cleared. `adminFetch` returns a raw `Response`, so the runs page's four call sites each check `res.ok`, parse the body and build an `HTTP ${res.status}` message in their own way. `loadRuns` throws an `Error` on a non-OK response, its `catch` writes `loadError`, and a `shownQuery` ref decides whether the runs on screen are kept or cleared (the #103 fix, PR #196). The review page's save ignores the response entirely (#286).
- target shape: `apps/web/lib/admin/admin-fetch.ts` adds `adminJson<T>(path: string, init?: RequestInit): Promise<{ ok: true, data: T } | { ok: false, status: number, error: string | null, thrown?: unknown }>`, which reads `{ error }` from a non-OK body (null when there is none) and puts an exception thrown by fetch or `res.json()` in `thrown` (`status` is 0 on a network error). `apps/web/app/admin/use-action.ts` exports `type ActionState<T> = { status: "idle" } | { status: "running" } | { status: "done", value: T } | { status: "error", message: string }` and `useAction<T>(run: () => Promise<T>, opts?: { resetAfterMs?: number }): [ActionState<T>, () => void]`, which owns and clears its timer. `running` comes from `useTransition`, not from a second boolean (skill rule `rendering-usetransition-loading`), and the hook itself stores only the `done` and `error` values. The public `ActionState<T>` stays as written. The trigger, audit and AI-fix buttons each become one `useAction` call. `loadRuns` moves to `adminJson` and keeps today's error banner and `shownQuery` keep-or-clear rule on `ok: false`. Each of the four call sites keeps building today's text from `error`, `HTTP ${status}` and `thrown` by its own current rule (`Request failed`, `Network error`, `HTTP N: …` and so on), so the buttons and the banner show the same words.
- steps: 1 add `adminJson` with tests (401 body, 500 body, network error, non-JSON error page). 2 move `loadRuns` and the other three runs-page call sites to it, keeping admin-runs-load-error.test.tsx green. 3 add `useAction` with fake-timer tests and migrate the three buttons and the review save.
- pinned by: apps/web/tests/admin-runs-pagination.test.tsx, apps/web/tests/admin-runs-date-filter.test.tsx, apps/web/tests/admin-runs-load-error.test.tsx, apps/web/tests/admin-runs-ai-fix.test.tsx, apps/web/tests/admin-runs-session-audit.test.tsx (all mock `adminFetch`)
- depends on: #286, fixed first. It makes the `confirm` route return an error when its write fails, and makes the review page's save read the response, show the error and keep the editor open on a failure (review/page.tsx:198-219). Step 3 moves that save onto `useAction`. It lands first on its own `fix/286` branch. This finding does not change behavior. Only step 3 waits. #287, fixed first. It makes the runs page show the number of failed writes (the AI-fix result at runs/page.tsx:354-372, the audit summary at 604-623), and the AI-fix and session-audit call sites that steps 2 and 3 move read exactly those two responses. It lands first on its own `fix/287` branch. This finding does not change behavior. Steps 2 and 3 wait for it.
- size: ~50 lines removed / 5 files
- risk: low. This finding does not change behavior. Making the four call sites word their errors one way would change existing output and is not done (D10 in #69).
- verdict: do

### SWL-06 Review page: move the queue read out of the component, and split the editor into a loader and a form
- kind: component-decomposition
- where: apps/web/app/admin/review/page.tsx:121-393 (`EventDetail`), 135-164 (seeding effect), 166-179 (`handleTestRule`), 181-220 (`handleSave`), 395-396 and 564 (filter list written twice), 398-665 (`AdminReviewPageInner`), 404-407 and 426-435 (filter mirrored from the URL into state), 437-529 (`load`), 494-517 (occurrence loop)
- now: `EventDetail` (273 lines, 13 hooks) holds eleven `useState`s (one of them `loadError`, for a failed read) plus the event, which is typed `Record<string, unknown>`, so every read is `String(event.x)`. The effect at 135-164 writes `loadError` when the read fails (text from `readErrorMessage` in lib/read-error.ts, #256), and otherwise reads `deepseek_response` through four `as Record<...>` casts and calls eight setters to seed the form, although `DeepSeekResponse` is already declared in packages/types/src/event.ts:294-323. `load` (93 lines) runs the events query, and on a failed read clears the list, writes `loadError` and returns. It then sets three states, pages occurrences with the short-page exit and `offset += CHUNK` stride that PWD-01 flags, and on a failed chunk clears the summaries, writes `occurrencesError` and returns (#256), then groups and summarises. From those two errors the page shows `Couldn't load events` and `Couldn't load occurrence dates` and hides "N total" and the empty-list line. apps/web/tests/admin-review-occurrences.test.tsx and apps/web/tests/admin-review-status-filter.test.tsx render the page over the shared in-memory PostgREST fake (apps/web/tests/helpers/supabase-fake.ts) and assert the cards and date cells it shows, so an extraction that keeps the output keeps them green. apps/web/tests/admin-review-load-error.test.tsx, added by #256, does render the whole page against a mock client and pins how the three reads fail. `handleTestRule` hands the rule body to `runRuleInSandbox` (lib/rule-sandbox.ts), which runs `isRuleBodySafe` first and then executes the body in an opaque-origin Worker (the #74 fix, PR #191).
- target shape:
  - `apps/web/lib/admin/review-queue.ts`: `loadReviewQueue(client: SupabaseClient, q: { filter: ReviewFilter, page: number, pageSize: number }): Promise<{ ok: false, error: string } | { ok: true, rows: ReviewEvent[], total: number, occurrences: { ok: true, byEvent: Record<string, OccurrenceSummary> } | { ok: false, error: string } }>`, with the occurrence paging moved in as it is (stop on a short page, stride by `CHUNK`, order by date, no partial summaries when a chunk fails) and error text from `readErrorMessage`, so the page keeps showing its two alerts, plus pure `groupOccurrencesByEvent(rows)`. `REVIEW_FILTERS` and `parseReviewFilter(raw: string | null): ReviewFilter` live here, and the button row maps over `REVIEW_FILTERS`.
  - `parseReviewDraft(row: ReviewEventRow): ReviewDraft` with `ReviewDraft = { start: { date: string, time: string }, end: { date: string, time: string }, rule: { name: string, regex: string, body: string } | null, saveRule: boolean }`, reading the jsonb through `parseDeepSeekResponse(raw: unknown): DeepSeekResponse | null`.
  - `buildConfirmRequest(event: ReviewEventRow, draft: ReviewDraft, withRule: boolean): ConfirmRequest` (pure, uses `formatSgtIso`, which DATE-05 moves into `packages/types/src/time.ts`).
  - `EventDetail({ eventId, onDone })` becomes the loader: fetch (a failed read still shows `Couldn't load this event`), parse, then `<ReviewEditor key={event.id} event={event} initialDraft={draft} onDone={onDone} />`. The editor's single `useState(initialDraft)` replaces the effect and its eight setters.
  - The filter is still copied from the URL into state (404-407, 426-435), with `parseReviewFilter` parsing its first value. Deriving it from the URL would make back, forward and a same-route `?filter=` change update the filter, which would change existing output and is not done (D10 in #69). Making the occurrence read stop on the count would change how it exits and is not done either (D10 in #69, see PWD-01 in #147).
- steps: 1 add `loadReviewQueue` with a mock-client unit test that pins `status = active`, the review filter, `.in("event_id")` and today's exit rule for occurrence paging (stop on a short page) and return values on a failed read. 2 point the page at it and replace the two source-regex test files with assertions on `loadReviewQueue`. 3 add `parseReviewDraft` and `buildConfirmRequest` with unit tests and split `ReviewEditor`.
- pinned by: apps/web/tests/admin-review-pagination.test.tsx, admin-review-status-filter.test.tsx, admin-review-occurrences.test.tsx, occurrence-summary.test.ts, admin-review-test-rule.test.tsx (Test Rule refuses an unsafe body and still runs a safe one), admin-review-load-error.test.tsx (a failed events, occurrence or single-event read, #256). Nothing covers Save or the editor seeding its form from `deepseek_response`.
- depends on: DATE-05 (`formatSgtIso`), SWL-09 (`ConfirmRequest`). The `[id]` copy (WEB-01) is frozen until P8 and is not edited. If it imports a function that moves, only its import path changes. Saving with only an end date writes the last day at 00:00 SGT (review/page.tsx:191-196), and `buildConfirmRequest` keeps that shape. Test Rule still calls `normalizeExtractLogic` before `runRuleInSandbox` (PWD-09 is not done). The #182 fix changes only the read side (`isEventOver` and the today query) and leaves this alone. This finding does not change behavior. #286, fixed first. It makes the `confirm` route return an error when its write fails, and makes the review page's save read the response, show the error and keep the editor open on a failure (review/page.tsx:198-219). Step 3 splits `handleSave` into `ReviewEditor`. It lands first on its own `fix/286` branch. This finding does not change behavior. Only step 3 waits.
- size: ~175 lines moved, ~35 removed / 5 files
- risk: medium. No behaviour change, admin only. Nothing covers Save or the editor's form seeding today (see pinned by).
- verdict: do

### SWL-07 Separate `session-audit`'s decisions from its I/O, and share `decideFix` with `ai-fix`
- kind: mixed-responsibility
- where: apps/web/app/admin/api/session-audit/route.ts:40-259 (`POST`), 78-93 (work queue), 121-191 (per-event loop), 193-214 (report patch), 216-258 (aggregation), apps/web/app/admin/api/ai-fix/route.ts:21-129, apps/web/lib/admin-deepseek.ts:24-86 (`DateAnswer`, `UnavailableReason`, `askDateAnswer`), apps/web/app/admin/runs/page.tsx:343-379
- now: one 220-line `POST` (35 branches, depth 3) parses, reads, plans, calls DeepSeek, decides, writes events, patches reports, aggregates and responds, mutating `runResults`, `auditRows`, `totalAiResolved`, `totalAiFailed` and `totalAiUnavailable` across the loop. `run.extraction_report as RunReport` appears seven times. On a failed `scraper_runs` read both routes answer 500 with text from `readErrorMessage`, and 404 only when no run matches (#256). Both routes share `askDateAnswer` (added by the #102 and #124 fixes), which returns a `DateAnswer` or an `{ unavailable: "http_N" | "network" | "truncated" | "parse" }` with its reason. Without `DEEPSEEK_API_KEY` both routes return 503 before the loop. The loop counts unavailable rows apart and writes no event for them, and a run whose rows all got no answer keeps its report unpatched. `still_failed` is always equal to `ai_failed`. `ai-fix` is the same loop for one run: the threshold check, the time building and the event write after an answer are repeated line for line (ai-fix/route.ts:93-120 against session-audit/route.ts:142-190), but it never patches `extraction_report`, so a fix from the RunCard button does not reach the session totals the page shows. Neither route looks at `review_status` before it writes, so an answer from DeepSeek rewrites an event an operator has confirmed.
- target shape: `apps/web/lib/admin/session-audit.ts`, pure:
  - `collectWork(runs: AuditRun[], cap: number): { items: WorkItem[], skipped: number }`
  - `decideFix(answer: DateAnswer | { unavailable: UnavailableReason }, threshold: number): { outcome: "resolved", patch: EventPatch } | { outcome: "failed", patch: { review_status: "needs_review" } } | { outcome: "unavailable", reason: UnavailableReason }`, taking `askDateAnswer`'s return value as is. An unavailable answer writes nothing.
  - `summarise(runs: AuditRun[], outcomes: Outcome[], skipped: number, auditedAt: string): SessionAuditResponse`
  - The route becomes requireAdmin, the key check (503), read the body (typed with SWL-09's `SessionAuditRequest`), read runs (500 on a failed read, 404 for no run), `collectWork`, a loop of `askDateAnswer`, `decideFix` and write, then patch reports, then `summarise`.
  - `ai-fix` stays, and `RunCard` keeps calling it (D5 in #69). The `ai-fix` per-event loop moves onto `decideFix` too, and its response keeps its shape. Pointing `RunCard` at `session-audit` would make a fix from RunCard patch `extraction_report` and show in the session summary, and the button would show session-audit's response, which would change existing output and is not done (D10 in #69).
- steps: 1 add unit tests for `collectWork`, `decideFix` and `summarise` written against today's route output. 2 extract them and switch both routes, keeping the existing route tests green.
- pinned by: apps/web/tests/admin-session-audit-unavailable.test.ts, admin-ai-fix-unavailable.test.ts, admin-deepseek-ceiling.test.ts (all stub `fetch` and mock the admin client), admin-run-read-error.test.ts (both routes answer 500 on a failed read and 404 for no run), admin-runs-session-audit.test.tsx, admin-runs-ai-fix.test.tsx. The pure functions have no unit tests yet.
- depends on: WEB-04 (the answer-to-time part, which uses `formatSgtIso` from DATE-05; the admin date client is `askDateAnswer`), PWD-02 (`ExtractionReport`), SWL-08. #124, which waits for the owner's decision. Whether an answer may overwrite an event the operator already `confirmed` waits for your call; the fix goes on branch `fix/124` and merges into the integration branch before this finding. Until the decision, this finding does step 1 only. If the step-1 tests land first, the #124 fix PR updates them. The `decideFix` of step 2 is written after #124 closes, following the code as fixed. If the owner keeps today's behavior and closes it, step 2 does not wait for it. An answer with only `end_date` is written as the last day at 00:00 SGT, and `decideFix` keeps that shape; the #182 fix changes only the read side and leaves this alone. This finding does not change behavior. #287, fixed first. It makes both routes check the `error` of each `events` update and stop counting a failed row as resolved (ai-fix/route.ts:94, 109-120, session-audit/route.ts:153-163, 176, 203-214), the writes and counts step 2 moves into `decideFix` and `summarise`. It lands first on its own `fix/287` branch. This finding does not change behavior. #285, fixed first. It adds a format check to the fields of a DeepSeek date answer, and its fix also handles the same join in both routes (ai-fix/route.ts:99-107, session-audit/route.ts:143-151), which moves into `decideFix`. It lands first on its own `fix/285` branch. This finding does not change behavior. Only step 2 waits for these two.
- size: ~120 lines moved, ~20 removed / 3 files
- risk: medium. No behavior change. Each admin click is a live DeepSeek call, so verification is mocked only, as the three existing route tests already are.
- verdict: do

### SWL-08 `requireAdmin` returns a result instead of throwing a `Response`
- kind: weak-type
- where: apps/web/lib/require-admin.ts:44-85, apps/web/app/admin/api/runs/route.ts:29-33, session-audit/route.ts:41-45, rule-mutation/route.ts:28-32, trigger/route.ts:25-29, ai-fix/route.ts:22-26, confirm/route.ts:9-13
- now: the guard throws a `Response` to mean "unauthorized", and each of the six routes writes `catch (r) { return r as Response }`. `requireAdmin` also calls `requireEnv` (52-55), which throws an `Error` when `NEXT_PUBLIC_SUPABASE_URL` or the anon key is missing. That `Error` lands in the same `catch` and is returned as if it were a `Response`, so a misconfigured deploy fails with Next's opaque "no response" 500 instead of the message `requireEnv` exists to give (lib/require-env.ts:1-16). The cast hides the second state.
- target shape: `requireAdmin(request: Request): Promise<{ ok: true, email: string } | { ok: false, response: Response }>`. Routes write `const auth = await requireAdmin(request)` and `if (!auth.ok) return auth.response`. When an env var is missing, each route answers exactly as it does today: changing that would change existing output and is not done (D10 in #69). The check stays inline in each route, with the same line count and no cast.
- steps: 1 change the return type, the six callers and the route tests that mock it in one commit. 2 update apps/web/tests/require-admin.test.ts from `rejects.toBeInstanceOf(Response)` to `ok: false` with status 401, and first add a characterization test that pins what a route answers today when an env var is missing.
- pinned by: apps/web/tests/require-admin.test.ts, api-runs-paging.test.ts, api-confirm.test.ts, api-rule-mutation.test.ts, api-admin-trigger.test.ts, admin-ai-fix-unavailable.test.ts, admin-session-audit-unavailable.test.ts, admin-deepseek-ceiling.test.ts, admin-run-read-error.test.ts (added by #256). All but require-admin.test.ts mock `requireAdmin` to return `{ email }` or throw a `Response`, so step 1 moves those mocks to the new return shape.
- depends on: none. PWD-12 (reuse `getServerSupabase`) fits the same commit.
- size: ~4 lines changed per route / 16 files (the guard, six routes, nine tests)
- risk: low
- verdict: do

### SWL-09 Declare each request and response contract once, shared by the route and its caller
- kind: missing-boundary-parse
- where: apps/web/app/admin/api/confirm/route.ts:15-16, apps/web/app/admin/api/session-audit/route.ts:53-54, apps/web/app/admin/api/ai-fix/route.ts:35-36, apps/web/app/api/report-event/route.ts:17-37 and 70-75, apps/web/app/api/contact/route.ts:42, apps/web/components/report-modal.tsx:10-20, apps/web/app/[locale]/contact/issue-categories.ts, apps/web/app/admin/runs/page.tsx:352-359, 588 and 993-997
- now: routes cast bodies and then trust them. `confirm` destructures `await request.json()` (`any`) and writes `startTime`, `endTime` and `rule.*` into `events` and `date_format_rules`. `report-event` assigns the body to `ReportPayload` and calls `body.issues.map`, so `issues: "x"` is a 500, and unknown issue ids are printed as their own labels. The report issue ids are declared twice: `ISSUE_TYPES` in the modal and `ISSUE_LABELS` in the route. The contact form already solved the same problem with `issue-categories.ts`, which form and route share. On the client, admin pages cast responses to shapes that differ from what the route sends: the runs page reads `{ runs, totalDays?, scanTruncated? }` while the route also returns `page`, `pageSize`, `pageCount`, `from` and `to`. `RunCard` hand-writes the ai-fix response as `{ processed, resolved, unavailable?, results?, message?, error? }`, and an audit row's `unavailable_reason` is `string` on the page but `UnavailableReason` in the route (lib/admin-deepseek.ts:33).
- target shape: one module per contract, importable by both sides because it is not `"use client"`:
  - `apps/web/lib/admin/contracts.ts`: `ConfirmRequest`, `SessionAuditRequest`, `SessionAuditResponse`, `RunsResponse`, `RuleMutationRequest`, `AiFixResponse`, with `UnavailableReason` as the audit row's reason type. Routes still cast the body, now to these shared types. Rule bodies stay gated by `isRuleBodySafe` and `isRegexPatternSafe`. The session-audit and ai-fix response types live here; WEB-14 defers to this finding for them.
  - `apps/web/lib/forms/report-issues.ts`: `REPORT_ISSUES = [{ id: "wrong_date", label: "Wrong date", labelKey: "wrongDate", icon: "📅" }, ...] as const`, `type ReportIssueId`, and `parseReportPayload(raw: unknown): { ok: true, payload: ReportPayload } | { ok: false, error: string }`, which takes over the route's current checks unchanged (required fields, the length caps now at report-event/route.ts:84-92) with today's 400 messages, and still prints an unknown id as its own label. The modal and the route import it.
- steps: 1 add `report-issues.ts` with tests and migrate the modal and the route. 2 add `contracts.ts` types and use them on both sides (no behaviour change).
- pinned by: apps/web/tests/api-report-event.test.ts, api-confirm.test.ts, api-contact.test.ts, api-rule-mutation.test.ts, report-modal-trap.test.tsx
- depends on: PWD-02 (shared `ExtractionReport`, which WEB-14 defers to). #287, fixed first. It makes ai-fix and session-audit record a failed write as failed instead of resolved, and makes the runs page show the number of failed writes (runs/page.tsx:354-372, 604-623), the response shapes step 2 declares as `AiFixResponse` and `SessionAuditResponse`. It lands first on its own `fix/287` branch. This finding does not change behavior. Only step 2 waits.
- size: ~40 lines removed, ~50 added / 9 files
- risk: low. No behaviour change. Answering a malformed admin body with 400 (it is 500 today), and having report-event reject an unknown issue id or an `issues` that is not an array, would change existing output and is not done (D10 in #69). `report-modal.tsx` belongs to the components slice, so the one import change needs coordinating.
- verdict: do for `report-issues.ts` and the shared admin types. maybe for a parse function on `rule-mutation`, which already validates by hand.

### SWL-10 One SGT day-range parser instead of four
- kind: weak-type
- where: packages/types/src/time.ts:19-23, packages/supabase-client/src/events.ts:234-237, apps/web/app/admin/api/runs/route.ts:150-155, apps/web/app/api/md/[[...path]]/route.ts:119-125, apps/web/components/date-range-picker.tsx:26-31, apps/web/app/admin/date-range-filter.tsx:18-21
- now: the rule "each bound must be a real day, and an inverted pair is dropped whole" is written four times, and an admin filter writes the inverted check a fifth. The runs route's docblock says it "Mirrors `parseRangeParams`" because that function lives in a 781-line `"use client"` component that a route cannot import. The md route validates `searchParams.get("from")` and then reads it again with `!` (119-120). `from` and `to` are `string` everywhere, so nothing stops an unvalidated value from reaching a query.
- target shape: in `packages/types/src/time.ts`: `type IsoDay = string & { readonly __brand: "IsoDay" }`, `isValidIsoDay(s: string | null | undefined): s is IsoDay`, `interface DayRange { from: IsoDay | null, to: IsoDay | null }` and `parseDayRange(from: unknown, to: unknown): DayRange`. `EventFilters.from` and `.to` become `IsoDay | undefined`. All five sites call it, and `parseRangeParams` becomes a one-line wrapper, which SWC-07 later moves to `apps/web/lib/date-range.ts`.
- steps: 1 add `parseDayRange` with the cases now spread across the picker and runs-route tests. 2 migrate the md route, the runs route and `getEvents`. 3 migrate the picker and the admin filter. 4 brand `EventFilters`.
- pinned by: apps/web/tests/api-runs-paging.test.ts, apps/web/tests/components/date-range-picker.test.tsx, apps/web/tests/api-md.test.ts, packages/supabase-client/tests/events.test.ts:939-1120
- depends on: none
- size: ~25 lines removed / 6 files
- risk: low. Pure function, same rule. The picker is in the components slice.
- verdict: do

### SWL-11 One parsed markdown route table for the middleware and the md route
- kind: implicit-contract
- where: apps/web/lib/markdown/paths.ts:1-36, apps/web/middleware.ts:72, apps/web/app/api/md/[[...path]]/route.ts:24-29, 43-59, 184-235
- now: three lists must agree. `isMarkdownSupportedPath` decides what the middleware rewrites, the route's `switch` decides what renders, and `notFoundMarkdown` hard-codes the same paths a third time in prose. A path added to `paths.ts` but not to the `switch` is rewritten and then answered with a markdown 404. The route re-declares `isDate` and `isCategory`, which `paths.ts` already implements with sets.
- target shape: `lib/markdown/paths.ts` exports `type MarkdownRoute = { kind: "home" } | { kind: "static", page: "about" | "faq" | "contact" | "privacy" } | { kind: "exhibitions" } | { kind: "concerts" } | { kind: "events", date: DateParam, category: CategoryParam | null }`, `parseMarkdownPath(pathname: string): MarkdownRoute | null` and `MARKDOWN_INDEX` (the path list the 404 body prints). The middleware tests `parseMarkdownPath(p) !== null`. The route parses `"/" + segments.join("/")` and switches exhaustively on `kind`, so tsc flags a missing case. No renderer enters the middleware bundle.
- steps: 1 add `parseMarkdownPath` with the cases in apps/web/tests/lib/markdown/middleware-paths.test.ts. 2 reimplement `isMarkdownSupportedPath` on it. 3 switch the route to it, derive the 404 list, and delete `isDate`/`isCategory`.
- pinned by: apps/web/tests/lib/markdown/middleware-paths.test.ts, apps/web/tests/api-md.test.ts, apps/web/e2e/test11-markdown-negotiation.spec.ts
- depends on: WEB-10 (moves the date and category guards into `ssg-constants.ts`, which `paths.ts` can use)
- size: ~30 lines removed / 3 files
- risk: low
- verdict: do

### SWL-12 Markdown branches on `occurrence_date`, which no producer sets
- kind: weak-type
- where: apps/web/lib/markdown/events.ts:17, 33-36, 79, apps/web/lib/markdown/format.ts:96-106, 140-143, apps/web/tests/lib/markdown/format.test.ts:159
- now: the renderers type their input as `Event & { occurrence_date?: string }` and branch on that field. `getEvents` sets `_occurrence_date` (packages/supabase-client/src/events.ts:505). `rg '[^_]occurrence_date'` finds no producer, only the renderers and one test that builds the field by hand. The ad-hoc intersection is why tsc never flagged the name. The "date only" line the branch promises for recurring rows never appears in production. Those rows render from the flattened `start_time`, which already carries the occurrence date and its time.
- target shape: delete both `occurrence_date` branches and the intersection type, so the renderers take `Event` (the `{ allDay }` option of `formatWhenLine` and `formatEventCard`, added by #79, stays). If a date-only line for recurring rows is wanted later, read `_occurrence_date` with a test built from a real `flattenOccurrence` row (SWL-01).
- steps: 1 add a test that renders a flattened recurring row and pins today's output. 2 delete the branches and the hand-built test case.
- pinned by: apps/web/tests/lib/markdown/format.test.ts, apps/web/tests/lib/markdown/events.test.ts
- depends on: none
- size: ~12 lines removed / 3 files
- risk: low. Production output stays the same (inferred from the absence of any producer).
- verdict: P8 decides. No producer sets the field, so both branches never run in production.

### SWL-13 Split `lib/event-utils.ts` by job, and give `formatTime` an event plus an options object
- kind: mixed-responsibility
- where: apps/web/lib/event-utils.ts:1-610, 5 (re-export), 54-67 (docblock above the wrong function), 274-358 (`formatTime`), 291-301, 367-558 (`buildEventSchema` and helpers), 564-571 (imports in the middle of the file), apps/web/components/event-card.tsx:405-416, apps/web/components/report-modal.tsx:204-211
- now: 610 lines, 14 exports, 10 importers, four unrelated jobs: display ranking (`compareForDisplay`, `hasUsableImage`), all-day classification (`isAllDayEvent`, `NO_TIME_SOURCES`, `ALL_DAY_SOURCES`, `countRenderedEvents`, `dedupExhibitionEvents`), the card time line (`formatTime`, `isNew`), and schema.org builders (`buildEventSchema`, `buildBreadcrumbSchema`, `escapeJsonLd`). The docblock for `dedupExhibitionEvents` sits above `countRenderedEvents`, and the breadcrumb builder's imports sit at line 564. `formatTime` takes 7 positional parameters, four of them fields of one event, and `report-modal.tsx` passes `undefined` for the fourth. It rebuilds a partial event for `isAllDayEvent` without `schedule_pattern` or `_parent_*`, so the gbtb daily long-runner branch (215-226) cannot fire from the card time line while it does fire in `TimeSections`. `dateFilter` is `string` where `DateFilter | "range"` exists. Line 301 is unreachable, because `isAllDayEvent` already returns true for an SGT-midnight sistic row (228-253). `now` defaults to `new Date()`, so a caller that forgets it reads the wall clock during render, which the render-clock rule forbids.
- target shape:
  - `apps/web/lib/events/classify.ts`: `isAllDayEvent`, `NO_TIME_SOURCES`, `ALL_DAY_SOURCES`, `getSingaporeHour`, `countRenderedEvents`, `dedupExhibitionEvents`.
  - `apps/web/lib/events/display.ts`: `compareForDisplay`, `hasUsableImage`, `isNew`, and `formatTime(event: Pick<Event, "start_time" | "end_time" | "source" | "is_recurring" | "schedule_pattern" | "_parent_start_time" | "_parent_end_time">, opts: { dateFilter?: DateFilter | "range", locale: "en" | "zh", now: Date }): string | null` with `now` required.
  - `apps/web/lib/seo/event-schema.ts`: `buildEventSchema`, `extractGeoCoordinates`, `buildPerformer`, `buildBreadcrumbSchema`, `escapeJsonLd`.
  - Delete the `isEventOver`/`isSGTMidnight` re-export. Importers take those from `@sg-today/types`.
- steps: 1 move the three groups unchanged and update the 10 importers with a codemod. 2 delete the re-export. Line 301 stays in place (dead code, frozen, P8 decides). 3 change `formatTime`'s signature and its two callers. This step is done in the EventCard work unit, and it does not depend on WEB-18 (WEB-18 is not done, see D10 in #69). B57 verified that rows reaching `EventCard` give the same result under both calls; pin the gbtb recurring rows with a test first anyway.
- pinned by: apps/web/tests/lib/event-utils.test.ts, lib/rendered-count.test.ts, lib/dedup-exhibition-events.test.ts, lib/event-sort.test.ts, components/json-ld.test.ts, components/event-card.test.ts, components/time-section.test.ts
- depends on: none
- size: ~610 lines moved, ~10 removed / 13 files
- risk: low for the move. Step 3 does not change output, for the reason given in step 3. `event-card.tsx` and `report-modal.tsx` are in the components slice.
- verdict: do

### SWL-14 Turn the ig-publisher alarm into a pure transition plus a publish step with injected deps
- kind: long-function
- where: workers/ig-publisher/src/index.ts:264-386 (`alarm`), 149-261 (Durable Object router), 152-179 (`/schedule`), 208-227 (two stacked docblocks), 228-258 (`/sweep-stuck`, `/run-due`), 268-287 (interrupted `publishing` posts), 317-320, workers/ig-publisher/src/schedule.ts:53-75 and 81-112, workers/ig-publisher/src/alert.ts:101-135 (`STUCK_GRACE_MS`, `publishingTooLong`, `stuckPosts`)
- now: `alarm()` (123 lines, 19 branches, depth 3) loads posts, first fails any post a dead run left in `publishing`, emails, then saves (268-287, the #106 fix, PR #209), then picks one, mutates it in place through five states, polls Graph with a real `setTimeout`, and exits through five paths that save, alert or rethrow in different orders. `due.state = "publishing"` and `publishingSince` are persisted at 317-320 before the Graph calls. stuck-publishing.test.ts drives the real `IgScheduler` against in-memory storage with a stubbed `fetch` and covers the interrupted `publishing` post, the sweep and `/run-due`; the Graph publish itself (container reuse, the EXPIRED drop, the poll budget, retries) is still untested. `/sweep-stuck` and `renderStuckAlert` share `stuckPosts` (pending more than 30 minutes past the slot, or publishing for more than 30 minutes). `/run-due` is the manual hatch and has its own filter (245-247): a pending post counts as soon as its slot passes, and a publishing one through the same `publishingTooLong`. `/schedule` runs `validatePost` (which returns strings), then casts `p as ScheduledPost` and `p.id!` and spreads the raw body into storage, so a caller-supplied `containerId`, `mediaId`, `publishingSince` or `error` survives. The `/run-due` docblock sits above `/sweep-stuck`.
- target shape:
  - `workers/ig-publisher/src/transition.ts` (pure): `type AlarmStep = { kind: "interrupted", posts: ScheduledPost[] } | { kind: "rearm", at: number | null } | { kind: "abandon", post: ScheduledPost } | { kind: "dryRun", post: ScheduledPost } | { kind: "publish", post: ScheduledPost }`, `planAlarm(posts: ScheduledPost[], now: number, publishEnabled: boolean): AlarmStep`, and `settle(post: ScheduledPost, result: PublishResult, maxAttempts: number): { post: ScheduledPost, retry: boolean, alert: boolean }`.
  - `workers/ig-publisher/src/publish.ts`: `publishReel(post: ScheduledPost, deps: { graph: GraphClient, sleep: (ms: number) => Promise<void>, token: string, igUserId: string }): Promise<PublishResult>` with `PublishResult = { ok: true, containerId: string, mediaId: string } | { ok: false, containerId: string | null, error: string, retriable: boolean }`.
  - `parsePost(raw: unknown, now: number): { ok: true, post: ScheduledPost } | { ok: false, errors: string[] }` in `schedule.ts` replaces `validatePost` plus the casts, with the same checks and the same 400 response, and still spreads the raw body into storage. Building the post from named fields only would drop a caller-supplied `containerId`, `mediaId`, `publishingSince` or `error` and change what is stored, so it is not done (D10 in #69).
  - "Stuck" stays decided by `stuckPosts` and `publishingTooLong` in alert.ts.
  - `planAlarm` treats interrupted `publishing` posts as one step (`{ kind: "interrupted", posts: ScheduledPost[] }`) and keeps today's email-then-save order. The `abandon` and `dryRun` steps keep the email and save order of the code as #278 leaves it.
  - `alarm()` becomes load, `planAlarm`, execute, `settle`, save.
- steps: 1 add `parsePost` with tests in the worker's own test folder (SWL-16). 2 extract `publishReel` with a fake graph and sleep, and test container reuse, the EXPIRED drop and the poll budget. 3 extract `planAlarm` and `settle` with table tests, keeping stuck-publishing.test.ts green.
- pinned by: apps/scraper/tests/ig-publisher/schedule.test.ts, alert.test.ts, graph.test.ts, token-store.test.ts, stuck-publishing.test.ts
- depends on: PWD-10 (one post type), SWL-16. #278 (fix first). The stale and dry-run branches (index.ts:296-315) save `failed` before they send the alert; the fix makes them email first and save after, like the interrupted branch, which changes exactly the two paths `planAlarm` splits out. It goes on branch `fix/278` and merges into the integration branch before this finding. This finding does not change behavior.
- size: ~80 lines moved, ~20 removed / 5 files
- risk: medium. This code publishes without a human. Instagram has been paused since 2026-11-28 and worker deploys are manual, so nothing ships until it resumes.
- verdict: maybe. Do it before `PUBLISH_ENABLED` is next set to 1, not before.

### SWL-15 The admin "Run Scraper" route is a second, weaker GitHub client for `scraper.yml`
- kind: misplaced-logic
- where: apps/web/app/admin/api/trigger/route.ts:12-54, workers/scraper-trigger/src/github.ts:8-94
- now: two code paths dispatch the same workflow. The worker's `dispatchScrape` sends a `User-Agent` (its comment says GitHub rejects requests without one), sets a 15 s timeout, sends `inputs: { step: "all" }`, reads the repo from config and throws a readable error. The web route also sends a `User-Agent`, from its own copy of the headers (`sgtoday-admin-trigger`, the #107 fix, PR #195), but sets no timeout, sends no `inputs`, hard-codes the repo in a constant, logs whether the token exists, fires an unchecked `PUT /enable` first, and returns GitHub's raw body as the error. The route cannot import the worker's module, because workers are deploy units, not libraries.
- target shape: none. Pointing the route at the worker's client (or at the same client moved into `packages/integrations`) would make the admin button's request carry `inputs` and a 15 s timeout, drop the `PUT /enable`, and change the error text it shows, which would change existing output and is not done (D10 in #69). Without the route, moving the worker's `github.ts` into a package gives that package a single user.
- steps: none
- pinned by: apps/scraper/tests/scraper-trigger/github.test.ts, tick.test.ts, apps/web/tests/api-admin-trigger.test.ts (mocked `fetch`, pins only that every GitHub request carries a `User-Agent`)
- depends on: none
- size: none
- risk: none
- verdict: no. Moving the route onto the shared client would change the admin button's request and error text (D10 in #69), and what is left, a package for one 40-line client, does not earn its place.

### SWL-16 Two workers keep their unit tests inside the scraper app
- kind: module-layout
- where: apps/scraper/tests/ig-publisher/*.test.ts (9 files), apps/scraper/tests/scraper-trigger/*.test.ts (5 files), workers/ig-publisher/package.json, workers/scraper-trigger/package.json, workers/image-proxy/vitest.config.ts and workers/image-proxy/tests/ (the precedent)
- now: `ig-publisher` and `scraper-trigger` have no `test` script and no vitest config, so their tests live in `apps/scraper/tests/` and import `../../../../workers/<name>/src/*.js`. A worker change shows up as a scraper test change, and `pnpm --filter @sg-today/scraper-trigger test` runs nothing. `image-proxy` already has its own `tests/` and `vitest.config.ts`. stuck-publishing.test.ts, added by the #106 fix, sits here too. Two of the 14 files are genuine cross-app parity checks: `config-parity.test.ts` (cron against `SCHEDULE_GROUPS` and the guard script) and `repost-slots.test.ts` (worker slots against the scraper's `REPOSTS`).
- target shape: `workers/ig-publisher/tests/` (alert, caption-for-ig, graph, queue-view, schedule, slots, stuck-publishing, token-store) and `workers/scraper-trigger/tests/` (alert, github, plan, tick), each package with a `vitest.config.ts` and a `test` script copied from image-proxy. The two parity tests stay in `apps/scraper/tests/` because they pin scraper data.
- steps: 1 add the vitest config and `test` script to both workers. 2 `git mv` the 12 unit test files and fix their imports. 3 confirm turbo runs the new `test` tasks. The scraper's coverage `include` is `src/**/*.ts`, so its numbers do not move.
- pinned by: the moved tests, unchanged
- depends on: #278 and #279, fixed first. #278 changes the save-then-email order of the stale and dry-run branches (workers/ig-publisher/src/index.ts:296-315), and #279 makes `pnpm ig:queue` flag a post stuck in `publishing` (queue-view.ts). Both fixes add or change tests in `apps/scraper/tests/ig-publisher/` (the repro tests follow stuck-publishing.test.ts, and queue-view.test.ts lives there too), the folder step 2 moves with `git mv`. Each lands first on its own `fix/N` branch, so no test lands in the old place. This finding does not change behavior. Step 2 waits for them.
- size: 12 files moved / 16 files
- risk: low. CI test scope changes, so check the turbo pipeline in the same PR.
- verdict: do

### SWL-17 Group `apps/web/lib` by who may import it
- kind: module-layout
- where: apps/web/lib/*.ts and *.tsx (44 files at the top level), importers measured with `rg -l` over `app`, `components`, `lib`, `middleware.ts`, `next.config.ts`
- now: 51 files, 44 of them flat. The layout does not say which files are admin-only or which one builds the service-role client. Measured importers: `admin-fetch`, `require-admin`, `supabase-admin`, `extract-logic`, `occurrence-summary`, `admin-deepseek`, `rule-sandbox`, `read-error` (the failed-read text added by #256) and `scraper-schedule` are imported only from `app/admin/**`, and `sanitize-untrusted` only from `admin-deepseek`. `fetch-all-rows` is imported by the three admin rule pages and by `app/sitemap.ts` (the #105 paged read). `email-validation` and `rate-limit` only from `app/api/**`. `concert-badge`, `concert-filters`, `concert-rail-rank` and `fetch-home-concerts` form one feature, and `exhibition-time`, `exhibition-types`, `museum-hours` and `fetch-exhibition-week` another. `attribution`, `consent-state`, `saved-events` and `url-state` hold browser state (`url-state` also holds the hydration-safe URL reads `useRenderSearchParams` and `useUrlState` added by #241). The same flatness is why the runs route found no non-client home for the day page sizes (WEB-24) and why pure admin logic was written inside page files (SWL-04, SWL-06, SWL-07). Pager arithmetic (`pageCount = max(1, ceil(total / size))`, `page = min(page, pageCount - 1)`) is computed by hand in the runs route and four admin pages.
- target shape: see Target layout. New folders `lib/admin/`, `lib/concerts/`, `lib/exhibitions/`, `lib/events/`, `lib/seo/`, `lib/forms/` and `lib/browser/`, with `lib/markdown/` unchanged. Infra and cross-layer helpers stay flat. `lib/admin/paging.ts` holds `DAY_PAGE_SIZE_OPTIONS`, `DEFAULT_DAY_PAGE_SIZE` and `clampPage(total: number, page: number, pageSize: number): { page: number, pageCount: number, start: number }`, which the runs route and the pages share.
- steps: 1 move `lib/admin/` with a codemod, `admin-deepseek`, `rule-sandbox`, `read-error` and `scraper-schedule` included (`scraper-schedule` is a re-export of the scraper schedule table, stays, and PWD-11 leaves it alone; `fetch-all-rows` stays where it is, because the sitemap uses it too, and PWD-01 in #147 deletes it later), that rewrites `@/lib/<name>` imports, tests included. `scraper-schedule.ts` goes one folder deeper, so its relative re-export path (`../../scraper/src/lib/run/scraper-schedule` at apps/web/lib/scraper-schedule.ts:15) gains a `../`; SRUN-10 in #144 rewrites the same path (to `apps/scraper/src/lib/run/`), and whichever of the two merges second writes it for where the other left the file. 2 move `concerts/` and `exhibitions/`. 3 move the rest only if steps 1 and 2 read better in review.
- pinned by: `tsc` and the whole web suite. `tests/lib/*` mirrors the moves.
- depends on: SWL-13 (creates `lib/events/` and `lib/seo/`). #285, #286 and #287, fixed first, and #124, which waits for the owner's decision. Their fixes change routes and pages under `app/admin/**` that import the files step 1 moves: #124 and #285 the ai-fix and session-audit routes, #286 the confirm route and the review page, #287 the ai-fix and session-audit routes and the runs page. Step 1's codemod rewrites the imports in those files. Each lands first on its own `fix/N` branch. This finding does not change behavior. Only step 1 waits; steps 2 and 3 do not. Until the #124 decision, this finding does steps 2 and 3. If the owner keeps today's behavior and closes #124, step 1 does not wait for it.
- size: ~25 files moved / ~70 import sites
- risk: low. Moves only. `next.config.ts` imports `root-env`, `image-variants` and `legacy-redirects` by relative path and names `./lib/image-loader.ts` as `loaderFile`, so those four stay put or get their path updated in the same commit.
- verdict: do for `lib/admin/`. maybe for the feature folders.

### SWL-18 Put the filter contract next to its reader in `packages/`
- kind: module-layout
- where: packages/types/src/event.ts:120-130 (`ScraperRun`), 132-185 (`DateFilter`, `EventFilters`), 332-365 (`CATEGORIES`, `TIME_SECTIONS`, `CATEGORY_GRADIENTS`), packages/supabase-client/src/index.ts:1, packages/supabase-client/package.json (`@sg-today/types` under `devDependencies`), workers/*/package.json (no workspace dependency)
- now: `packages/types/src/event.ts` mixes DB row shapes, the `getEvents` parameter type, UI tables (icons, gradients, time-section labels) and a `ScraperRun` nothing imports (PWD-02). `EventFilters` is read only by `getEvents` and one web file, so a query API change is a change to the "types" package. The supabase-client barrel exports only `getEvents`, so `fetchAllPages`, which PWD-01 in #147 shares, is reachable only by deep import. Workers can reach no shared code at all: nothing technical blocks them (packages ship dependency-free TypeScript and wrangler bundles it), they simply declare no `@sg-today/*` dependency, which is why `formatSgt` and the image widths were copied (PWD-04, PWD-14). The schedule they mirror lives in the scraper app, not a package (PWD-11).
- target shape: see Target layout. `EventFilters`, `DateFilter`, SWC-18's `DateView` and SWL-02's `ConcertQuery` move to `packages/supabase-client/src/filters.ts`. UI tables move to `packages/types/src/categories.ts` beside PWD-06's `CATEGORY_IDS`. `ScraperRun`, `ExtractionReport` and `FailedEvent` go to `packages/types/src/scraper-run.ts` (PWD-02). The barrel exports `getEvents`, `getConcerts`, `fetchAllPages`, `sanitizeSearch` and the filter types. `getDateRange` is exported from `plan.ts` only, for the tests; with PWD-08 not done nothing outside the package calls it, so it stays out of the barrel. Both small workers add `@sg-today/types` (PWD-04).
- steps: 1 split `event.ts` into `event.ts`, `categories.ts` and `scraper-run.ts` behind the same barrel, with no import changes. 2 move the filter types, re-export them from `@sg-today/types` for one commit, migrate the five importers, then drop the re-export.
- pinned by: `tsc`, packages/supabase-client/tests/events.test.ts
- depends on: SWL-01, SWL-02, PWD-02, PWD-06
- size: ~120 lines moved / 8 files
- risk: low
- verdict: maybe. Cheap once SWL-01 and SWL-02 move the code these types describe.

### SWL-19 Pull the sitemap's lastmod bucketing out of the read's `try` into a pure function
- kind: mixed-responsibility
- where: apps/web/app/sitemap.ts:59-65 (`categoryKey`), 73-146 (`getCellLastModified`), 95-117 (the two reads), 118-135 (bucketing loop)
- now: `getCellLastModified` (74 lines, 19 branches) reads only the active rows whose `start_time` falls in the 14 days from today 00:00 SGT, paged through `fetchAllRows` (lib/fetch-all-rows.ts) with `count: "exact"`, takes the global newest `updated_at` from a separate `.limit(1)` query, and falls back to request time for everything when either read fails (the #105 fix, PR #203). The bucketing loop sits in the same `try` as both reads and mixes `Date.parse` guards, date bucketing (PWD-08) and a per-cell max. `categoryKey` assigns a row to its first known category, while the `[category]` page lists every row whose array contains that category, so a `["music", "food"]` row never dates the food cell.
- target shape: pure `bucketLastModified(rows: CellRow[], now: Date): { byDate: Map<DateKey, Date>, byCell: Map<string, Date> }` in `apps/web/lib/seo/sitemap-cells.ts`, bucketing by today's rules: dates by `dateKeyForStart`, and a row under its first known category only. Counting a row once per category it carries would change `lastmod` values, which is existing output, and is not done (D10 in #69). The global newest still comes from its own query. `getCellLastModified` becomes the two reads plus one call.
- steps: 1 extract the bucketing unchanged, with tests.
- pinned by: apps/web/tests/sitemap.test.ts, apps/web/tests/sitemap-lastmod-paging.test.ts, apps/web/tests/lib/sitemap-cells.test.ts
- depends on: PWD-01 in #147 (when it deletes `fetchAllRows`, it moves this sitemap read to `fetchAllPages`). The date bucketing is extracted as it is today and is not swapped for `getDateRange` (PWD-08 is not done, see D10 in #69).
- size: ~30 lines moved / 2 files
- risk: low. No output change.
- verdict: maybe

## Target layout

The `apps/web/lib/` part is the moves the three findings above propose. The `packages/` and `workers/` parts are the target of other tickets and are listed only for the whole picture: the `packages/types` split belongs to PWD-02, the `packages/supabase-client` split to SWL-01 and SWL-02, and `packages/integrations` to PWD-05. Files not listed keep their path.

```
apps/web/lib/
  admin/                      imported only by app/admin/**
    admin-fetch.ts            adminFetch + adminJson (SWL-05)
    require-admin.ts          result-returning guard (SWL-08)
    supabase-admin.ts         service-role client
    extract-logic.ts          rule-body normaliser
    occurrence-summary.ts     occurrence span/series summary
    admin-deepseek.ts         the one admin date client, askDateAnswer, ADMIN_DATE_MAX_TOKENS (WEB-04, PWD-03)
    sanitize-untrusted.ts     prompt-safe scraped text, used by admin-deepseek
    rule-sandbox.ts           runRuleInSandbox: safety gate plus Worker sandbox (#74)
    read-error.ts             failed-read text readErrorMessage, SingleRowRead (#256)
    run-sessions.ts           session grouping, merged runs, AuditSummary (SWL-04)
    review-queue.ts           loadReviewQueue, filters, draft parse (SWL-06)
    session-audit.ts          collectWork, decideFix, summarise (SWL-07)
    contracts.ts              admin request/response types (SWL-09)
    paging.ts                 day page sizes, clampPage (SWL-17, WEB-24)
    scraper-schedule.ts       re-export of the scraper schedule table (PWD-11 leaves it alone)
  concerts/
    badge.ts                  concert badge priority
    filters.ts                chip keys, scope, counts
    rail-rank.ts              ranking, quota, dedup
    fetch-home-concerts.ts    rail reads
  exhibitions/
    time.ts                   lifecycle state
    classify.ts               type classifier and metadata
    museum-hours.ts           venue hours, open-now
    fetch-exhibition-week.ts  the week read shared by the HTML page and its markdown twin (#79)
  events/
    classify.ts               all-day split, rendered count, campaign dedup (SWL-13)
    display.ts                ranking, isNew, card time line (SWL-13)
    schedule-pattern.ts       cadence text
    calendar.ts               Google Calendar URL and ICS
    sources.ts                source labels and URLs
  seo/
    event-schema.ts           Event and Breadcrumb JSON-LD (SWL-13)
    page-metadata.ts          canonical, hreflang, openGraph
    related-links.ts          sibling cell links
    legacy-redirects.ts       308 table for next.config.ts
    sitemap-cells.ts          lastmod bucketing (SWL-19)
  forms/                      imported by app/api/** and their forms
    email-validation.ts       email shape check
    rate-limit.ts             in-memory window
    report-issues.ts          shared issue ids and payload parse (SWL-09)
  browser/                    client-only state
    attribution.ts            session UTM capture
    consent-state.ts          consent cookie and notice keys
    saved-events.ts           localStorage bookmarks
    url-state.ts              History API writer, hydration-safe URL reads useRenderSearchParams, useUrlState (#241)
  markdown/                   unchanged, paths.ts gains parseMarkdownPath (SWL-11)
  supabase.ts, supabase-server.ts, require-env.ts, root-env.ts, render-clock.tsx,
  format-date.ts, image-loader.ts, image-variants.ts, url-utils.ts, social-links.ts,
  ssg-constants.ts, escape-html.ts       stay flat (infra, or read by every layer)
  fetch-all-rows.ts                      stays flat (sitemap and admin both use it), deleted later by PWD-01

packages/types/src/
  event.ts                    row and insert shapes only
  categories.ts               CATEGORIES, CATEGORY_IDS, TIME_SECTIONS, CATEGORY_GRADIENTS
  scraper-run.ts              ScraperRun, ExtractionReport, FailedEvent (PWD-02)
  time.ts                     SGT helpers + IsoDay, DayRange, parseDayRange (SWL-10)
  llm-config.ts               LLM endpoint and model
  index.ts                    barrel
packages/supabase-client/src/
  filters.ts                  EventFilters, DateFilter, DateView, ConcertQuery
  plan.ts                     date windows, planEventRead, flatten, merge, ended policy (SWL-01)
  paging.ts                   fetchAllPages
  concerts.ts                 getConcerts (SWL-02)
  events.ts                   getEvents shell and query builders
  index.ts                    barrel with the wider exports
packages/integrations/src/    only if PWD-05 lands
  resend.ts                   sendResendEmail (PWD-05)
```

| Current file | New path |
| --- | --- |
| apps/web/lib/admin-deepseek.ts | apps/web/lib/admin/admin-deepseek.ts |
| apps/web/lib/admin-fetch.ts | apps/web/lib/admin/admin-fetch.ts |
| apps/web/lib/attribution.ts | apps/web/lib/browser/attribution.ts |
| apps/web/lib/calendar-utils.ts | apps/web/lib/events/calendar.ts |
| apps/web/lib/concert-badge.ts | apps/web/lib/concerts/badge.ts |
| apps/web/lib/concert-filters.ts | apps/web/lib/concerts/filters.ts |
| apps/web/lib/concert-rail-rank.ts | apps/web/lib/concerts/rail-rank.ts |
| apps/web/lib/consent-state.ts | apps/web/lib/browser/consent-state.ts |
| apps/web/lib/email-validation.ts | apps/web/lib/forms/email-validation.ts |
| apps/web/lib/escape-html.ts | stays |
| apps/web/lib/event-utils.ts | split into apps/web/lib/events/classify.ts, apps/web/lib/events/display.ts, apps/web/lib/seo/event-schema.ts |
| apps/web/lib/exhibition-time.ts | apps/web/lib/exhibitions/time.ts |
| apps/web/lib/exhibition-types.ts | apps/web/lib/exhibitions/classify.ts |
| apps/web/lib/extract-logic.ts | apps/web/lib/admin/extract-logic.ts |
| apps/web/lib/fetch-all-rows.ts | stays (app/sitemap.ts imports it too; deleted later by PWD-01) |
| apps/web/lib/fetch-exhibition-week.ts | apps/web/lib/exhibitions/fetch-exhibition-week.ts |
| apps/web/lib/fetch-home-concerts.ts | apps/web/lib/concerts/fetch-home-concerts.ts |
| apps/web/lib/format-date.ts | stays |
| apps/web/lib/image-loader.ts | stays (`loaderFile` path) |
| apps/web/lib/image-variants.ts | stays |
| apps/web/lib/legacy-redirects.ts | apps/web/lib/seo/legacy-redirects.ts |
| apps/web/lib/museum-hours.ts | apps/web/lib/exhibitions/museum-hours.ts |
| apps/web/lib/occurrence-summary.ts | apps/web/lib/admin/occurrence-summary.ts |
| apps/web/lib/page-metadata.ts | apps/web/lib/seo/page-metadata.ts |
| apps/web/lib/rate-limit.ts | apps/web/lib/forms/rate-limit.ts |
| apps/web/lib/render-clock.tsx | stays |
| apps/web/lib/require-admin.ts | apps/web/lib/admin/require-admin.ts |
| apps/web/lib/require-env.ts | stays |
| apps/web/lib/root-env.ts | stays |
| apps/web/lib/read-error.ts | apps/web/lib/admin/read-error.ts |
| apps/web/lib/rule-sandbox.ts | apps/web/lib/admin/rule-sandbox.ts |
| apps/web/lib/sanitize-untrusted.ts | apps/web/lib/admin/sanitize-untrusted.ts |
| apps/web/lib/saved-events.ts | apps/web/lib/browser/saved-events.ts |
| apps/web/lib/schedule-pattern.ts | apps/web/lib/events/schedule-pattern.ts |
| apps/web/lib/scraper-schedule.ts | apps/web/lib/admin/scraper-schedule.ts (re-export stays, PWD-11 leaves it alone) |
| apps/web/lib/social-links.ts | stays |
| apps/web/lib/source-utils.ts | apps/web/lib/events/sources.ts |
| apps/web/lib/ssg-constants.ts | stays |
| apps/web/lib/ssg-utils.ts | apps/web/lib/seo/related-links.ts |
| apps/web/lib/supabase-admin.ts | apps/web/lib/admin/supabase-admin.ts |
| apps/web/lib/supabase-server.ts | stays |
| apps/web/lib/supabase.ts | stays |
| apps/web/lib/url-state.ts | apps/web/lib/browser/url-state.ts |
| apps/web/lib/url-utils.ts | stays |
| apps/web/lib/markdown/*.ts (7 files) | stay |
| packages/types/src/event.ts | split into event.ts, categories.ts, scraper-run.ts, and packages/supabase-client/src/filters.ts |
| packages/types/src/time.ts | stays (grows) |
| packages/types/src/llm-config.ts | stays |
| packages/types/src/index.ts | stays |
| packages/supabase-client/src/events.ts | split into events.ts, plan.ts, paging.ts, concerts.ts |
| packages/supabase-client/src/index.ts | stays (wider exports) |
| packages/rule-safety/src/index.ts | stays |
| packages/analytics/src/*.ts (3 files) | stay |

## Leave as is

- `workers/scraper-trigger/src/tick.ts` `runTick` (75 lines) and `plan.ts` `planTick` (58): pure decision, injected I/O, tested. This is the shape SWL-14 copies.
- `workers/image-proxy/src/index.ts` `handleRequest` (100 lines, 17 branches): a linear guard sequence with injected deps and its own tests. Pulling out a request parser moves lines without removing a branch.
- `workers/ig-publisher/src/queue-view.ts` `renderQueue` (84 lines, 21 branches): linear text output, pinned by queue-view.test.ts.
- `apps/web/middleware.ts`: six numbered linear steps.
- `apps/web/app/admin/api/runs/route.ts` `GET` (109 lines): mostly comments, window logic pinned by api-runs-paging.test.ts, one caller.
- `apps/web/app/admin/api/rule-mutation/route.ts` `POST`: already validates by hand and checks every error.
- `apps/web/app/opengraph-image.tsx`, `[locale]/about/page.tsx`, `faq/page.tsx`, `privacy/page.tsx`, `contact/page.tsx`: long JSX with no branches.
- `apps/web/lib/exhibition-types.ts` `classify` (21 branches): the branches are a source-then-title table.
- `apps/web/lib/markdown/events.ts` `renderEventsMarkdown`, `markdown/exhibitions.ts`, `markdown/concerts.ts`: one job each, tested.
- `apps/web/app/admin/pager.tsx`, `date-range-filter.tsx`, `confirm-dialog.tsx` (8 hooks, covered by WEB-17), `layout.tsx`: single-job admin components.
- `router.replace` in the review and runs pages: the History API rule covers prerendered public pages. Admin is client-rendered.
- `packages/rule-safety` and `packages/analytics`: small single-job modules.

## Could not check

- `apps/web/app/admin/review/[id]/page.tsx`: frozen until P8, not read.
- Client components under `components/` and `app/[locale]/` beyond the call sites cited (other agent's slice).
- Production output for SWL-12, and the `tomorrow` semantics noted under SWL-01. Both are inferred from code, no page was fetched.
- `admin/category-keywords/page.tsx` and `admin/price-patterns/page.tsx` were outlined by grep, not read end to end. WEB-03 covers them.
- `workers/ig-publisher/src/graph.ts`, `token-store.ts`, `slots.ts` bodies, and `workers/image-proxy/src/resizers/*`.
- No test was run.
