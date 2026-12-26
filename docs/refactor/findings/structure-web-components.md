# Structure findings: web components and public client pages

Slice: `apps/web/components/**` plus every `"use client"` file under `apps/web/app/[locale]/**`. That is 45 files and 7,924 lines (`{ ls apps/web/components/*.tsx; grep -l '"use client"' -r 'apps/web/app/[locale]'; } | sort -u | xargs cat | wc -l`). From `functions.tsv` filtered to those files: 154 functions, 19 over 80 lines, 6 over 25 branches, 11 components with 8 or more hooks. Three files are over 500 lines (`home-client.tsx` 819, `date-range-picker.tsx` 781, `event-card.tsx` 763).

The problems that matter most:

1. Home filter state is four `useUrlState` copies of the URL plus a hand-built URL writer that mixes new values with values captured at render. Preset-or-range exclusion is a convention repeated in three places. Date and category write the URL once through `applyFilters` (the fix for #98), while range and search each still write it on their own (SWC-01).
2. The three big components keep "reset when it opens" and "mirror the URL" as effects, keep one concept in several booleans, and thread the dev clock `mockNow` through six components while four others read the real clock (SWC-03, SWC-06, SWC-10).
3. Boundaries are applied per component instead of once. `EventCard` gates outbound URLs to http(s), `ConcertCard` and `ExhibitionCard` do not; adding the gate to them would change existing output and is not done (D10 in #69). The image http check is written once in `EventCard` and again in `ConcertCard` (SWC-12).

WEB-25 judged the three big files "leave" because a split would only move lines. The splits below are different: each removes state, effects or a rule the caller must remember.

## State and effect maps

### `HomeClientInner` (`app/[locale]/home-client.tsx:116-811`)

| Name | Kind | Read by | Verdict |
| --- | --- | --- | --- |
| `events` | state | `totalCount`, `exhibitionRailEvents`, `HeroSummary`, `TimeSections`, empty-state branch | source state, belongs in a fetch hook |
| `totalCount` | memo of `events` | hero, `MobileFilters`, `DatePills`, `DateRangePicker`, `load_more_click` | derived, correct |
| `concerts`, `concertCount` | state | `ConcertRail`, `exhibitionRailEvents`, search empty-state gate | source state, fetch hook |
| `exhibitionRailEvents` | memo of `events` + `concerts` | `ExhibitionRail` | derived, but recomputes `ConcertRail`'s selection (SWC-05) |
| `hasMore`, `fetchError`, `loading`, `offset` | state | load-more gate, empty states, overlay, `fetchEvents` | fetch hook |
| `date`, `category`, `range`, `search` | `useUrlState` (`lib/url-state.ts`): the build's empty query on the hydrating render, seeded once from the URL on the next, the component's own after that | queries, URL writer, children | URL copies. `search` is also mirrored from the URL by an effect |
| `rangeActive`, `dateFilterLabel` | derived per render | 6 sites spell `rangeActive ? "range" : date` differently (lines 208, 296, 319, 474, 638, 642) | should be one function of one value |
| `searchParams` | `useRenderSearchParams()` | only the `search` mirror effect | hydration-safe read, fine |
| `rawParams` | raw `useSearchParams()` | only `mockDateParam` | deliberately not the hydration-safe read: the dev server renders per request with the query, and the mount fetch must carry the mocked date (comment at 221-223). Fine |
| `mockDateParam`, `validMockNow` | derived from `rawParams` per render | 6 children, 3 queries, `updateURL` | prop drilling (SWC-03) |
| `renderNow` | render clock | only `rangeStartKey` | fine |
| `live` | `useHydrated()` | only the refetch effect (491-496) | no fetch on the hydrating render, fine, fetch hook |
| `fetchSeq` | ref | `fetchEvents` staleness | fetch hook |
| `stickyEngagedRef`, `stickySentinelRef` | refs | `maybeFireStickyEngaged` | analytics hook |

Effects: 216-219 copies `?search=` from `useRenderSearchParams()` into state (state-to-state sync). 244-258 observes the sticky sentinel (external, legitimate). 493-496 refetches on filter change, skips while `live` is false, and has a hand-listed dependency array (with `live`) and an eslint-disable (legitimate fetch, fragile deps). 502-518 tracks scroll depth (external, legitimate).

### `DateRangePicker` (`components/date-range-picker.tsx:153-781`)

| Name | Kind | Read by | Verdict |
| --- | --- | --- | --- |
| `open` | state | everything | source |
| `draft` | state | calendar, preview, validation, apply | source while open, reset by an effect |
| `mounted` | state | only `open && mounted` (510) | redundant. `open` only turns true after a click, which is after mount |
| `isDesktop` | state from `matchMedia` | layout classes, anchor effect | external store, belongs in `useSyncExternalStore` |
| `anchor` | state from `getBoundingClientRect` | dialog style | external measure, legitimate |
| `clockNow` | state | presets, `todayIso`, bounds | reset by an effect on open |
| `viewMonth`, `hoverIso` | state | calendar | reset by an effect on open |
| presets, `todayIso`, bounds, labels, `isDirty`, `orderValid`, `inBounds`, `draftValid`, `draftNights`, `matchingPreset` | derived per render | markup, apply | derived, correct, but pure and untested in isolation |
| `enterApplyRef` | ref | the document keydown handler | exists only so a global listener sees fresh state |

Effects: 207-217 sets `mounted` and subscribes to `matchMedia`. 219-241 anchors the dialog. 243-245 copies `value` into `draft` on open (state-to-state). 247-305 handles outside pointerdown, Escape, the Tab trap and Enter. 310-319 moves focus in and back. 333-335 copies the clock into `clockNow` on open (state-to-state). 346-351 resets `viewMonth` and `hoverIso` on open and re-runs when 333-335 changes `todayIso` (a two-render cascade, state-to-state). 461-469 refreshes `enterApplyRef` after every render (ref sync). Three of eight effects are "on open, reset local state" and belong in the open handler. One exists only because Enter is handled on `document`.

### `EventCard` (`components/event-card.tsx:172-763`)

| Name | Kind | Read by | Verdict |
| --- | --- | --- | --- |
| `reportOpen`, `calendarOpen`, `overflowOpen` | 3 boolean states | modal, dropdown, sheet | one concept "which panel is open". Three booleans allow states the UI never means |
| `saved` | `useSyncExternalStore` | bookmark buttons | correct |
| `now` | render clock | ended, new, badge, `formatTime` | correct, but ignores `mockNow` (SWC-03) |
| 8 `useCallback` handlers | callbacks | DOM buttons and `OverflowSheet` (not memoised, and wrapped in fresh inline arrows at 729-744) | the memoisation buys nothing |
| `ended`, `dimmed`, `releaseBadge`, `saleBadge`, `rawHref`, `href`, `gradient`, `icon`, `timeDisplay`, `priceText`, venue IIFE | derived per render | markup | pure view logic, untested in isolation |

Effects: 294-303 closes the calendar on outside mousedown (external, legitimate). 309-342 runs the sheet focus trap, Escape and focus restore (third copy of the trap, WEB-17). No state-to-state effects, but nine handlers each repeat `e.preventDefault(); e.stopPropagation()` because every button sits inside the card's `<a>`.

## Findings

### SWC-01 Home filters: one value, one writer
- kind: implicit-contract
- where: apps/web/app/[locale]/home-client.tsx:184-219, apps/web/app/[locale]/home-client.tsx:267-364, apps/web/app/[locale]/home-client.tsx:710-784
- now: filter state is `date`, `category`, `range` and `search` in four `useUrlState` calls (184-209). `useUrlState` (`lib/url-state.ts`, the fix for #241, PR #249) gives the build's default on the hydrating render, seeds once from the URL on the next render, and leaves the state to the component after that; a write that lands before the seed wins over the URL. The four calls each seed once, all in the same render. `setDate` and `setCategory` both hand off to `applyFilters(patch)` (315-343), which merges the patch with the other values from the render closure and calls `updateURL` once. `setRange` (347-357) and `setSearch` (361-364) still call `updateURL(date, category, search, range)` directly, with their own new value and the others from the render closure. `updateURL` (267-300) rebuilds the query from nothing, so it needs `liveSearch()` (306-309) to avoid erasing a search the nav just wrote, and it re-adds `mockDate` by hand (279); rebuilding from nothing also drops other params such as `utm_*` and `gclid` on a filter change. Preset-or-range exclusion is enforced in the initializer (188-189), `applyFilters` (325, 341) and `setRange` (355). A reader must check all three to know the invariant. The three empty-state recovery chips change date and category together and call `applyFilters` once each (752, 765, 778), which is the fix for #98 (PR #201): one click writes one URL, fires one `filter_change` per axis present in the patch (even when its value did not change), and one `filter_view`. `applyFilters` merges only date and category, so an update that also changes range or search in the same click still reads stale closure values (inferred from reading).
- target shape: `apps/web/app/[locale]/_home/home-filters.ts`, pure:
  - `type DateSelection = { kind: "preset", date: DateFilter } | { kind: "range", range: DateRange }`. A range and a non-today preset cannot coexist, so the three hand checks go away.
  - `interface HomeFilters { when: DateSelection, category: string }`
  - `readHomeFilters(params: URLSearchParams, initial: { date?: DateFilter, category?: string }): HomeFilters` holds the F6 rule and the `VALID_DATES` check.
  - `homeQueryString(f: HomeFilters, search: string, mockDate?: string): string` builds the query from nothing the way `updateURL` does, in the same key order (`date`, `category`, `search`, `from`, `to`, `mockDate`) and with defaults left out, so the address bar and `filter_view`'s `page_location` stay byte-identical.
  - `dateViewOf(when: DateSelection): DateFilter | "range"` replaces the six `rangeActive ? "range" : date` spellings.
  
  `apps/web/app/[locale]/_home/use-home-filters.ts` exports `useHomeFilters(initial)` returning `{ filters, search, apply(patch: Partial<HomeFilters>), clearSearch() }`. `filters` is one `useUrlState((p) => readHomeFilters(p, initial))` in place of today's three, so the seed after hydration and "a write before the seed wins" stay as `lib/url-state.ts` implements them. `search` is read from `useRenderSearchParams()`, as `/concerts` and `/exhibitions` read it. `apply` replaces `applyFilters` and extends the same single write to the range. It merges into a `filtersRef` that always holds the last committed value, sets state, writes `homeQueryString(next, the search in the current URL, mockDate)` with `window.history.replaceState` (the `liveSearch()` rule moves into the writer), and fires `filter_change` once for date and once for category when present in the patch (as today, even when the value did not change; a range patch fires none, as `setRange` today) plus one `filter_view`. `clearSearch()` writes an empty search through the same writer and fires one `filter_view`, as `setSearch("")` does today. `HomeClientInner` keeps the analytics labels and the markup.
- steps:
  1. Add `home-filters.ts` with unit tests for `readHomeFilters` (F6, invalid `?date=`, `initialDate` precedence) and `homeQueryString` (key order, defaults left out, other params dropped, `mockDate` kept).
  2. Make `updateURL` build its query with `homeQueryString`. The output does not change.
  3. Introduce `useHomeFilters`, with one `useUrlState` in place of the three for `date`, `category` and `range`, route the three setters and the recovery chips through one `apply` call each, make "Clear search" call `clearSearch()`, and delete `applyFilters`. #98's chip tests and test14's "a filtered full load fetches the events once" stay green.
  4. Read `search` from `useRenderSearchParams()` and delete the mirror effect at 216-219 and the `useUrlState` for `search`.
- pinned by: apps/web/tests/home-page.test.tsx ("URL synchronization", "search URL initialization", "date-range filter (issue #45)" including F6, F8 and mutual exclusion; "HomeClient — empty-state recovery chips write the view they show", the four chip cases #98 added), apps/web/tests/lib/url-state-read.test.tsx (`useUrlState` seeds once, a write before the seed wins), apps/web/e2e/test14-prerender-hydration.spec.ts (hydration under a query, one fetch round on a filtered full load), apps/web/e2e/test3-filters-search-modal.spec.ts, apps/web/e2e/test12-home-date-range.spec.ts, apps/web/e2e/test12-mobile-home-date-range.spec.ts (these three cover pill, tab and range URL writes). The recovery chips have no E2E: E2E-02, to add. URL writes on the production build: E2E-25, to add. Switching to `/zh` with filters: E2E-30, to add.
- depends on: none
- size: ~80 lines removed from home-client.tsx, ~90 added in two new files / 4 files
- risk: medium. With the three `useUrlState` calls merged into one, the render after hydration must still seed every filter at once, so a filtered full load still fetches once (pinned by test14). The test mock of `useSearchParams` is static, so step 4 needs the mock to follow `window.location.search` for search tests. The URL shape for the default view stays `/`. Writing through `replaceSearchParams` would keep params such as `utm_*` and `gclid`, so the address bar and `filter_view`'s `page_location` would change, which would change existing output and is not done (D10 in #69).
- verdict: do. It removes the rule every setter must remember.

### SWC-02 Home fetch: a `useHomeEvents` hook and pure query builders
- kind: mixed-responsibility
- where: apps/web/app/[locale]/home-client.tsx:142-183, apps/web/app/[locale]/home-client.tsx:230-233, apps/web/app/[locale]/home-client.tsx:366-496
- now: `fetchEvents` is 118 lines that build three `EventFilters`, run them, check staleness, merge concerts with headliners, pick the resume offset, append or replace, fire `view_search_results`, and on failure set error state and fire `fetch_error`. It shares seven state slots, one ref (`fetchSeq`) and the `useHydrated()` gate with the rest of the component. `category === "all" ? undefined : category` and `search || undefined` are written three times (392-393, 418-419, 430-431). The effect at 493-496 hand-lists its deps and disables the lint rule because `fetchEvents` captures `offset`. It does not fetch while `useHydrated()` (491) is false: the hydrating render holds the build's default filters and the next render seeds them all at once, so a filtered full load fetches one round (the fix for #241, PR #249). To answer "what can change `concerts`" a reader scans the whole component.
- target shape:
  - `apps/web/app/[locale]/_home/home-queries.ts`, pure: `buildHomeQueries(f: HomeFilters, search: string, offset: number, mockDate?: string): { main: EventFilters, concerts: EventFilters, headliners: EventFilters }` and `mergeConcertReads(main: Event[], headliners: Event[]): Event[]`. The rule "the concert reads take category and search, never date" becomes one tested function instead of two comments.
  - `apps/web/app/[locale]/_home/use-home-events.ts`: `useHomeEvents({ filters, search, mockDate, initial }): { events, concerts, concertCount, hasMore, loading, fetchError, offset, loadMore(): void, retry(): void }`. It owns `fetchSeq`, keeps `offset` in a ref, and refetches in one effect. That effect still does not fetch while `useHydrated()` is false. Its dependencies are that value and the primitive value of each filter axis (the date view, `from`, `to`, `category`, `search`, `mockDate`), not the `filters` object (skill rule `rerender-dependencies`). `apply(patch)` in SWC-01 returns a new object every time, so an object dependency would refetch and reset the list when the reader clicks the date or category that is already selected, which today's code does not do.
  - `HomeClientInner` keeps `totalCount` and `exhibitionRailEvents` as memos over the hook's output.
- steps:
  1. Extract `buildHomeQueries` and `mergeConcertReads` with unit tests copied from the comments (category "all" maps to undefined, the concert reads carry no date, a headliner already in the main page is not duplicated). Add one characterization test: clicking the date or category that is already selected sends no request.
  2. Move the fetch state, `fetchSeq`, `fetchEvents` and the `useHydrated()` gate into `useHomeEvents`, unchanged.
  3. Key the refetch effect on the primitive values of the hook's inputs and drop the eslint-disable.
- pinned by: apps/web/tests/home-page.test.tsx ("Load More button", "data fetching", "requests the whole window (fetchAll)", "load-more resumes from the server-reported nextOffset", "HomeClient — the concert rail follows the search"), apps/web/e2e/test14-prerender-hydration.spec.ts ("a filtered full load fetches the events once"). E2E: E2E-03, E2E-04, E2E-12, to add.
- depends on: SWC-01 (the hook takes `HomeFilters`)
- size: ~140 lines moved, ~25 removed / 4 files
- risk: low. Pure moves behind existing tests. The stale-response guard moves intact.
- verdict: do

### SWC-03 Dev clock through context, not a `mockNow` prop on five components
- kind: implicit-contract
- where: apps/web/app/[locale]/home-client.tsx:221-228, apps/web/components/date-pills.tsx:30, apps/web/components/date-pills.tsx:55, apps/web/components/mobile-filters.tsx:22, apps/web/components/mobile-filters.tsx:138, apps/web/components/date-range-picker.tsx:158, apps/web/components/date-range-picker.tsx:332-335, apps/web/components/concert-rail.tsx:38-44, apps/web/components/exhibition-rail.tsx:69, apps/web/components/time-section.tsx:265, apps/web/components/time-section.tsx:289, apps/web/lib/render-clock.tsx:31-62
- now: `?mockDate=` is parsed in `HomeClientInner` from the raw `useSearchParams()` (deliberately not the hydration-safe read: the dev server renders per request with the query) and passed as `mockNow` to `MobileFilters`, `DatePills`, `DateRangePicker`, `ConcertRail`, `ExhibitionRail` and `TimeSections` (42 `mockNow` references across 7 files). Each does `mockNow ?? clock`. Components that read `useNow()` directly never see it: `EventCard` (ended, "New", release badge, the today date cue in `formatTime`), `CollapsibleSection`'s sort, `HeroSummary`'s "updated ago" and `Footer`. So under `?mockDate=` the sections bucket by the mock clock while every card labels against the real one (inferred from reading). A new clock-reading component must remember to accept and forward the prop, and nothing tells it to.
- target shape: in `lib/render-clock.tsx`, add `RenderClockOverride({ now, children })`, which provides `{ now, live: true, read: () => now }`, and add `read(): Date` to `RenderClock` (the real provider's `read` is `() => new Date()`). `HomeClientInner` wraps its tree in `RenderClockOverride` when `validMockNow` is set. The five components `MobileFilters`, `DatePills`, `DateRangePicker`, `ExhibitionRail` and `TimeSections` drop the `mockNow` prop and call `useNow()`. `ConcertRail` keeps its own clock and its `mockNow` prop: moving it onto `useRenderClock()` would change the first client render and is not done (D10 in #69, see WEB-15). `DateRangePicker` takes `const clock = useRenderClock()` at the top of the component, and the effect that runs on open (333-335) calls `clock.read()` instead of `mockNow ?? new Date()`; SWC-06 step 1 then moves that reset into `openPicker`. `validMockNow` and `getEvents`' `mockDate` string keep coming from the raw `useSearchParams()`.
- steps:
  1. Add `RenderClockOverride` and `read()` with a test in `tests/lib/render-clock.test.tsx`.
  2. Wrap the home tree. `EventCard`, `CollapsibleSection`, `HeroSummary` and `Footer` now follow the mock, which is the fix.
  3. Remove `mockNow` from one component at a time, rewriting its unit tests to wrap in `RenderClockOverride`.
- pinned by: E2E-08, E2E-10, E2E-26, to add (the existing test2, test3 and test12-mobile only open pages with `?mockDate=` and never assert that card labels follow the mock clock), apps/web/tests/components/date-range-picker.test.tsx ("preset (from mockNow)"), apps/web/tests/components/mobile-filters.test.tsx, apps/web/tests/components/time-section.test.ts, apps/web/tests/concert-rail.test.tsx
- depends on: none
- size: ~35 lines removed / 8 files plus their tests
- risk: medium. Under `?mockDate=`, `EventCard`, `CollapsibleSection`, `HeroSummary` and `Footer` switch to the mock clock. That change exists only in development: `mockDate` is ignored when `NODE_ENV` is production (home-client.tsx:225-226), production never sets the override, and production output does not change, so it is not an output change that D10 in #69 rules out. Say so in the PR description.
- verdict: do

### SWC-04 Home markup: filter bar, empty states and analytics hooks out of the page component
- kind: component-decomposition
- where: apps/web/app/[locale]/home-client.tsx:112-114, apps/web/app/[locale]/home-client.tsx:242-265, apps/web/app/[locale]/home-client.tsx:502-518, apps/web/app/[locale]/home-client.tsx:537-586, apps/web/app/[locale]/home-client.tsx:589-620, apps/web/app/[locale]/home-client.tsx:658-786
- now: the JSX is 290 lines with a five-way ternary for the result area (`events.length > 0`, `loading`, `fetchError`, `search` with `concerts.length === 0`, browse). The three browse recovery chips (745-782) are one button written three times with a different `action`, `date` and label key. The sticky-engagement analytics (module flag, two refs, an observer effect and `maybeFireStickyEngaged`) and the scroll-depth effect sit between the state and the handlers, so a reader of the data flow has to skip them.
- target shape, all under `apps/web/app/[locale]/_home/`:
  - `home-filter-bar.tsx`: `HomeFilterBar({ filters, count, onApply, sentinelRef })` renders the sticky strip, mobile and desktop.
  - `loading-overlay.tsx`: `LoadingOverlay({ label })`.
  - `home-empty-state.tsx`: `HomeEmptyState({ state, onApply, onClearSearch, onRetry })` with `state: { kind: "error" } | { kind: "noMatch", term: string, canWiden: boolean } | { kind: "nothing" }`, and `BROWSE_RECOVERY = [{ action: "weekend_all", date: "weekend", labelKey: "chipWeekend" }, ...] as const` mapped to one button.
  - `use-sticky-engaged.ts`: `useStickyEngaged(): { sentinelRef, markEngaged(): void }`.
  - `use-scroll-depth.ts`: `useScrollDepth(label: string, category: string, resetKey: string)`.
  - A pure `resultState(events, loading, fetchError, search, concerts)` picks the branch.
- steps:
  1. Move `useStickyEngaged` and `useScrollDepth` out unchanged.
  2. Extract `LoadingOverlay` and `HomeFilterBar`.
  3. Extract `HomeEmptyState` with the chip table. Each chip calls `onApply` once (SWC-01).
- pinned by: apps/web/tests/home-page.test.tsx ("loading state", "shows 'Nothing here yet'", "keeps the browse empty state when there is no search", the scroll_depth F8 case), E2E-02, E2E-03, E2E-04, to add (test3 does not test the empty, error or loading states)
- depends on: SWC-01, SWC-02
- size: ~300 lines moved, ~60 removed / 6 files
- risk: low. Markup moves. Keep the `role="status"` and text strings exactly.
- verdict: do. After SWC-01 to SWC-04, `home-client.tsx` is composition only (~150 lines).

### SWC-05 The concert rail's selection is computed twice
- kind: misplaced-logic
- where: apps/web/app/[locale]/home-client.tsx:165-173, apps/web/components/concert-rail.tsx:43-56
- now: the home page re-derives which concerts the rail shows, so it can keep them out of the exhibition rail. It repeats `dedupConcerts` plus `fillRailQuota(... CONCERT_RAIL_MAX)` but spells the headliner source as the literal `"sportshub"` where the rail uses `HEADLINER_SOURCE`, and it skips the rail's freshness filter. The comment says both "call the same pure functions", but the composition is written twice and has already drifted.
- target shape: `selectConcertRail(events: Event[], clock: Date | null): Event[]` in `apps/web/lib/concert-rail-rank.ts` (freshness filter, dedup, quota). `ConcertRail` calls it with its clock. `HomeClientInner` calls it with `null`, which reproduces today's home behavior exactly.
- steps:
  1. Add `selectConcertRail` with a test in `tests/lib/concert-rail-rank.test.ts`.
  2. Call it from both sites.
- pinned by: apps/web/tests/concert-rail.test.tsx, apps/web/tests/lib/concert-rail-rank.test.ts, apps/web/tests/home-page.test.tsx (headline count suite)
- depends on: none
- size: ~15 lines removed / 3 files
- risk: low. Pure move. The literal and the constant are the same value today.
- verdict: do

### SWC-06 DateRangePicker: reset on open in the handler, not in three effects
- kind: component-decomposition
- where: apps/web/components/date-range-picker.tsx:198-245, apps/web/components/date-range-picker.tsx:247-305, apps/web/components/date-range-picker.tsx:321-351, apps/web/components/date-range-picker.tsx:451-469, apps/web/components/date-range-picker.tsx:510-512
- now: 629 lines, 107 branches, 26 hooks. Opening the popover sets `open`, renders once with a stale draft, then three effects copy `value` into `draft` (243-245), the clock into `clockNow` (333-335), and the month and hover into `viewMonth`/`hoverIso` (346-351). The third re-runs after the second changes `todayIso`, so one click costs three renders. `mounted` (203, 208) gates the portal, but `open` cannot be true before mount. Enter is handled on `document` (288-297), so `enterApplyRef` plus an every-render effect (461-469) exist only to give that listener fresh state. The 640 px breakpoint is read with `matchMedia` here, `window.innerWidth < 640` in `search-bar.tsx:156-158`, and again in `home-client.tsx:78-81`.
- target shape:
  - `openPicker()` does the resets in the event handler: `setDraft(value)`, `setClockNow(clock.read())`, `setViewMonth(monthOf(value.from ?? sgtDayOf(now)))`, `setHoverIso(null)`, then `setOpen(true)`. Delete effects 243-245, 333-335 and 346-351.
  - Delete `mounted`.
  - Move Enter into the dialog's own `onKeyDown`. Focus is moved into the dialog and trapped there, so every Enter that matters fires on it and the handler sees current state. Delete `enterApplyRef` and effect 461-469.
  - `apps/web/lib/hooks/use-media-query.ts`: `useMediaQuery(query: string): boolean` on `useSyncExternalStore` (server snapshot false), plus `SM_MIN_PX = 640` and `isSmViewport()` in `apps/web/lib/breakpoints.ts` for the two imperative readers.
  - `apps/web/lib/hooks/use-anchored-position.ts`: `useAnchoredPosition(triggerRef, enabled: boolean, width: number): { top: number, left: number } | null` for effect 219-241.
  - The Tab trap goes to `useFocusTrap` from WEB-17. The outside-pointer rule stays in the component.
- steps:
  1. Move the three resets into `openPicker`. Keep the toggle semantics of the trigger.
  2. Delete `mounted`.
  3. Move Enter to the dialog `onKeyDown` and delete `enterApplyRef`.
  4. Extract `useMediaQuery` and `useAnchoredPosition`.
- pinned by: apps/web/tests/components/date-range-picker.test.tsx (focus FE-1, Apply/Cancel/Clear, Enter fast-commit, review F11 clock refresh on open), apps/web/e2e/test12-home-date-range.spec.ts, apps/web/e2e/test12-mobile-home-date-range.spec.ts, apps/web/e2e/test9-exhibitions-popover.spec.ts (none of the three presses Tab or Enter). Keyboard and focus: E2E-18, to add. A value changed while closed: E2E-19, to add. Add one unit test that `value` changing while closed is the draft on the next open.
- depends on: WEB-17 (focus trap hook), SWC-03 (`clock.read()`)
- size: ~45 lines removed / 4 files
- risk: medium. Keyboard and focus order are user-visible and covered mostly by e2e (E2E-18, to add). Escape and outside-click close without `{prefix}_cancel` while the Cancel button fires it. That asymmetry is existing behavior and should stay unless the owner decides otherwise.
- verdict: do

### SWC-07 DateRangePicker: calendar and draft rules as pure functions in `lib/`
- kind: misplaced-logic
- where: apps/web/components/date-range-picker.tsx:13-31, apps/web/components/date-range-picker.tsx:38-130, apps/web/components/date-range-picker.tsx:338-340, apps/web/components/date-range-picker.tsx:384-427, apps/web/components/date-range-picker.tsx:636-650, apps/web/components/date-range-picker.tsx:693-735
- now: the component file holds a URL parser (`parseRangeParams`), the `DateRange` type, nine date helpers, the tap-to-select rule (`onDayClick`, four branches), the bounds and validity rules, the band and endpoint rules inside the day-cell map, and a six-branch preview ternary. `home-client.tsx`, `exhibitions-client.tsx`, `concerts-client.tsx` and `mobile-filters.tsx` import a 781-line client component to get a parser and a type. `!!(r.from || r.to)` is spelled at 9 sites (home-client 203, 296, 352, 474, date-range-picker 398, mobile-filters 133, exhibitions-client 165, 306, concerts-client 236). The draft rules can only be tested by clicking day cells in jsdom. `orderValid` is always true for drafts the picker builds, so the `errInvalidRange` branch is reachable only through an unparsed `value`.
- target shape:
  - `apps/web/lib/date-range.ts`: `DateRange`, `parseRangeParams`, `isRangeActive(r: DateRange): boolean`. `components/date-range-picker` re-exports them for one release, then callers import from `lib`. The validation rule of `parseRangeParams` follows SWL-10's `parseDayRange`. This finding adds only: move the one-line wrapper left after SWL-10, `DateRange` and `isRangeActive` here.
  - `apps/web/lib/range-calendar.ts`, pure: `addDaysIso(iso, n)`, `nightCount(from, to)`, `monthOf(iso)`, `addMonths(ym, n)`, `buildMonthGrid(ym): (string | null)[]`, `rangePresets(todayIso): Preset[]`, `rangeBounds(todayIso, { disablePast, maxAheadDays }): { min: string, max?: string }`, `nextDraft(draft: DateRange, tapped: string): DateRange`, `draftStatus(draft, bounds): "ok" | "inverted" | "outOfBounds"`, `draftPreview(draft): { kind: "pick" } | { kind: "from", from } | { kind: "until", to } | { kind: "sameDay", day } | { kind: "span", from, to, nights }`, `dayCell(iso, draft, hoverIso, bounds, todayIso): { endpoint: boolean, inBand: boolean, bandStart: boolean, bandEnd: boolean, disabled: boolean, today: boolean }`.
  - The component keeps state and markup. Each branch above becomes a unit test without a DOM.
- steps:
  1. Move `DateRange`, `parseRangeParams` and `isRangeActive` to `lib/date-range.ts` and re-export. Replace the 9 spellings.
  2. Move the date helpers and `rangePresets` unchanged, with tests.
  3. Extract `nextDraft`, `draftStatus`, `draftPreview` and `dayCell` with tests that copy the review cases (F13 to-only draft, F15 one bounds predicate).
- pinned by: apps/web/tests/components/date-range-picker.test.tsx, apps/web/tests/home-page.test.tsx (F1, F9 parsing), apps/web/tests/exhibitions-page.test.tsx ("?from=/?to= validation")
- depends on: SWL-10 (`parseDayRange`, P3). SWC-19 later folds the SGT helpers into one module.
- size: ~200 lines moved out of the component, ~10 removed / 7 files
- risk: low. Pure moves with new tests.
- verdict: do

### SWC-08 DateRangePicker: split the markup into five children
- kind: component-decomposition
- where: apps/web/components/date-range-picker.tsx:471-508, apps/web/components/date-range-picker.tsx:570-599, apps/web/components/date-range-picker.tsx:606-689, apps/web/components/date-range-picker.tsx:692-736, apps/web/components/date-range-picker.tsx:746-774
- now: one 297-line return renders the trigger, presets, month header, weekday row, day grid, preview and footer, with the band logic computed inline per cell. Changing the calendar means scrolling past the trigger skin and the preview copy.
- target shape: `apps/web/components/date-range-picker/` with `index.tsx` (the `DateRangePicker` state, open and close, portal), `picker-trigger.tsx` `PickerTrigger({ value, count, variant, open, onClick, t })`, `preset-chips.tsx` `PresetChips({ presets, active, onPick })`, `range-calendar.tsx` `RangeCalendar({ viewMonth, onViewMonth, draft, hoverIso, onHover, onDay, bounds, todayIso, locale })`, `range-preview.tsx` `RangePreview({ status, preview, bounds, t })`, `picker-footer.tsx` `PickerFooter({ canClear, canApply, onClear, onCancel, onApply, t })`. The import path `@/components/date-range-picker` stays valid through `index.tsx`.
- steps:
  1. Turn the file into `components/date-range-picker/index.tsx` with no other change.
  2. Extract `RangeCalendar` on top of `dayCell` from SWC-07.
  3. Extract the trigger, presets, preview and footer one at a time.
- pinned by: apps/web/tests/components/date-range-picker.test.tsx, the three e2e specs in SWC-06 and E2E-18 (to add)
- depends on: SWC-06, SWC-07
- size: ~300 lines moved / 6 files
- risk: low. The `data-day-cell` and `data-date-range-popover` attributes and every `aria-*` must move unchanged.
- verdict: do

### SWC-09 DateRangePicker surfaces as a typed table, not a free-string namespace
- kind: weak-type
- where: apps/web/components/date-range-picker.tsx:156-157, apps/web/components/date-range-picker.tsx:190-195, apps/web/app/[locale]/home-client.tsx:569-580, apps/web/components/mobile-filters.tsx:177-187, apps/web/app/[locale]/concerts/concerts-client.tsx:267-276, apps/web/app/[locale]/exhibitions/visit-date-picker.tsx:24-41
- now: `i18nNamespace: string` is cast to a loose `t` (190-195), so a typo in a namespace or key compiles. `analyticsPrefix` is a free string. Three surfaces exist, each a fixed bundle of namespace, prefix, bounds, trigger skin and presets. The home bundle is written twice, in `home-client.tsx` and `mobile-filters.tsx`, and the two copies differ only in `count`. Exhibitions wraps its bundle in a 41-line `VisitDatePicker`.
- target shape: `apps/web/components/date-range-picker/surfaces.ts`: `RANGE_PICKER_SURFACES = { home: { namespace: "dateRange", analyticsPrefix: "date_range", maxAheadDays: 30, trigger: "pill" }, concerts: { namespace: "concerts.datePicker", analyticsPrefix: "concerts_date", maxAheadDays: 180, trigger: "chip" }, exhibitions: { namespace: "exhibitions.visitDate", analyticsPrefix: "visit_date", maxAheadDays: 30, trigger: "chip" } } as const`, all with `disablePast: true`. `DateRangePicker({ surface: keyof typeof RANGE_PICKER_SURFACES, value, onChange, count, presets? })`. The table holds no `presets` flag: the preset area is composed in, not switched on. The optional `presets` is a slot `(p: { presets: Preset[], active: string | null, pick: (preset: Preset) => void }) => ReactNode`, rendered where the popover's preset area is today, inside the same wrapper. The exhibitions page passes `(p) => <PresetChips presets={p.presets} active={p.active} onPick={p.pick} />` (SWC-08's subcomponent); home and concerts pass nothing. The one `t` cast stays, but only checked namespaces reach it. Delete `VisitDatePicker` and its `VisitRange` alias.
- steps:
  1. Add the table and a `surface` prop that fills the existing props.
  2. Migrate the four call sites; the exhibitions page passes the `presets` slot. Delete `VisitDatePicker`.
  3. Remove the old per-knob props (`showPresets` included).
- pinned by: apps/web/tests/components/date-range-picker.test.tsx ("renders the namespace-driven trigger", prefixed analytics), apps/web/tests/exhibitions-page.test.tsx, apps/web/e2e/test9-exhibitions-popover.spec.ts, apps/web/e2e/test13-concerts.spec.ts
- depends on: SWC-08
- size: ~50 lines removed / 6 files
- risk: low. Analytics names and copy keys are copied verbatim.
- verdict: maybe. It removes one duplicated config and one cast, but the knobs work today.

### SWC-10 EventCard: one open-panel state, the navigation guard written once, no dead memoisation
- kind: implicit-contract
- where: apps/web/components/event-card.tsx:22-24, apps/web/components/event-card.tsx:96-100, apps/web/components/event-card.tsx:137-142, apps/web/components/event-card.tsx:202-350, apps/web/components/event-card.tsx:723-762, apps/web/components/report-modal.tsx:214-220
- now: three booleans (`reportOpen`, `calendarOpen`, `overflowOpen`) model one fact, which panel is open. Moving from the sheet to the report is two calls (`openReport(e); closeOverflow()`) whose order matters for focus. The whole card is an `<a>` and the report modal and overflow sheet render inside it (723-746), so every handler must call `e.preventDefault(); e.stopPropagation()` or the click opens the event's site. That pair is written 9 times in this file and once more at the root of `ReportModal`. Nothing enforces it, and a new button that forgets it navigates away. The 8 `useCallback` wrappers protect nothing: they feed DOM buttons and the unmemoised `OverflowSheet`, which receives fresh inline arrows anyway (729-744). Hooks 21.
- target shape:
  - `type CardPanel = null | "calendar" | "overflow" | "report"` with one `useState<CardPanel>(null)`. Opening the report from the sheet is `setPanel("report")`.
  - This finding does not move the two panels: they stay where the fixes for #290 and #291 put them. The propagation guards on the `ReportModal` root and in `OverflowSheet` (event-card.tsx:96-100, 105, 137-142, report-modal.tsx:214-220) stay as those fixes leave them.
  - `cardAction(fn: () => void): (e: React.MouseEvent) => void` in the card file does the prevent-and-stop once. The seven handlers `EventCard` hands to buttons (the ones passed to `OverflowSheet` included) all use it, so the contract is in one place.
  - Plain functions instead of the 8 `useCallback` wrappers.
- steps:
  1. Replace the three booleans with `CardPanel`.
  2. Add `cardAction` and route the in-link buttons through it.
  3. Drop the `useCallback` wrappers.
- pinned by: apps/web/tests/event-card.test.tsx (href gating, badges, ended), E2E-13 (report modal), E2E-14 (overflow sheet), E2E-15 (calendar and share), E2E-16 (save), to add. The existing test3 report step never submits or checks that the modal closed, and no spec opens the overflow sheet. Add a unit test that clicking Save, Share and the calendar items does not follow the card link, that report-from-sheet leaves only the report open, and that the report modal and the overflow sheet render where the fixes for #290 and #291 put them (the fix direction is a portal that moves them out of the card's `<a>`, so the assertion is `!link.contains(dialog)`), which holds their place when SWC-11 extracts `overflow-sheet.tsx`.
- depends on: WEB-17 (`useFocusTrap` replaces the sheet trap at 309-342). #290 and #291 (fix first). They change where the report modal and the overflow sheet render and how they handle clicks (event-card.tsx:92-105, 723-761, report-modal.tsx:214-220): on a sold-out card the modal covers only the card, and a middle click on a panel opens the event link. This finding merges the state of those two panels and the code that stops navigation; the fixes land on fix/290 and fix/291 branches and merge into the integration branch before this finding. This finding changes no behavior
- size: ~30 lines removed / 1 file (event-card.tsx), plus tests
- risk: medium. Focus order between the sheet closing and the modal opening must stay (sheet cleanup focuses the trigger, the modal captures it as the return target). This finding does not move the two panels: moving them in a refactor would change existing output (D10 in #69). The two defects that come from the panels sitting inside the `<a>` are #290 (on a sold-out card the modal covers only the card) and #291 (a middle click on a panel opens the event link), and their fixes handle them.
- verdict: do

### SWC-11 EventCard: pure view model and four child components
- kind: component-decomposition
- where: apps/web/components/event-card.tsx:352-448, apps/web/components/event-card.tsx:453-504, apps/web/components/event-card.tsx:544-585, apps/web/components/event-card.tsx:590-720
- now: 592 lines, 63 branches. The image badge is four `&&` blocks (482-503) whose exclusivity relies on repeating `!ended`, `!dimmed` and `!saleBadge` in each. The venue line is an IIFE inside JSX (544-562). Mobile and desktop actions are two hand-written button rows with five inline SVGs. The desktop calendar button's `aria-label="Add to Calendar"` (658) is the one untranslated label in the card. Testing the badge priority needs a full render with translations.
- target shape:
  - `apps/web/lib/event-card-view.ts`, pure: `cardBadge(event, now: Date, markEnded: boolean): { kind: "ended" } | { kind: "soldOut" } | { kind: "sale", badge: "opening-soon" | "just-on-sale" | "on-sale" } | { kind: "new" } | null`, `venueLine(event): { kind: "venue", name: string } | { kind: "source", name: string }`, `categoryChips(event): { id: string, icon?: string, label: string }[]`. No price: the card's `priceText` stays in the component unchanged. Unifying the price decision would change the text on some cards and is not done (D10 in #69, see WEB-18).
  - `apps/web/components/event-card/` with `index.tsx` (`EventCard`), `event-card-image.tsx` `EventCardImage({ event, badge, dimmed, priority, imageLoader })`, `event-card-actions.tsx` `EventCardActions({ saved, panel, onSave, onShare, onReport, onToggleCalendar, onCalendar, onOpenSheet })` with the mobile row, the desktop row and `CalendarMenu`, `overflow-sheet.tsx`, and `icons.tsx` (bookmark, flag, calendar, share, more).
  - `EventCardActions` carries the hard-coded calendar `aria-label` at line 658 over unchanged. Translating it through `eventCard` messages would make a screen reader on /zh hear the button's name in Chinese instead of English, which would change existing output and is not done (D10 in #69).
- steps:
  1. Add `event-card-view.ts` with tests for each badge tier and each venue branch. Render from it.
  2. Turn the file into `components/event-card/index.tsx`, then extract `icons.tsx` and `overflow-sheet.tsx`.
  3. Extract `EventCardImage` and `EventCardActions`.
- pinned by: apps/web/tests/event-card.test.tsx, apps/web/tests/components/event-card.test.ts (exercises `formatTime` and `isNew` in `lib/event-utils.ts`), E2E-08 (card anatomy), E2E-15, E2E-16, to add. No card snapshot exists (`tests/components/__snapshots__` holds only `json-ld.test.ts.snap`).
- depends on: SWC-10
- size: ~420 lines moved, ~40 removed / 7 files
- risk: low. No behavior change. The badge order is pinned by "prefers Ended over Sold out" and "lets a confirmed sold-out win over a release badge".
- verdict: do

### SWC-12 `EventCard` and `ConcertCard` each write the image http check
- kind: parallel-implementation
- where: apps/web/components/event-card.tsx:454, apps/web/components/concert-card.tsx:67, apps/web/components/exhibition-card.tsx:84, apps/web/components/exhibition-card.tsx:139, apps/web/lib/url-utils.ts
- now: `EventCard` (event-card.tsx:454) and `ConcertCard` (concert-card.tsx:67) each write the same condition, `event.image_url && event.image_url.startsWith("http")`, to decide whether to render the image. Both `ExhibitionCard` variants (exhibition-card.tsx:84, 139) accept any non-empty `image_url`. The three cards' links differ too: `EventCard` gates `source_url` and `ticket_url` with `httpUrlOrNull` (M7), while `ConcertCard` and both `ExhibitionCard` variants render `href={event.source_url || event.ticket_url || "#"}` raw. React 19 replaces a `javascript:` href with a throwing stub and browsers block top-level `data:` navigation, so nothing executes today (verified in B29b, not a defect).
- target shape: add `eventImageUrl(event): string | null` to `apps/web/lib/url-utils.ts`, returning `image_url` when it starts with `"http"` and null otherwise, which is the two cards' condition today. `EventCard` and `ConcertCard` call it. `ExhibitionCard`'s image and all three cards' links stay as they are: an http(s) gate on the `ConcertCard` and `ExhibitionCard` links would turn a non-http(s) link into `"#"`, and accepting only http images in `ExhibitionCard` would stop it showing a non-http image; both change existing output and are not done (D10 in #69).
- steps:
  1. Add `eventImageUrl` with unit tests (http, https, non-http, empty string, null).
  2. Move `EventCard` and `ConcertCard` onto `eventImageUrl`; the existing card tests stay as they are and keep passing.
- pinned by: apps/web/tests/event-card.test.tsx, apps/web/tests/concert-card.test.tsx
- depends on: none
- size: 2 duplicated conditions removed, ~5 lines added / 3 files
- risk: low. The condition moves unchanged, so whether either card renders its image does not change.
- verdict: maybe. The duplication is one line in two places.

### SWC-13 Both list pages copy URL params into state
- kind: parallel-implementation
- where: apps/web/app/[locale]/concerts/concerts-client.tsx:85-93, apps/web/app/[locale]/concerts/concerts-client.tsx:176-193, apps/web/app/[locale]/exhibitions/exhibitions-client.tsx:86-107, apps/web/app/[locale]/exhibitions/exhibitions-client.tsx:125-133
- now: `/concerts` (90-92) and `/exhibitions` both parse `?from=`/`?to=` with `parseRangeParams`. The `/concerts` call is the fix for #99 (PR #199). Both pages keep `filter` and the range in `useUrlState` (`lib/url-state.ts`, the fix for #241, PR #249: seeded once from the URL after hydration, the page's own after that), and each setter writes back with its own `replaceSearchParams` call, while `search` on the same pages is read from `useRenderSearchParams()` on every render. Two patterns for the same job on one page, and the "state plus URL write-back" pair is written four times across the two pages.
- target shape: `useUrlParam<T>(key: string, parse: (raw: string | null) => T): [T, (next: T | null) => void]` and `useUrlRange(): [DateRange, (r: DateRange) => void]` in `apps/web/lib/url-state.ts`, next to `useUrlState`. Both are built on `useUrlState` (the seed and "a write before the seed wins" stay as they are), and the setter sets state and calls `replaceSearchParams`. Each page replaces its two state-and-setter pairs (`filter` and the range), four in all. Analytics stay in the page setters.
- steps:
  1. Add `useUrlParam` and `useUrlRange`, with tests in `tests/lib/url-state-read.test.tsx`.
  2. Migrate both pages.
- pinned by: apps/web/tests/concerts-client-url.test.tsx (including the malformed `?from=`/`?to=` cases #99 added), apps/web/tests/exhibitions-page.test.tsx ("?from=/?to= validation", "URL writes on a prerendered page"), apps/web/tests/lib/url-state-read.test.tsx, apps/web/e2e/test13-concerts.spec.ts (including "malformed ?from=/?to= are ignored, not fatal"), apps/web/e2e/test9-exhibitions-popover.spec.ts, apps/web/e2e/test14-prerender-hydration.spec.ts (`/concerts` and `/exhibitions` opened with a query)
- depends on: SWC-07 (`parseRangeParams` in `lib/date-range.ts`)
- size: ~20 lines removed / 4 files
- risk: low. The value stays in `useUrlState`'s state instead of being read from the URL on every render, so the static `useSearchParams` test mock keeps working.
- verdict: maybe (URL hook). The parse is fixed by #99 (PR #199), and the hydration-safe read by #241 (PR #249).

### SWC-14 Exhibition filters: predicates written twice, keys three times
- kind: misplaced-logic
- where: apps/web/app/[locale]/exhibitions/exhibitions-client.tsx:26-34, apps/web/app/[locale]/exhibitions/exhibitions-client.tsx:112-123, apps/web/app/[locale]/exhibitions/exhibitions-client.tsx:161-213, apps/web/app/[locale]/exhibitions/exhibition-filters.tsx:5, apps/web/app/[locale]/exhibitions/exhibition-filters.tsx:15
- now: the five chip predicates are written once in `counts` (114-121) and again in the `filtered` switch (187-196). A sixth chip needs edits in both, plus `FilterKey`, `KEYS` and `ALL_FILTER_KEYS`, which spell the same five keys in three places. The visit window in milliseconds is computed twice (166-167 and 206-211). Concerts solved the same shape in `lib/concert-filters.ts` (`CONCERT_FILTER_KEYS as const`, `matchesConcertFilter`, `applyConcertScope`, `concertFilterCounts`), so the two pages now have different structures for one idea.
- target shape: `apps/web/lib/exhibition-filters.ts`: `EXHIBITION_FILTER_KEYS = ["open", "free", "family", "indoor", "outdoor"] as const`, `type ExhibitionFilterKey`, `parseExhibitionFilter(raw)`, `matchesExhibitionFilter(e, key, now): boolean` (one table `Record<ExhibitionFilterKey, (e, now) => boolean>`), `exhibitionFilterCounts(events, now)`, `visitWindowMs(range: DateRange): { from: number, to: number }`, `overlapsVisit(e, window)`, `matchesExhibitionSearch(e, q)`. The client keeps `showLastChance` and `showRecentlyEnded` as two lines over `visitWindowMs`. The sparse-type grouping moves with WEB-07.
- steps:
  1. Add the module with tests copied from `exhibitions-page.test.tsx` filter cases.
  2. Make `counts` and `filtered` call it. Import the keys into `exhibition-filters.tsx`.
- pinned by: apps/web/tests/exhibitions-page.test.tsx, apps/web/e2e/test8-exhibitions.spec.ts, E2E-21 (mobile filter select, to add; test4-mobile-exhibitions only measures its size)
- depends on: WEB-05 (chip component), WEB-07 (`groupByExhibitionType`)
- size: ~40 lines removed / 4 files
- risk: low. Note for the owner, no change proposed: exhibition chip counts cover the whole set, while concert chip counts were made scope-aware ("every chip label is a promise").
- verdict: do

### SWC-15 FeedbackForm: the attachment size filter lives in the component, previews never revoked on unmount, list keyed by index
- kind: other
- where: apps/web/app/[locale]/feedback/feedback-form.tsx:20-61, apps/web/app/[locale]/feedback/feedback-form.tsx:236-237, apps/web/app/[locale]/contact/contact-form.tsx:57-59
- now: `addFiles` (29-52) collects the names of oversized files in `tooLarge` and calls `setErrorMsg` once after the loop, naming every skipped file (the fix for #100, PR #200). `errorMsg` holds both attachment errors and send errors, next to a `status` that can also be `"error"`. The page has one message slot (270), and the last write wins: submit clears it (67), adding files sets it to "too large" or clears it (42-50, so adding a valid file also clears a send failure), and a failed send sets it to `errorBody` (89). Object URLs are revoked on remove but never on unmount or success. The file list is keyed by index, so removing the first file re-keys the rest. `ContactForm` has the same `status` plus `errorMsg` pair and a dead `t("errorBody") ?? "..."` fallback, since `t` returns a string.
- target shape: pure `partitionAttachments(files: File[], maxBytes: number): { accepted: File[], rejected: File[] }`, replacing the loop in `addFiles`; `addFiles` still writes `errorMsg` from `rejected`. `errorMsg` stays one state: split into `fileError` and `sendError`, the page would only keep showing the last-written message if each of the three writers cleared the other state, so the two would never hold a value at the same time. That is still one slot with extra clearing rules to remember, so it is not split. Revoke previews in an unmount effect. Key list items by an increasing id assigned when the file is added (the same file can be dropped in twice, so `file.name + file.lastModified` can repeat). Leave the dead fallback in `ContactForm` in place (dead code, frozen, P8 decides).
- steps:
  1. Add `partitionAttachments` with unit tests and replace the loop in `addFiles`.
  2. Revoke on unmount, fix the keys. The message line and the submit button's `disabled` condition stay as they are.
- pinned by: apps/web/tests/feedback-form.test.tsx (the "file too large" cases #100 added), apps/web/tests/api-feedback.test.ts (route only), apps/web/tests/contact-form.test.tsx. E2E-27, to add.
- depends on: none
- size: ~10 lines changed, ~10 added / 1 file (feedback-form.tsx), plus tests
- risk: low
- verdict: maybe. The #100 defect is fixed (PR #200). What remains is the pure attachment filter, the unmount revoke and the list keys, all small tidy-ups.

### SWC-16 ReportModal: the `open` prop is always true
- kind: other
- where: apps/web/components/event-card.tsx:723, apps/web/components/report-modal.tsx:54-77, apps/web/components/report-modal.tsx:93-155, apps/web/components/report-modal.tsx:202, apps/web/components/report-modal.tsx:389-398
- now: the only caller mounts the modal as `{reportOpen && <ReportModal open={reportOpen} ... />}`, so `open` is true for the whole life of the component. The reset effect (70-77) re-sets values the `useState` initialisers already hold, and four `if (!open) return` guards plus `if (!open) return null` never fire. 348 lines and 13 hooks for a form with three pieces of state. The `<style>` block injects `fadeIn` and `slideUp` keyframes on every open, while the picker's keyframes live in `globals.css`.
- target shape: drop the `open` prop, the reset effect and the guards. Extract `useBodyScrollLock()` to `apps/web/lib/hooks/use-body-scroll-lock.ts`. Pure `buildReportPayload(event, issues, details)` for the request body. Move the keyframes to `app/globals.css`. The trap goes to WEB-17's hook, and `computeTrapTarget` moves with it.
- steps:
  1. Delete `open`, the reset effect and the guards.
  2. Extract `useBodyScrollLock` and `buildReportPayload`, with a payload test.
  3. Move the keyframes.
- pinned by: apps/web/tests/report-modal-trap.test.tsx (the rendered focus trap, and a successful submit's request body), apps/web/tests/api-report-event.test.ts (payload shape on the server side), E2E-13, to add (the test3 report step never submits or checks that the modal closed). Add a render test for a failed submit before step 1.
- depends on: WEB-17, SWC-10
- size: ~35 lines removed / 4 files
- risk: low
- verdict: P8 decides step 1 (the `open` prop, the reset effect and the guards are dead code). Steps 2 and 3 change live code, are optional, and are done in #161, not here.

### SWC-17 SearchBar: a production-dead callback path and a URL rule buried in a hook
- kind: flag-argument
- where: apps/web/components/nav.tsx:14-23, apps/web/components/nav.tsx:121, apps/web/components/nav.tsx:153, apps/web/components/search-bar.tsx:9-16, apps/web/components/search-bar.tsx:30-92, apps/web/components/search-bar.tsx:105-138, apps/web/components/search-bar.tsx:149-175, apps/web/components/search-bar.tsx:288-294, apps/web/components/search-bar.tsx:345-350
- now: `Nav` accepts `onSearch` and `initialSearch`, `SearchBar` accepts `onSearch` and `initialValue`, and `SearchBar` switches its URL-sync effect and its `emit` on whether `onSearch` exists. The only production caller is `<Nav />` in `app/[locale]/layout.tsx:131`, so the callback branch runs only in `tests/home-page.test.tsx:2572` and `:2587`. The route decision (in place on `SELF_FILTERING_ROUTES`, else locale home, shallow or router) is a 30-line `useCallback` that can only be tested by rendering. The debounce body is written twice (115-120 and 130-135). "Collapse the mobile overlay and clear when empty" is written three times. The `/` shortcut effect re-subscribes on every keystroke because `value` is in its deps.
- target shape: delete `onSearch` and `initialSearch` from `Nav`, and `onSearch` and `initialValue` from `SearchBar`. `apps/web/lib/search-route.ts`: `searchHref(pathname: string, currentQuery: string, next: string): { href: string, inPlace: boolean }`, pure. `applyRouteSearch` becomes `const { href, inPlace } = searchHref(...)` followed by `replaceState` or `router.replace`. One `scheduleEmit(next: string)` for change and composition end. One `collapseMobile()`. The `/` shortcut handler reads `value`, `isExpanded` and `emit` through a ref, so the keydown listener subscribes once. `urlSearch` keeps its read through `useRenderSearchParams()` (the fix for #241): the input is empty on the hydrating render and the URL-sync effect fills it on the next, and once `initialValue` is gone `useState` starts from that `urlSearch`.
- steps:
  1. Rewrite the two `Nav onSearch` tests to assert the URL instead, then delete the props.
  2. Extract `searchHref` and move the `search-bar.test.tsx` routing cases to pure tests (keep one render test per branch).
  3. Merge the debounce and collapse copies. The `/` shortcut handler reads `value`, `isExpanded` and `emit` through a ref, so the keydown listener subscribes once.
- pinned by: apps/web/tests/components/search-bar.test.tsx, apps/web/tests/home-page.test.tsx (Nav search cases), apps/web/tests/components/nav-prerender.test.tsx, E2E-05, E2E-06, E2E-07, to add (the test3 search steps never assert the URL)
- depends on: none
- size: ~45 lines removed / 4 files
- risk: low
- verdict: P8 decides step 1 (`onSearch` and `initialValue` are a path production never reaches). Steps 2 and 3 (`searchHref`, merging the debounce and collapse copies, the shortcut subscribing once) change live code, are optional, and are done in #162, not here.

### SWC-18 `dateFilter` is a bare string through four layers
- kind: weak-type
- where: apps/web/components/event-card.tsx:180, apps/web/components/event-grid.tsx:11, apps/web/components/time-section.tsx:29, apps/web/components/time-section.tsx:158, apps/web/components/time-section.tsx:222, apps/web/components/time-section.tsx:264, apps/web/components/time-section.tsx:279, apps/web/components/time-section.tsx:291-296, apps/web/components/exhibition-rail.tsx:58
- now: `TimeSections`, `CollapsibleSection`, `EventGrid` and `EventCard` type `dateFilter?: string` and pass it through unchanged to `formatTime`. `isMultiDay` is five string compares. `ExhibitionRail` already types the same value as `DateFilter | "range"`. `rangeStartKey` is meaningful only when `dateFilter === "range"`, and nothing ties the two.
- target shape: `export type DateView = DateFilter | "range"` in `packages/types/src/event.ts` next to `DateFilter`. SWL-18 later moves `DateFilter` and `DateView` together to `packages/supabase-client/src/filters.ts`. Every prop above takes `DateView`. `TimeSections` takes `view: { kind: "preset", date: DateFilter } | { kind: "range", startKey: string }`, which is `DateSelection` from SWC-01 resolved to a start day. `isMultiDay` becomes `view.kind === "range" || MULTI_DAY_PRESETS.has(view.date)`. `formatTime`'s own parameter type belongs to the `lib/` slice.
- steps:
  1. Add `DateView` and retype the props. `tsc` finds every caller.
  2. Fold `dateFilter` plus `rangeStartKey` into `view` on `TimeSections`.
- pinned by: apps/web/tests/components/time-section.test.ts, apps/web/tests/home-page.test.tsx ("TimeSections", "custom range (issue #45)")
- depends on: none for step 1. Step 2 depends on SWC-01 (P5 5a), so step 2 comes after 5a.
- size: ~0 net / 6 files
- risk: low. Types only for step 1.
- verdict: do (step 1). maybe (step 2).

### SWC-19 SGT calendar arithmetic lives in three component files with three techniques
- kind: module-layout
- where: apps/web/components/time-section.tsx:165-254, apps/web/components/date-pills.tsx:10-24, apps/web/components/date-range-picker.tsx:38-130
- now: `getDateLabels` finds the SGT weekday by re-parsing `toLocaleString(... "Asia/Singapore")` into a local `Date`. `formatDateLabel` does the same for today and tomorrow. `getSGTDateKey` and `getRangeStartDateKey` use `toLocaleDateString("en-CA", ...)` and local `setDate`. The picker does UTC-midnight ISO arithmetic. All three answer "what SGT day is it, and what are this weekend and this week", and `getRangeStartDateKey` is exported from a component for tests.
- target shape: `apps/web/lib/sgt-calendar.ts` on top of `sgtDayOf` from `@sg-today/types`: `todayIso(now)`, `addDaysIso(iso, n)`, `weekdayOf(iso): 0-6`, `isWeekendIso(iso)`, `weekendStartIso(todayIso)`, `weekStartIso(todayIso, which: "this" | "next")`. `time-section.tsx`, `date-pills.tsx` and `range-calendar.ts` (SWC-07) call it. `getRangeStartDateKey` moves there.
- steps:
  1. Add the module with tests covering Saturday, Sunday and Monday in SGT while the host zone is UTC and UTC-8.
  2. Swap the three call sites one at a time.
- pinned by: apps/web/tests/components/time-section.test.ts, apps/web/tests/home-page.test.tsx (date pills), apps/web/tests/components/date-range-picker.test.tsx (presets)
- depends on: WEB-13, SWC-07
- size: ~60 lines removed / 5 files
- risk: medium. Weekday rules decide which sections render. Behavior should be identical, and the host-zone tests prove it.
- verdict: maybe

### SWC-20 `HeroSummary` requires an `events` prop it ignores
- kind: other
- where: apps/web/components/hero-summary.tsx:119-127, apps/web/app/[locale]/home-client.tsx:523-530
- now: `HeroSummary` declares `events: Event[]` as required and destructures it as `_events`. `HomeClientInner` passes the full event array on every render. A reader assumes the hero computes something from it.
- target shape: delete the prop from `HeroSummary` and from its callers.
- steps:
  1. Remove the prop and the call-site argument. `tsc` lists the test call sites in `tests/home-page.test.tsx:1198-1270`.
- pinned by: apps/web/tests/home-page.test.tsx ("HeroSummary"), apps/web/tests/components/hero-summary.test.tsx
- depends on: none
- size: ~3 lines removed / 3 files
- risk: low
- verdict: P8 decides. The prop is dead, and removing it touches 3 files.

### SWC-21 ExhibitionCard writes its two variants twice
- kind: component-decomposition
- where: apps/web/components/exhibition-card.tsx:73-117, apps/web/components/exhibition-card.tsx:120-180
- now: the rail and grid variants are two full returns that repeat the link, image block, free badge, title, venue line, time line and status line with different size classes. The two copies have drifted once: the grid badge missed its translation, and the fix for #101 (PR #202) gave it the same `t("free")` as the rail (103, 158).
- target shape: `ExhibitionCardImage({ event, priority, sizes, size: "rail" | "grid" })` and `ExhibitionCardBody({ event, display, status, showStatus, size })`, with the variant only choosing class tokens from one `VARIANT_CLASSES` table.
- steps:
  1. Extract the image and body components.
- pinned by: apps/web/tests/exhibition-card.test.tsx, apps/web/tests/exhibition-card-zh.test.tsx (the zh badge assertion #101 added), apps/web/tests/exhibition-rail.test.tsx, apps/web/e2e/test8-exhibitions.spec.ts. The `/zh` badge: E2E-22, to add (test8 never opens `/zh`)
- depends on: none
- size: ~40 lines removed / 2 files
- risk: low
- verdict: maybe (split).

## Target layout

New and moved files only. Everything else stays where it is.

```
apps/web/
  app/[locale]/
    home-client.tsx                composition: hooks + children (SWC-01..04)
    _home/                         private folder, not a route
      home-filters.ts              DateSelection, HomeFilters, read and write the query (SWC-01)
      use-home-filters.ts          filter state with one apply(patch) (SWC-01)
      home-queries.ts              the three EventFilters, concert merge (SWC-02)
      use-home-events.ts           fetch, staleness guard, paging (SWC-02)
      home-filter-bar.tsx          sticky strip, mobile and desktop (SWC-04)
      home-empty-state.tsx         error, no match, nothing, recovery table (SWC-04)
      loading-overlay.tsx          spinner overlay (SWC-04)
      use-sticky-engaged.ts        sticky_filter_engaged analytics (SWC-04)
      use-scroll-depth.ts          scroll_depth analytics (SWC-04)
  components/
    date-range-picker/
      index.tsx                    DateRangePicker state, open and close, portal (SWC-06, SWC-08)
      picker-trigger.tsx           trigger skins and label (SWC-08)
      preset-chips.tsx             quick presets (SWC-08)
      range-calendar.tsx           month nav, weekday row, day grid (SWC-08)
      range-preview.tsx            validation and preview line (SWC-08)
      picker-footer.tsx            Clear, Cancel, Apply (SWC-08)
      surfaces.ts                  home, concerts, exhibitions config (SWC-09)
    event-card/
      index.tsx                    EventCard, panel state (SWC-10)
      event-card-image.tsx         image and badge (SWC-11)
      event-card-actions.tsx       mobile row, desktop row, CalendarMenu (SWC-11)
      overflow-sheet.tsx           mobile action sheet (SWC-11)
      icons.tsx                    card SVG icons (SWC-11)
  lib/
    date-range.ts                  DateRange, parseRangeParams, isRangeActive (SWC-07)
    range-calendar.ts              pure calendar and draft rules (SWC-07)
    sgt-calendar.ts                SGT day, weekday, weekend and week starts (SWC-19)
    event-card-view.ts             cardBadge, venueLine, categoryChips (SWC-11)
    exhibition-filters.ts          exhibition chip keys, predicates, counts (SWC-14)
    search-route.ts                searchHref (SWC-17)
    breakpoints.ts                 SM_MIN_PX, isSmViewport (SWC-06)
    hooks/
      use-media-query.ts           (SWC-06)
      use-anchored-position.ts     (SWC-06)
      use-body-scroll-lock.ts      (SWC-16)
```

| Current | New |
| --- | --- |
| `components/date-range-picker.tsx` (component) | `components/date-range-picker/index.tsx` plus five children |
| `components/date-range-picker.tsx` (`DateRange`, `parseRangeParams`) | `lib/date-range.ts` |
| `components/date-range-picker.tsx` (date helpers, `buildPresets`) | `lib/range-calendar.ts` |
| `components/event-card.tsx` | `components/event-card/index.tsx` plus four files |
| `components/time-section.tsx` (`getRangeStartDateKey`, date-key helpers) | `lib/sgt-calendar.ts` |
| `app/[locale]/exhibitions/visit-date-picker.tsx` | deleted (SWC-09) |
| `app/[locale]/home-client.tsx` (helpers, hooks, markup pieces) | `app/[locale]/_home/*` |

Import paths `@/components/date-range-picker` and `@/components/event-card` keep resolving through `index.tsx`. SWC-13's `useUrlParam` and `useUrlRange` go into the existing `lib/url-state.ts`, not a new file. Hooks from WEB-17 (`useFocusTrap`, `useFitCount`) belong in `lib/hooks/` too.

## Leave as is
- `components/time-section.tsx` `CollapsibleSection` (139 lines, 8 hooks): one job, the post-collapse scroll effect is a real layout concern. Only its `dateFilter` type changes (SWC-18).
- `components/time-section.tsx` `TimeSections` (147 lines): two memos, two clear branches. Changes only through SWC-18 and SWC-19.
- `components/date-pills.tsx` `DatePills` (178 lines, 10 hooks) and `components/category-tabs.tsx` `CategoryTabs`: the measurement loop is WEB-17's `useFitCount`. The active-pill swap could ride along as a pure `splitForOverflow(options, activeIndex, visibleCount)` inside that hook. No separate finding.
- `components/concert-rail.tsx` `ConcertRail`: its null-then-interval clock stays as it is: moving it onto `useRenderClock()` would change the first client render and is not done (D10 in #69, see WEB-15). The selection moves in SWC-05.
- `components/exhibition-rail.tsx` `rankForRail`: pure ranking inside a component file, but one caller and covered by `tests/exhibition-rail.test.tsx`. Moving it to `lib/` would be tidy, not simpler.
- `components/analytics-init.tsx` `AnalyticsInit` (86 lines, one mount effect): linear setup with five independent steps and no shared state. The `__sgTodayAnalyticsInitTimer` window stash does nothing. It is dead code, stays in place, and P8 decides it.
- `components/nav.tsx` `Nav` (83 lines) and `components/footer.tsx` `Footer` (91 lines): linear markup. `Nav`'s two dead props belong to SWC-17, and P8 decides them.
- `components/hero-summary.tsx` `HeroSummaryInner` (94 lines): a three-way heading and a stat row, already split from the wrapper for tests.
- `app/[locale]/contact/contact-form.tsx` `ContactForm` (153 lines, 9 hooks): one field per state slot, the mount-time `?category=` read is documented and required by the prerender rule. The dead fallback stays in place (dead code, frozen, P8 decides).
- `app/[locale]/concerts/concerts-client.tsx` `ConcertsClient` (283 lines, 14 hooks): the memo chain (`upcoming`, `scoped`, `counts`, `filtered`, `split`) is linear and each step is a `lib/` call. Changes only through SWC-13.
- `components/mobile-filters.tsx` `SelectPill`: a generic, single-purpose control. The duplicated home picker config goes with SWC-09.
- `components/cookie-notice.tsx`, `components/locale-switcher.tsx`: small and single-purpose. Their storage-key constants are WEB-24.
- The `· {count}` suffix formatting in `date-pills.tsx:134-135`, `mobile-filters.tsx:76-77` and `date-range-picker.tsx:410-411`: three two-line copies. A helper would save four lines.

## Could not check
- No test or build was run. The SWC-03 partial mock is inferred from reading. Each finding names the test that would prove it first.
- Files outlined but not read line by line: `components/json-ld.tsx`, `static-events.tsx`, `browse-all-nav.tsx`, `related-links.tsx` (server components in `components/`), `rail-header.tsx`, `concert-end-card.tsx`, `exhibition-end-card.tsx` (WEB-19), `exhibition-time-line.tsx`, `load-more.tsx`, `scroll-to-top.tsx`, `html-lang.tsx`, `faq-details.tsx`, `ga4-script.tsx`, `app/[locale]/error.tsx`, `privacy/manage-cookies.tsx`, `exhibitions/last-chance-rail.tsx`, `recently-ended.tsx`, `type-section.tsx`, and the two chip-filter files (WEB-05). `concert-card.tsx` was read only at its link and image lines.
