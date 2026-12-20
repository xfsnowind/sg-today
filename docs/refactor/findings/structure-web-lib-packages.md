# Structure findings: web server side, admin, lib, shared packages, workers

Slice: `apps/web/app/admin/**`, `apps/web/app/api/**`, server pages and routes under `apps/web/app/**`, `apps/web/middleware.ts`, `apps/web/lib/**`, `apps/web/i18n/**`, `packages/*/src/**`, `workers/*/src/**`. The frozen `admin/review/[id]/page.tsx` (WEB-01, P8 decides) is excluded.

Metrics, from `files.tsv` and `functions.tsv` filtered to the slice's `git ls-files` list (non-test `.ts`/`.tsx`, `"use client"` files kept only under `app/admin/`): 133 files (132 have a TSV row, `middleware.ts` has none), 15,702 lines, 4 files over 500 lines (`admin/runs/page.tsx` 1,134, `admin/review/page.tsx` 612, `lib/event-utils.ts` 602, `packages/supabase-client/src/events.ts` 574). 391 functions, 29 over 80 lines, 11 over 25 branches, 1 with more than 5 parameters (`formatTime`, 7), 6 components with 8 or more hooks (`RunsPageContent` 15, `EventDetail` 12, `AdminReviewPageInner` 12, `AdminRulesPage` 9, `AdminCategoryKeywordsPage` 9, `ConfirmDialog` 8).

The three structural problems that matter most:
1. `getEvents` resolves four interacting modes (`concertsOnly`, past, custom range, `fetchAll`) in scattered branches inside one 370-line function, and its only tests drive it through a 1,789-line PostgREST builder mock. A pure read plan plus three pure transforms would put every normalisation in one place (SWL-01, SWL-02).
2. Pure admin logic lives inside `"use client"` page files and route handlers: session grouping, audit summaries, the review queue read, the audit decision loop. None of it has a unit test, two review tests assert on page source text with regexes, and the admin API contracts are casts on both sides (SWL-04 to SWL-09).
3. Rules that every caller must remember are enforced only by comments: `count` is "not a display count" yet is still printed, the day-range rule is written four times, the markdown route table three times, and `requireAdmin` throws a `Response` that every route casts (SWL-03, SWL-08, SWL-10, SWL-11).

### SWL-01 Split `getEvents` into a pure read plan, pure transforms and a thin I/O shell
- kind: long-function
- where: packages/supabase-client/src/events.ts:205-574 (`getEvents`), 225 and 199-203 (`mockDate`), 234-248 (range and past normalisation), 257-319 (`buildQ1`), 322-340 (past branch), 354-413 (`occurrenceQuery`, `fetchOccurrences`), 423-468 (`fetchNonRecurring`), 487-509 (occurrence flatten), 515-523 (merge), 546-547 (ended policy), 60-106 and 174-185 (`getDateRange`, `getCustomRange`)
- now: 370 lines, 65 branches, five closures over 14 destructured filter fields. Each contradiction between modes is resolved at a different site. `isPast` excludes concerts and ranges at 248. `fetchAll` is ignored for `past` only because the past branch returns at 322 before the walk is reached. `fetchOccurrences` zeroes Query 2 for concerts at 386. `keepEnded` re-checks `concertsOnly` at 546. To answer "does `{ date: "past", fetchAll: true }` walk the whole table" a reader traces four sites across 300 lines. The past branch (326-339) re-implements the non-`fetchAll` page read of `fetchNonRecurring` (430-440) line for line, and differs only in keeping ended rows instead of dropping them. The package reads `process.env.NODE_ENV` (225) to decide whether `mockDate` applies, so the clock is an input the function looks up rather than receives. The tests (`packages/supabase-client/tests/events.test.ts`, 1,789 lines) assert which `.eq`/`.or`/`.range` calls fired on a mock, so a test of "past keeps only ended rows" must also stub the whole builder chain.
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
      search: string | null,          // already sanitized
    }
    export function planEventRead(filters: EventFilters, now: Date): ReadPlan
    export function getDateRange(filter: DateFilter, now: Date): { start: string, end: string }
    export function getCustomRange(from: IsoDay | null, to: IsoDay | null, now: Date): { start: string, end: string }
    export function flattenOccurrence(row: OccurrenceJoinRow): Event
    export function mergeOccurrences(nonRecurring: Event[], occurrences: Event[]): Event[]
    export function applyEndedPolicy(events: Event[], policy: ReadPlan["ended"], nowMs: number): Event[]
    ```
  - `events.ts` keeps `applyWindow(q, window)` (the three `.or` clause shapes), `applyFilters(q, plan)` (category and search for Q1, the `referencedTable` variant for Q2. Whether the Q2 search filter takes effect waits on #81, so the refactor keeps the request string unchanged), `fetchNonRecurring(client, plan)`, `fetchOccurrences(client, plan)`, and `getEvents` at about 30 lines: resolve `now` from `mockDate` once, plan, run both fetches in parallel, flatten, merge, apply the ended policy, assemble `{ data, hasMore, nextOffset, dbMatchCount }`.
  - The past path becomes an ordinary plan (`q1: page`, `q2: skip`, `ended: "onlyEnded"`) and the duplicate early return is deleted.
- steps:
  1. Land SWL-02 so the plan has no concert mode.
  2. Move `getDateRange`, `getCustomRange` and `extractSGTTime` to `plan.ts` unchanged and export them. Tests stay green.
  3. Extract `flattenOccurrence`, `mergeOccurrences` and `applyEndedPolicy` and add table tests for each (timeless occurrence borrowing the parent time, SGT-midnight parent, null end, an id present in both queries, today vs search vs browse vs past).
  4. Introduce `planEventRead` and make the builders read from the plan. Delete the past branch.
  5. Add `planEventRead` table tests (one row per filter combination). Delete the mock tests that only assert a branch choice. Keep the mock tests that pin PostgREST strings (search sanitizing, `count: "exact"`, the overlap clause).
- pinned by: packages/supabase-client/tests/events.test.ts (every `getEvents` describe). Add first: plan-level tests that pin today's normalisations against the current function (past with `fetchAll` still pages, a range with `date: "past"` is not past, an active search keeps ended rows, a search that sanitizes to empty does not).
- observation: the `day` window treats `tomorrow` like `today` and includes rows ongoing at `now` (302), so an event that ends tonight is returned for tomorrow (inferred from reading, the clause dates from ed724a1e). Once the plan exists this is one visible line. Changing it is a behaviour decision outside this refactor.
- depends on: SWL-02, PWD-08 (exports `getDateRange`, same move), WEB-06 (exports `fetchAllPages`), SWL-10 (`IsoDay`)
- size: ~120 lines moved to `plan.ts`, ~40 removed / 3 source files plus tests
- risk: medium. Every public page reads through this, and the prerendered pages embed the result. Not a scraper rule, so the four-step audit does not apply. Output must stay identical, which the step-1 plan tests and `check-prerender.mjs` hold.
- verdict: do. Highest reader load in the slice, on the layer every page trusts.

### SWL-02 Give concerts their own reader instead of a `concertsOnly` flag inside `getEvents`
- kind: flag-argument
- where: packages/types/src/event.ts:158-179 (`concertsOnly`, `orderBy`, `source`), packages/supabase-client/src/events.ts:248, 258-293, 386, 546, apps/web/lib/fetch-home-concerts.ts:27-35, apps/web/app/[locale]/concerts/page.tsx:79-86, apps/web/app/[locale]/home-client.tsx:402-419, apps/web/app/[locale]/concerts/concerts-client.tsx:105-107, apps/web/app/api/md/[[...path]]/route.ts:97-101
- now: `concertsOnly: true` turns `getEvents` into a different query. It ignores `date`, `from` and `to`, skips Query 2 and its count, and always drops ended rows. Four branches implement "ignore the rest of the filter" (248, 277-293, 386, 546), and each carries a comment explaining what breaks if it is forgotten. `orderBy` and `source` are set by every concert caller and by no other caller (`rg -A8 'getEvents\('` over `apps/web`), so they are concert parameters on the general filter type. `EventFilters` accepts `{ concertsOnly: true, date: "past", fetchAll: true }`, which the function then has to normalise.
- target shape: `packages/supabase-client/src/concerts.ts` exports `getConcerts(client: SupabaseClient, q: ConcertQuery): Promise<EventPage>` with `interface ConcertQuery { category?: string, search?: string, source?: string, orderBy?: "start_time" | "on_sale_at", offset?: number, limit?: number, fetchAll?: boolean, mockDate?: string }`. It runs one events query (`start_time > now`, `category` contains `music`, optional extra category, search, source, order) through the shared `fetchAllPages` and `sanitizeSearch`. `EventFilters` loses `concertsOnly`, `orderBy` and `source`, and `getEvents` loses its four concert branches.
- steps: 1 add `getConcerts` as a copy of the concert path and move the three concert describes (events.test.ts:1602-1789) to target it. 2 migrate the five callers in one commit. 3 delete the flag, the two parameters and the four branches.
- pinned by: packages/supabase-client/tests/events.test.ts:1602-1789, apps/web/tests/concert-rail.test.tsx, apps/web/tests/lib/concert-seo-surfaces.test.ts, apps/web/e2e/test13-concerts.spec.ts
- depends on: none
- size: ~45 lines removed from `getEvents`, ~60 added in `concerts.ts` / 7 files
- risk: low. The same PostgREST requests go out.
- verdict: do. Subtract this before SWL-01.

### SWL-03 Rename `getEvents().count` so no surface can mistake it for a display number
- kind: implicit-contract
- where: packages/supabase-client/src/events.ts:549-565 and 573, apps/web/app/api/md/[[...path]]/route.ts:67-75 and 158, apps/web/lib/markdown/events.ts:60-66, apps/web/lib/fetch-home-concerts.ts:39, apps/web/app/[locale]/page.tsx:63-70
- now: a 17-line comment in `events.ts` and `docs/web-architecture.md` §2 say nothing user-facing may read `count`. The field is still called `count` and sits next to `data`, so the obvious reading wins. The markdown twin passes it as `totalCount`, and `renderEventsMarkdown` prints "_Showing 50 of N events._" with N taken from it (defect #104), which for `/events/week` is the pre-filter total the web app stopped showing on 2026-09-12 (1,035 against 279 rendered at the time). `fetchHomeConcerts` returns `main.count` as the rail's "See all N".
- target shape: `getEvents` returns `{ data, hasMore, nextOffset, dbMatchCount }`. The md route prints the number of rows it holds and says more exist when `hasMore` is true. The home page keeps feeding `dbMatchCount` to the legacy load-more seed, and `fetchHomeConcerts` keeps reading it for the rail, both now visibly choosing the DB total.
- steps: 1 return `dbMatchCount` alongside `count`. 2 migrate the six readers. Changing the md route to its own row count is the fix for #104. It lands first on its own `fix/104` branch. This finding does not change behavior. 3 delete `count`.
- pinned by: apps/web/tests/api-md.test.ts, apps/web/tests/lib/markdown/events.test.ts, apps/web/tests/home-page.test.tsx, packages/supabase-client/tests/events.test.ts (the `count` assertions)
- depends on: SWL-02 (so `getConcerts` gets the same field name from the start)
- size: ~10 lines changed / 7 files
- risk: low. The rename changes no behavior. The markdown output is corrected in #104.
- verdict: do

### SWL-04 Move the runs page's session model out of the component and split its four views
- kind: component-decomposition
- where: apps/web/app/admin/runs/page.tsx:21-101 (six interfaces), 104-150 (`groupSessions`), 152-195 (formatters and issue labels), 199-282 (`SessionRow`), 290-328 (`mergeRunsBySource`), 332-537 (`RunCard`), 541-870 (`SessionDetail`), 588-601 (`displayAudit`), 703-860 (audit report table), 882-1134 (`RunsPageContent`)
- now: 1,134 lines and 19 functions in one `"use client"` file. The session model (`groupSessions`, `mergeRunsBySource`, four `reduce` totals, `duration`, `pct`) is pure, but it lives in the page, and no test imports it (`grep -rln groupSessions apps/web/tests` is empty). The green/yellow/red extraction bar is written three times (240-259, 389-402, 680-693). `SessionDetail` (325 lines, 36 branches, 75 JSX elements) builds `displayAudit` as either the live response or a hand-built stand-in with `undefined as SessionAuditResult["by_source"] | undefined` casts, so the 158-line report table must check which of the two shapes it holds on every section.
- target shape:
  - `apps/web/lib/admin/run-sessions.ts` (pure): `groupSessions(runs: ScraperRun[], gapMs = 30 * 60_000): Session[]`, `mergeRunsBySource(runs: ScraperRun[]): MergedRun[]`, `storedAuditSummary(session: Session): AuditSummary | null`, `toAuditSummary(res: SessionAuditResponse): AuditSummary`, `durationLabel(start: string, end: string | null): string | null`, `pct(n: number, total: number): string`. `AuditSummary = { total, byRules, midnight, needsReview, aiResolved, aiFailed, bySource: SourceAuditRow[] | null, rows: AuditRow[] | null, auditedAt: string | null }` is the one shape both sources produce.
  - `apps/web/app/admin/runs/extraction-bar.tsx`: `<ExtractionBar ok midnight needs total size="sm" | "md" />`.
  - `apps/web/app/admin/runs/audit-report.tsx`: `<AuditReport summary={summary} skipped={n} />` (the 703-860 table).
  - `session-row.tsx`, `run-card.tsx`, `session-detail.tsx` as siblings. `page.tsx` keeps `RunsPageContent` and the `Suspense` wrapper.
- steps: 1 move the pure helpers and types to `lib/admin/run-sessions.ts` and add unit tests (a gap of exactly 30 min, newest-first order, merged run takes the latest status and the newest report, `endTime` is the max `finished_at`). 2 extract `ExtractionBar` and replace the three copies. 3 introduce `AuditSummary` and delete the casts. 4 move the components into sibling files.
- pinned by: apps/web/tests/admin-runs-pagination.test.tsx, apps/web/tests/admin-runs-date-filter.test.tsx (list view only). Nothing pins `SessionDetail` or `RunCard`. Add first: a render test of `SessionDetail` with a stored audit and with a live audit, asserting the report rows.
- depends on: PWD-02 and WEB-14 (shared `ExtractionReport`, `ScraperRun`), SWL-07 (route response type)
- size: ~450 lines moved, ~60 removed / 7 files
- risk: low. Client-only admin page, not prerendered.
- verdict: do

### SWL-05 One action-state type and one checked JSON call for admin buttons
- kind: implicit-contract
- where: apps/web/app/admin/runs/page.tsx:333-356 (AI fix), 547-577 (session audit), 888-891 and 963-983 (trigger), 925-957 (`loadRuns`), apps/web/lib/admin-fetch.ts:11-21, apps/web/app/admin/review/page.tsx:190-211
- now: each button hand-rolls its own state machine. `RunCard` pairs `fixing: boolean` with `fixResult: string | null`. `SessionDetail` keeps `auditState`, `auditResult` and `auditError`, three states that must agree. The trigger keeps `triggerState` and `triggerError` and starts three `setTimeout`s that are never cleared. `adminFetch` returns a raw `Response`, and only two of its call sites check `res.ok`. `loadRuns` runs `adminFetch(...).then((r) => r.json())` and reads `d.runs ?? []`, so a 401 or 500 from `/admin/api/runs` renders "No runs found." (defect #103) and has no `catch` for a network error. On a 401 the AI-fix button prints "Processed undefined" followed by "undefined resolved". The review page's save ignores the response entirely.
- target shape: `apps/web/lib/admin/admin-fetch.ts` adds `adminJson<T>(path: string, init?: RequestInit): Promise<{ ok: true, data: T } | { ok: false, status: number, error: string }>`, which reads `{ error }` from a non-OK body and maps a thrown fetch to `ok: false`. `apps/web/app/admin/use-action.ts` exports `type ActionState<T> = { status: "idle" } | { status: "running" } | { status: "done", value: T } | { status: "error", message: string }` and `useAction<T>(run: () => Promise<T>, opts?: { resetAfterMs?: number }): [ActionState<T>, () => void]`, which owns and clears its timer. The trigger, audit and AI-fix buttons each become one `useAction` call. `loadRuns` renders an error line on `ok: false` instead of an empty list.
- steps: 1 add `adminJson` with tests (401 body, 500 body, network error). 2 switch `loadRuns` and add a test that a 500 shows an error, not "No runs found.". This is the fix for #103. It lands first on its own `fix/103` branch. This finding does not change behavior. 3 add `useAction` with fake-timer tests and migrate the three buttons and the review save.
- pinned by: apps/web/tests/admin-runs-pagination.test.tsx, apps/web/tests/admin-runs-date-filter.test.tsx (both mock `adminFetch`). #103 adds the 500-renders-an-error test.
- depends on: none. It is the client half of WEB-23.
- size: ~50 lines removed / 5 files
- risk: low. #103 adds the failed-load message first. This finding does not change behavior.
- verdict: do

### SWL-06 Review page: move the queue read out of the component, and split the editor into a loader and a form
- kind: component-decomposition
- where: apps/web/app/admin/review/page.tsx:112-379 (`EventDetail`), 125-150 (seeding effect), 152-171 (`handleTestRule`), 173-212 (`handleSave`), 381-382 and 523 (filter list written twice), 384-602 (`AdminReviewPageInner`), 390-393 and 408-417 (filter mirrored from the URL into state), 419-490 (`load`), 467-479 (occurrence loop)
- now: `EventDetail` (268 lines, 12 hooks) holds ten `useState`s plus the event, which is typed `Record<string, unknown>`, so every read is `String(event.x)`. The effect at 125-150 reads `deepseek_response` through four `as Record<...>` casts and calls eight setters to seed the form, although `DeepSeekResponse` is already declared in packages/types/src/event.ts:284-313. `load` (72 lines) runs the events query, sets three states, then pages occurrences with the short-page exit and `offset += CHUNK` stride that WEB-06 and PWD-01 flag, then groups and summarises. Because the query lives inside a `useCallback`, apps/web/tests/admin-review-occurrences.test.ts and apps/web/tests/admin-review-status-filter.test.tsx assert on the page's source text with regexes (`.in("event_id"`, `.range(`, `.eq("status", "active")`). Their headers say why: driving the component "would test the harness more than the contract". Those tests break on any extraction and cannot check behaviour.
- target shape:
  - `apps/web/lib/admin/review-queue.ts`: `loadReviewQueue(client: SupabaseClient, q: { filter: ReviewFilter, page: number, pageSize: number }): Promise<{ rows: ReviewEvent[], total: number, occurrences: Record<string, OccurrenceSummary> }>`, paging occurrences through `fetchAllPages` with `count: "exact"`, plus pure `groupOccurrencesByEvent(rows)`. `REVIEW_FILTERS` and `parseReviewFilter(raw: string | null): ReviewFilter` live here, and the button row maps over `REVIEW_FILTERS`.
  - `parseReviewDraft(row: ReviewEventRow): ReviewDraft` with `ReviewDraft = { start: { date: string, time: string }, end: { date: string, time: string }, rule: { name: string, regex: string, body: string } | null, saveRule: boolean }`, reading the jsonb through `parseDeepSeekResponse(raw: unknown): DeepSeekResponse | null`.
  - `buildConfirmRequest(event: ReviewEventRow, draft: ReviewDraft, withRule: boolean): ConfirmRequest` (pure, uses WEB-04's `toSgtIso`).
  - `EventDetail({ eventId, onDone })` becomes the loader: fetch, parse, then `<ReviewEditor key={event.id} event={event} initialDraft={draft} onDone={onDone} />`. The editor's single `useState(initialDraft)` replaces the effect and its eight setters.
  - `filter = parseReviewFilter(searchParams.get("filter"))` is derived from the URL instead of copied into state.
- steps: 1 add `loadReviewQueue` with a mock-client unit test that pins `status = active`, the review filter, `.in("event_id")` and count-driven occurrence paging, including a clamped page. 2 point the page at it and replace the two source-regex test files with assertions on `loadReviewQueue`. 3 add `parseReviewDraft` and `buildConfirmRequest` with unit tests and split `ReviewEditor`. 4 derive the filter from the URL.
- pinned by: apps/web/tests/admin-review-pagination.test.tsx, admin-review-status-filter.test.tsx, admin-review-occurrences.test.ts, occurrence-summary.test.ts. Nothing covers the editor or Save.
- depends on: WEB-02 (Test Rule goes through the gated `evaluate`; the gap itself is defect #74), WEB-04 (`toSgtIso`), WEB-06 (`fetchAllPages`), SWL-09 (`ConfirmRequest`). The `[id]` copy (WEB-01) is frozen until P8 and is not edited. If it imports a function that moves, only its import path changes
- size: ~150 lines moved, ~50 removed / 5 files
- risk: medium. The occurrence read switches to the count-driven exit (intended, WEB-06). Admin-only.
- verdict: do

### SWL-07 Separate `session-audit`'s decisions from its I/O, and give "no answer" its real causes
- kind: mixed-responsibility
- where: apps/web/app/admin/api/session-audit/route.ts:19-68 (`callDeepSeek`), 88-282 (`POST`), 112-126 (work queue), 149-219 (per-event loop), 221-238 (report patch), 240-281 (aggregation), apps/web/app/admin/api/ai-fix/route.ts:70-150, apps/web/app/admin/runs/page.tsx:340-356
- now: one 195-line `POST` (32 branches, depth 3) parses, reads, plans, calls DeepSeek, decides, writes events, patches reports, aggregates and responds, mutating `runResults`, `auditRows`, `totalAiResolved` and `totalAiFailed` across the loop. `run.extraction_report as RunReport` appears six times. `callDeepSeek` returns `null` for four causes (no key, non-OK HTTP, unparseable JSON, network error), and the loop labels every one `ai_result: "no_api_key"`, counts it in `ai_failed` and writes that count into the run's stored report. A DeepSeek outage therefore reads as "no key" in the admin and becomes permanent "AI failed" history. This is defect #102. `still_failed` is always equal to `ai_failed`. `ai-fix` is the same loop for one run, but it never patches `extraction_report`, so a fix from the RunCard button does not reach the session totals the page shows. `ai-fix` writing needs_review when DeepSeek is unavailable is #124.
- target shape: `apps/web/lib/admin/session-audit.ts`, pure:
  - `collectWork(runs: AuditRun[], cap: number): { items: WorkItem[], skipped: number }`
  - the shared DeepSeek date client from WEB-04 and PWD-03 returns `type DateAnswer = { kind: "answer", start_date: string | null, start_time: string | null, end_date: string | null, end_time: string | null, confidence: number } | { kind: "unavailable", cause: "no_key" | "http" | "parse" | "network", detail: string }`
  - `decideFix(answer: DateAnswer, threshold: number): { outcome: "resolved", patch: EventPatch } | { outcome: "failed", patch: { review_status: "needs_review" } } | { outcome: "unavailable" }`. An unavailable answer writes nothing.
  - `summarise(runs: AuditRun[], outcomes: Outcome[], skipped: number, auditedAt: string): SessionAuditResponse`
  - The route becomes requireAdmin, parse body (SWL-09), read runs, `collectWork`, a loop of call, `decideFix` and write, then patch reports, then `summarise`. A missing `DEEPSEEK_API_KEY` returns 503 before the loop.
  - `RunCard` posts `{ run_ids: [run.id] }` to `session-audit`. Whether `ai-fix/route.ts` is deleted or merged is open decision D5.
- steps: 1 add unit tests for `collectWork`, `decideFix` and `summarise` written against today's route output. 2 extract them and switch the route. 3 add the `unavailable` cause (an outage stops being recorded as failures). This is the fix for #102. It lands first on its own `fix/102` branch. This finding does not change behavior. 4 point `RunCard` at `session-audit`. Handle `ai-fix` as decision D5 says.
- pinned by: none (`ls apps/web/tests | grep -E 'ai-fix|session-audit'` is empty). Add first: route tests with mocked `fetch` and a fake admin client. No live DeepSeek call is needed.
- depends on: WEB-04 and PWD-03 (the shared date client), #73 (the two admin routes send no `max_tokens`), PWD-02 (`ExtractionReport`), SWL-08
- size: ~150 lines removed (`ai-fix`, if D5 chooses delete), ~120 moved / 4 files
- risk: medium. #102 changes what an outage writes first. This finding does not change behavior. Each admin click is a live DeepSeek call, so verification is mocked only.
- verdict: do

### SWL-08 `requireAdmin` returns a result instead of throwing a `Response`
- kind: weak-type
- where: apps/web/lib/require-admin.ts:44-85, apps/web/app/admin/api/runs/route.ts:29-33, session-audit/route.ts:89-93, rule-mutation/route.ts:28-32, trigger/route.ts:23-27, ai-fix/route.ts:71-75, confirm/route.ts:9-13
- now: the guard throws a `Response` to mean "unauthorized", and each of the six routes writes `catch (r) { return r as Response }`. `requireAdmin` also calls `requireEnv` (52-55), which throws an `Error` when `NEXT_PUBLIC_SUPABASE_URL` or the anon key is missing. That `Error` lands in the same `catch` and is returned as if it were a `Response`, so a misconfigured deploy fails with Next's opaque "no response" 500 instead of the message `requireEnv` exists to give (lib/require-env.ts:1-16). The cast hides the second state.
- target shape: `requireAdmin(request: Request): Promise<{ ok: true, email: string } | { ok: false, response: Response }>`. Routes write `const auth = await requireAdmin(request)` and `if (!auth.ok) return auth.response`. Configuration errors propagate as errors. The check stays inline, as WEB-23 chose, with the same line count and no cast.
- steps: 1 change the return type and the six callers in one commit. 2 update apps/web/tests/require-admin.test.ts from `rejects.toBeInstanceOf(Response)` to `ok: false` with status 401, and add a test that a missing env var throws.
- pinned by: apps/web/tests/require-admin.test.ts, api-runs-paging.test.ts, api-confirm.test.ts, api-rule-mutation.test.ts
- depends on: none. PWD-12 (reuse `getServerSupabase`) fits the same commit.
- size: ~4 lines changed per route / 8 files
- risk: low
- verdict: do

### SWL-09 Parse request bodies at the route boundary, and share each contract with its caller
- kind: missing-boundary-parse
- where: apps/web/app/admin/api/confirm/route.ts:15-16, apps/web/app/admin/api/session-audit/route.ts:94-95, apps/web/app/admin/api/ai-fix/route.ts:77-78, apps/web/app/api/report-event/route.ts:17-37 and 70-75, apps/web/app/api/contact/route.ts:42, apps/web/components/report-modal.tsx:10-20, apps/web/app/[locale]/contact/issue-categories.ts, apps/web/app/admin/runs/page.tsx:565 and 942-946
- now: routes cast bodies and then trust them. `confirm` destructures `await request.json()` (`any`) and writes `startTime`, `endTime` and `rule.*` into `events` and `date_format_rules`. `report-event` assigns the body to `ReportPayload` and calls `body.issues.map`, so `issues: "x"` is a 500, and unknown issue ids are printed as their own labels. The report issue ids are declared twice: `ISSUE_TYPES` in the modal and `ISSUE_LABELS` in the route. The contact form already solved the same problem with `issue-categories.ts`, which form and route share. On the client, admin pages cast responses to shapes that differ from what the route sends: the runs page reads `{ runs, totalDays?, scanTruncated? }` while the route also returns `page`, `pageSize`, `pageCount`, `from` and `to`.
- target shape: one module per contract, importable by both sides because it is not `"use client"`:
  - `apps/web/lib/admin/contracts.ts`: `ConfirmRequest`, `SessionAuditRequest`, `SessionAuditResponse`, `RunsResponse`, `RuleMutationRequest`, and `parseConfirmRequest(raw: unknown): ConfirmRequest | null`, `parseSessionAuditRequest(raw: unknown): SessionAuditRequest | null`. Rule bodies stay gated by `isRuleBodySafe` and `isRegexPatternSafe` after the parse.
  - `apps/web/lib/forms/report-issues.ts`: `REPORT_ISSUES = [{ id: "wrong_date", label: "Wrong date", labelKey: "wrongDate", icon: "📅" }, ...] as const`, `type ReportIssueId`, and `parseReportPayload(raw: unknown): { ok: true, payload: ReportPayload } | { ok: false, error: string }`, which holds the length caps now at report-event/route.ts:84-92 and rejects unknown ids. The modal and the route import it.
  - Routes return 400 from the parse result. WEB-23's `readJson` is the syntax half of the same step.
- steps: 1 add `report-issues.ts` with tests and migrate the modal and the route. 2 add `contracts.ts` types and use them on both sides (no behaviour change). 3 add parse functions per admin route with malformed-body tests.
- pinned by: apps/web/tests/api-report-event.test.ts, api-confirm.test.ts, api-contact.test.ts, api-rule-mutation.test.ts, report-modal-trap.test.ts
- depends on: WEB-23, WEB-14
- size: ~40 lines removed, ~80 added / 9 files
- risk: low. Malformed bodies move from 500 to 400. `report-modal.tsx` belongs to the components slice, so the one import change needs coordinating.
- verdict: do for `report-issues.ts` and the shared admin types. maybe for a parse function on `rule-mutation`, which already validates by hand.

### SWL-10 One SGT day-range parser instead of four
- kind: weak-type
- where: packages/types/src/time.ts:19-23, packages/supabase-client/src/events.ts:234-237, apps/web/app/admin/api/runs/route.ts:150-155, apps/web/app/api/md/[[...path]]/route.ts:117-123, apps/web/components/date-range-picker.tsx:26-31, apps/web/app/admin/date-range-filter.tsx:18-21
- now: the rule "each bound must be a real day, and an inverted pair is dropped whole" is written four times, and an admin filter writes the inverted check a fifth. The runs route's docblock says it "Mirrors `parseRangeParams`" because that function lives in a 781-line `"use client"` component that a route cannot import. The md route validates `searchParams.get("from")` and then reads it again with `!` (117-118). `from` and `to` are `string` everywhere, so nothing stops an unvalidated value from reaching a query.
- target shape: in `packages/types/src/time.ts`: `type IsoDay = string & { readonly __brand: "IsoDay" }`, `isValidIsoDay(s: string | null | undefined): s is IsoDay`, `interface DayRange { from: IsoDay | null, to: IsoDay | null }` and `parseDayRange(from: unknown, to: unknown): DayRange`. `EventFilters.from` and `.to` become `IsoDay | undefined`. All five sites call it, and `parseRangeParams` becomes a one-line wrapper, which SWC-07 later moves to `apps/web/lib/date-range.ts`.
- steps: 1 add `parseDayRange` with the cases now spread across the picker and runs-route tests. 2 migrate the md route, the runs route and `getEvents`. 3 migrate the picker and the admin filter. 4 brand `EventFilters`.
- pinned by: apps/web/tests/api-runs-paging.test.ts, apps/web/tests/components/date-range-picker.test.tsx, apps/web/tests/api-md.test.ts, packages/supabase-client/tests/events.test.ts:938-1119
- depends on: none
- size: ~25 lines removed / 6 files
- risk: low. Pure function, same rule. The picker is in the components slice.
- verdict: do

### SWL-11 One parsed markdown route table for the middleware and the md route
- kind: implicit-contract
- where: apps/web/lib/markdown/paths.ts:1-36, apps/web/middleware.ts:72, apps/web/app/api/md/[[...path]]/route.ts:22-27, 41-57, 182-233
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
- where: apps/web/lib/markdown/events.ts:17, 28-31, 72, apps/web/lib/markdown/format.ts:81-89, 117, apps/web/tests/lib/markdown/format.test.ts:116
- now: the renderers type their input as `Event & { occurrence_date?: string }` and branch on that field. `getEvents` sets `_occurrence_date` (packages/supabase-client/src/events.ts:502). `rg '[^_]occurrence_date'` finds no producer, only the renderers and one test that builds the field by hand. The ad-hoc intersection is why tsc never flagged the name. The "date only" line the branch promises for recurring rows never appears in production. Those rows render from the flattened `start_time`, which already carries the occurrence date and its time.
- target shape: delete both `occurrence_date` branches and the intersection type, so the renderers take `Event`. If a date-only line for recurring rows is wanted later, read `_occurrence_date` with a test built from a real `flattenOccurrence` row (SWL-01).
- steps: 1 add a test that renders a flattened recurring row and pins today's output. 2 delete the branches and the hand-built test case.
- pinned by: apps/web/tests/lib/markdown/format.test.ts, apps/web/tests/lib/markdown/events.test.ts
- depends on: none
- size: ~12 lines removed / 3 files
- risk: low. Production output stays the same (inferred from the absence of any producer).
- verdict: P8 decides. No producer sets the field, so both branches never run in production.

### SWL-13 Split `lib/event-utils.ts` by job, and give `formatTime` an event plus an options object
- kind: mixed-responsibility
- where: apps/web/lib/event-utils.ts:1-602, 5 (re-export), 54-67 (docblock above the wrong function), 266-350 (`formatTime`), 283-293, 359-550 (`buildEventSchema` and helpers), 556-563 (imports in the middle of the file), apps/web/components/event-card.tsx:405-416, apps/web/components/report-modal.tsx:204-211
- now: 602 lines, 13 exports, 8 importers, four unrelated jobs: display ranking (`compareForDisplay`, `hasUsableImage`), all-day classification (`isAllDayEvent`, `NO_TIME_SOURCES`, `countRenderedEvents`, `dedupExhibitionEvents`), the card time line (`formatTime`, `isNew`), and schema.org builders (`buildEventSchema`, `buildBreadcrumbSchema`, `escapeJsonLd`). The docblock for `dedupExhibitionEvents` sits above `countRenderedEvents`, and the breadcrumb builder's imports sit at line 556. `formatTime` takes 7 positional parameters, four of them fields of one event, and `report-modal.tsx` passes `undefined` for the fourth. It rebuilds a partial event for `isAllDayEvent` without `schedule_pattern` or `_parent_*`, so the gbtb daily long-runner branch (207-218) cannot fire from the card time line while it does fire in `TimeSections`. `dateFilter` is `string` where `DateFilter | "range"` exists. Line 293 is unreachable, because `isAllDayEvent` already returns true for an SGT-midnight sistic row (220-245). `now` defaults to `new Date()`, so a caller that forgets it reads the wall clock during render, which the render-clock rule forbids.
- target shape:
  - `apps/web/lib/events/classify.ts`: `isAllDayEvent`, `NO_TIME_SOURCES`, `getSingaporeHour`, `countRenderedEvents`, `dedupExhibitionEvents`.
  - `apps/web/lib/events/display.ts`: `compareForDisplay`, `hasUsableImage`, `isNew`, and `formatTime(event: Pick<Event, "start_time" | "end_time" | "source" | "is_recurring" | "schedule_pattern" | "_parent_start_time" | "_parent_end_time">, opts: { dateFilter?: DateFilter | "range", locale: "en" | "zh", now: Date }): string | null` with `now` required.
  - `apps/web/lib/seo/event-schema.ts`: `buildEventSchema`, `extractGeoCoordinates`, `buildPerformer`, `buildBreadcrumbSchema`, `escapeJsonLd`.
  - Line 293 is unreachable dead code and stays in place (frozen, P8 decides). Delete the `isEventOver`/`isSGTMidnight` re-export. Importers take those from `@sg-today/types`.
- steps: 1 move the three groups unchanged and update the 8 importers with a codemod. 2 delete the re-export. Line 293 stays in place (dead code, frozen, P8 decides). 3 change `formatTime`'s signature and its two callers. This step is done in the EventCard work unit, together with WEB-18. B57 verified that rows reaching `EventCard` give the same result under both calls; pin the gbtb recurring rows with a test first anyway.
- pinned by: apps/web/tests/lib/event-utils.test.ts, lib/rendered-count.test.ts, lib/dedup-exhibition-events.test.ts, lib/event-sort.test.ts, components/json-ld.test.ts, components/event-card.test.ts, components/time-section.test.ts
- depends on: none. Land before WEB-18, whose `priceInfo` belongs in `display.ts`.
- size: ~600 lines moved, ~10 removed / 11 files
- risk: low for the move. Step 3: B57 verified that rows reaching `EventCard` give the same result under both calls, so the output does not change; pin it with a test first anyway. `event-card.tsx` and `report-modal.tsx` are in the components slice.
- verdict: do

### SWL-14 Turn the ig-publisher alarm into a pure transition plus a publish step with injected deps
- kind: long-function
- where: workers/ig-publisher/src/index.ts:254-353 (`alarm`), 143-251 (Durable Object router), 146-173 (`/schedule`), 202-221 (two stacked docblocks), 222-248 (`/sweep-stuck`, `/run-due`), 285-287, workers/ig-publisher/src/schedule.ts:49-71 and 79-110, workers/ig-publisher/src/alert.ts:106-111
- now: `alarm()` (100 lines, 16 branches, depth 3) loads posts, picks one, mutates it in place through five states, polls Graph with a real `setTimeout`, and exits through four paths that save, alert or rethrow in different orders. Nothing tests it, because it needs a Durable Object and the Graph API. The state machine has an orphan state. `due.state = "publishing"` is persisted at 285-287 before the Graph calls, and `nextDue`, `nextAlarmAt`, `renderStuckAlert` and both sweep routes look only at `pending`. If the isolate dies mid-publish, the post stays `publishing` and no alert ever fires, which is the silent class the hourly sweep was written to catch. This is defect #106. "Stuck" is defined twice: `/sweep-stuck` re-arms `publishAt <= now` (228) while `renderStuckAlert` alerts on more than 30 minutes (alert.ts:111). `/schedule` runs `validatePost` (which returns strings), then casts `p as ScheduledPost` and `p.id!` and spreads the raw body into storage, so a caller-supplied `containerId`, `mediaId` or `error` survives. The `/run-due` docblock sits above `/sweep-stuck`.
- target shape:
  - `workers/ig-publisher/src/transition.ts` (pure): `type AlarmStep = { kind: "rearm", at: number | null } | { kind: "abandon", post: ScheduledPost } | { kind: "dryRun", post: ScheduledPost } | { kind: "publish", post: ScheduledPost }`, `planAlarm(posts: ScheduledPost[], now: number, publishEnabled: boolean): AlarmStep`, and `settle(post: ScheduledPost, result: PublishResult, maxAttempts: number): { post: ScheduledPost, retry: boolean, alert: boolean }`.
  - `workers/ig-publisher/src/publish.ts`: `publishReel(post: ScheduledPost, deps: { graph: GraphClient, sleep: (ms: number) => Promise<void>, token: string, igUserId: string }): Promise<PublishResult>` with `PublishResult = { ok: true, containerId: string, mediaId: string } | { ok: false, containerId: string | null, error: string, retriable: boolean }`.
  - `parsePost(raw: unknown, now: number): { ok: true, post: ScheduledPost } | { ok: false, errors: string[] }` in `schedule.ts` replaces `validatePost` plus the casts and builds the post from named fields only.
  - `isStuck(post: ScheduledPost, now: number, graceMs: number): boolean` in `schedule.ts`, used by both the sweep and the alert, counting a `publishing` post older than the poll budget as stuck.
  - `alarm()` becomes load, `planAlarm`, execute, `settle`, save.
- steps: 1 add `parsePost` and `isStuck` with tests in the worker's own test folder (SWL-16). 2 extract `publishReel` with a fake graph and sleep, and test container reuse, the EXPIRED drop and the poll budget. 3 extract `planAlarm` and `settle` with table tests. 4 make `publishing` recoverable. This is the fix for #106. It lands first on its own `fix/106` branch. This finding does not change behavior.
- pinned by: apps/scraper/tests/ig-publisher/schedule.test.ts, alert.test.ts, graph.test.ts, token-store.test.ts. Nothing covers `index.ts`.
- depends on: PWD-10 (one post type), SWL-16
- size: ~80 lines moved, ~20 removed / 5 files
- risk: medium. This code publishes without a human. Instagram has been paused since 2026-11-28 and worker deploys are manual, so nothing ships until it resumes.
- verdict: maybe. Do it before `PUBLISH_ENABLED` is next set to 1, not before.

### SWL-15 The admin "Run Scraper" route is a second, weaker GitHub client for `scraper.yml`
- kind: misplaced-logic
- where: apps/web/app/admin/api/trigger/route.ts:12-51, workers/scraper-trigger/src/github.ts:8-94
- now: two code paths dispatch the same workflow. The worker's `dispatchScrape` sends a `User-Agent` (its comment says GitHub rejects requests without one), sets a 15 s timeout, sends `inputs: { step: "all" }`, reads the repo from config and throws a readable error. The web route sends no `User-Agent` and no timeout, hard-codes the repo in a constant, logs whether the token exists, fires an unchecked `PUT /enable` first, and returns GitHub's raw body as the error. The route cannot import the worker's module, because workers are deploy units, not libraries. Whether the missing `User-Agent` breaks the button on the Pages runtime was not checked. See #107, which names the one live click that settles it.
- target shape: `packages/integrations/src/github-actions.ts` with `dispatchWorkflow(opts: { token: string, repo: string, workflow: string, ref: string, inputs: Record<string, string>, fetch: typeof fetch }): Promise<void>` and `listRunsSince(...)`, moved from the worker unchanged. The worker and the route both import it, and the route reads `GITHUB_REPO` from env like the worker. The same package is the home PWD-05 proposes for `sendResendEmail`.
- steps: 1 create the package with `github.ts` moved and its tests. 2 point the worker at it (production changes only at the next manual `deploy:cf`). 3 point the route at it and add a route test with mocked `fetch`.
- pinned by: apps/scraper/tests/scraper-trigger/github.test.ts, tick.test.ts. Nothing tests the web trigger route.
- depends on: PWD-05 (same package), SWL-16
- size: ~30 lines removed / 5 files plus a package manifest
- risk: low for the route. The worker's next manual deploy needs a `wrangler dev --test-scheduled` check.
- verdict: maybe. Worth it once PWD-05 creates the package. A package for one 40-line client alone does not earn its place.

### SWL-16 Two workers keep their unit tests inside the scraper app
- kind: module-layout
- where: apps/scraper/tests/ig-publisher/*.test.ts (8 files), apps/scraper/tests/scraper-trigger/*.test.ts (5 files), workers/ig-publisher/package.json, workers/scraper-trigger/package.json, workers/image-proxy/vitest.config.ts and workers/image-proxy/tests/ (the precedent)
- now: `ig-publisher` and `scraper-trigger` have no `test` script and no vitest config, so their tests live in `apps/scraper/tests/` and import `../../../../workers/<name>/src/*.js`. A worker change shows up as a scraper test change, and `pnpm --filter @sg-today/scraper-trigger test` runs nothing. `image-proxy` already has its own `tests/` and `vitest.config.ts`. Two of the 13 files are genuine cross-app parity checks: `config-parity.test.ts` (cron against `SCHEDULE_GROUPS` and the guard script) and `repost-slots.test.ts` (worker slots against the scraper's `REPOSTS`).
- target shape: `workers/ig-publisher/tests/` (alert, caption-for-ig, graph, queue-view, schedule, slots, token-store) and `workers/scraper-trigger/tests/` (alert, github, plan, tick), each package with a `vitest.config.ts` and a `test` script copied from image-proxy. The two parity tests stay in `apps/scraper/tests/` because they pin scraper data.
- steps: 1 add the vitest config and `test` script to both workers. 2 `git mv` the 11 unit test files and fix their imports. 3 confirm turbo runs the new `test` tasks. The scraper's coverage `include` is `src/**/*.ts`, so its numbers do not move.
- pinned by: the moved tests, unchanged
- depends on: none
- size: 11 files moved / 15 files
- risk: low. CI test scope changes, so check the turbo pipeline in the same PR.
- verdict: do

### SWL-17 Group `apps/web/lib` by who may import it
- kind: module-layout
- where: apps/web/lib/*.ts and *.tsx (40 files at the top level), importers measured with `rg -l` over `app`, `components`, `lib`, `middleware.ts`, `next.config.ts`
- now: 47 files, 40 of them flat. The layout does not say which files are admin-only or which one builds the service-role client. Measured importers: `admin-fetch`, `require-admin`, `supabase-admin`, `extract-logic`, `occurrence-summary`, `sanitize-untrusted`, `fetch-all-rows` and `scraper-schedule` are imported only from `app/admin/**`. `email-validation` and `rate-limit` only from `app/api/**`. `concert-badge`, `concert-filters`, `concert-rail-rank` and `fetch-home-concerts` form one feature, and `exhibition-time`, `exhibition-types` and `museum-hours` another. `attribution`, `consent-state`, `saved-events` and `url-state` hold browser state. The same flatness is why the runs route found no non-client home for the day page sizes (WEB-24) and why pure admin logic was written inside page files (SWL-04, SWL-06, SWL-07). Pager arithmetic (`pageCount = max(1, ceil(total / size))`, `page = min(page, pageCount - 1)`) is computed by hand in the runs route and four admin pages.
- target shape: see Target layout. New folders `lib/admin/`, `lib/concerts/`, `lib/exhibitions/`, `lib/events/`, `lib/seo/`, `lib/forms/` and `lib/browser/`, with `lib/markdown/` unchanged. Infra and cross-layer helpers stay flat. `lib/admin/paging.ts` holds `DAY_PAGE_SIZE_OPTIONS`, `DEFAULT_DAY_PAGE_SIZE` and `clampPage(total: number, page: number, pageSize: number): { page: number, pageCount: number, start: number }`, which the runs route and the pages share.
- steps: 1 move `lib/admin/` with a codemod, `fetch-all-rows` and `scraper-schedule` included (WEB-06 deletes the first later; the second is a re-export of the scraper schedule table, stays, and PWD-11 leaves it alone), that rewrites `@/lib/<name>` imports, tests included. 2 move `concerts/` and `exhibitions/`. 3 move the rest only if steps 1 and 2 read better in review.
- pinned by: `tsc` and the whole web suite. `tests/lib/*` mirrors the moves.
- depends on: SWL-13 (creates `lib/events/` and `lib/seo/`)
- size: ~25 files moved / ~70 import sites
- risk: low. Moves only. `next.config.ts` imports `root-env`, `image-variants` and `legacy-redirects` by relative path and names `./lib/image-loader.ts` as `loaderFile`, so those four stay put or get their path updated in the same commit.
- verdict: do for `lib/admin/`. maybe for the feature folders.

### SWL-18 Put the filter contract next to its reader in `packages/`
- kind: module-layout
- where: packages/types/src/event.ts:120-130 (`ScraperRun`), 132-182 (`DateFilter`, `EventFilters`), 322-355 (`CATEGORIES`, `TIME_SECTIONS`, `CATEGORY_GRADIENTS`), packages/supabase-client/src/index.ts:1, packages/supabase-client/package.json (`@sg-today/types` under `devDependencies`), workers/*/package.json (no workspace dependency)
- now: `packages/types/src/event.ts` mixes DB row shapes, the `getEvents` parameter type, UI tables (icons, gradients, time-section labels) and a `ScraperRun` nothing imports (PWD-02). `EventFilters` is read only by `getEvents` and one web file, so a query API change is a change to the "types" package. The supabase-client barrel exports only `getEvents`, so `fetchAllPages` and `getDateRange`, which WEB-06 and PWD-08 want to share, are reachable only by deep import. Workers can reach no shared code at all: nothing technical blocks them (packages ship dependency-free TypeScript and wrangler bundles it), they simply declare no `@sg-today/*` dependency, which is why `formatSgt` and the image widths were copied (PWD-04, PWD-14). The schedule they mirror lives in the scraper app, not a package (PWD-11).
- target shape: see Target layout. `EventFilters`, `DateFilter`, SWC-18's `DateView` and SWL-02's `ConcertQuery` move to `packages/supabase-client/src/filters.ts`. UI tables move to `packages/types/src/categories.ts` beside PWD-06's `CATEGORY_IDS`. `ScraperRun`, `ExtractionReport` and `FailedEvent` go to `packages/types/src/scraper-run.ts` (PWD-02). The barrel exports `getEvents`, `getConcerts`, `fetchAllPages`, `getDateRange`, `sanitizeSearch` and the filter types. Both small workers add `@sg-today/types` (PWD-04).
- steps: 1 split `event.ts` into `event.ts`, `categories.ts` and `scraper-run.ts` behind the same barrel, with no import changes. 2 move the filter types, re-export them from `@sg-today/types` for one commit, migrate the five importers, then drop the re-export.
- pinned by: `tsc`, packages/supabase-client/tests/events.test.ts
- depends on: SWL-01, SWL-02, PWD-02, PWD-06
- size: ~120 lines moved / 8 files
- risk: low
- verdict: maybe. Cheap once SWL-01 and SWL-02 move the code these types describe.

### SWL-19 The sitemap asks for 5,000 rows, gets at most 1,000, and buckets inside the read
- kind: mixed-responsibility
- where: apps/web/app/sitemap.ts:55-61 (`categoryKey`), 69-115 (`getCellLastModified`), 81-87
- now: `getCellLastModified` reads `.limit(5000)` with the comment "Page-size is generous". PostgREST clamps every response at 1,000 rows (`docs/web-architecture.md` §1), so only the 1,000 most recently updated rows reach the loop (#105, reproduced). The loop mixes the read, `Date.parse` guards, date bucketing (PWD-08) and a per-cell max inside one `try`. `categoryKey` assigns a row to its first known category, while the `[category]` page lists every row whose array contains that category, so a `["music", "food"]` row never dates the food cell.
- target shape: pure `bucketLastModified(rows: CellRow[], now: Date): { newest: Date | null, byDate: Map<DateKey, Date>, byCell: Map<string, Date> }` in `apps/web/lib/seo/sitemap-cells.ts`, counting a row once per category it carries. The read pages through `fetchAllPages` with `count: "exact"`. `getCellLastModified` becomes the read plus one call.
- steps: 1 extract the bucketing unchanged, with tests. 2 page the read. This is the fix for #105. It lands first on its own `fix/105` branch. This finding does not change behavior. 3 count every category, in its own commit (output change).
- pinned by: apps/web/tests/sitemap.test.ts, apps/web/tests/lib/sitemap-cells.test.ts
- depends on: PWD-08, WEB-06
- size: ~30 lines moved / 2 files
- risk: low. #105 fixes the paging first. Step 3 changes `lastmod` values.
- verdict: maybe

## Target layout

Only the moves proposed above. Files not listed keep their path.

```
apps/web/lib/
  admin/                      imported only by app/admin/**
    admin-fetch.ts            adminFetch + adminJson (SWL-05)
    require-admin.ts          result-returning guard (SWL-08)
    supabase-admin.ts         service-role client
    extract-logic.ts          rule-body normaliser + gated evaluate (WEB-02)
    occurrence-summary.ts     occurrence span/series summary
    deepseek-date.ts          one admin date client (WEB-04, PWD-03)
    sanitize-untrusted.ts     prompt-safe scraped text, used by deepseek-date
    run-sessions.ts           session grouping, merged runs, AuditSummary (SWL-04)
    review-queue.ts           loadReviewQueue, filters, draft parse (SWL-06)
    session-audit.ts          collectWork, decideFix, summarise (SWL-07)
    contracts.ts              admin request/response types and parsers (SWL-09)
    paging.ts                 day page sizes, clampPage (SWL-17, WEB-24)
    fetch-all-rows.ts         deleted later by WEB-06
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
    url-state.ts              History API writer
  markdown/                   unchanged, paths.ts gains parseMarkdownPath (SWL-11)
  supabase.ts, supabase-server.ts, require-env.ts, root-env.ts, render-clock.tsx,
  format-date.ts, image-loader.ts, image-variants.ts, url-utils.ts, social-links.ts,
  ssg-constants.ts, escape-html.ts       stay flat (infra, or read by every layer)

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
  github-actions.ts           dispatchWorkflow, listRunsSince (SWL-15)
```

| Current file | New path |
| --- | --- |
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
| apps/web/lib/fetch-all-rows.ts | apps/web/lib/admin/fetch-all-rows.ts (deleted later by WEB-06) |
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
| workers/scraper-trigger/src/github.ts | packages/integrations/src/github-actions.ts (only with SWL-15) |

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
- Whether the web trigger route works without a `User-Agent` on the Cloudflare Pages runtime (SWL-15, #107). That needs a live GitHub call.
- Production output for SWL-12, and the `tomorrow` semantics noted under SWL-01. Both are inferred from code, no page was fetched. The SWL-03 and SWL-19 defects were reproduced later as #104 and #105.
- `admin/category-keywords/page.tsx` and `admin/price-patterns/page.tsx` were outlined by grep, not read end to end. WEB-03 covers them.
- `workers/ig-publisher/src/graph.ts`, `token-store.ts`, `slots.ts` bodies, and `workers/image-proxy/src/resizers/*`.
- No test was run.
