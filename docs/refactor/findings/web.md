# Findings: web app (`apps/web` app, components, lib, i18n, scripts, middleware, next.config, messages)

Slice: 162 source files, 22,211 lines (`git ls-files apps/web/{app,components,lib,i18n,scripts,messages} apps/web/middleware.ts apps/web/next.config.ts | grep -v test | grep -E '\.(ts|tsx|mjs|sh|css|json)$'`).
jscpd: 37 clones touching `apps/web`, 1,269 lines (baseline report filtered to `apps/web/`).

### WEB-01 Delete the orphaned `/admin/review/[id]` route
- kind: dead-code
- where: apps/web/app/admin/review/[id]/page.tsx:1-320, apps/web/app/admin/review/page.tsx:121-393 (clone counterpart, live, not frozen)
- evidence: jscpd clones review/page.tsx 113-370 against [id]/page.tsx 14-297 (149 + 62 + 17 + 17 + 13 lines). `rg 'admin/review/'` over the whole repo finds no link, router push or email URL that targets `/admin/review/<id>`. The login page and the scraper digest (`apps/scraper/src/lib/digest/email.ts:256`) link only to `/admin/review`. `git log -S'function EventDetail'` shows e079fcc3 (2026-04-09) "inline expand/collapse event detail in admin review page" replaced the route and left the file. Four later fixes (97244f15, 3695243c, #74's PR #191 and #256's PR #257) had to be applied to both copies.
- target shape: delete `app/admin/review/[id]/page.tsx`. The inline `EventDetail` in `review/page.tsx` is the only editor.
- size: ~320 lines removed / 1 file, plus the `[id]` cases in `tests/admin-review-test-rule.test.tsx` and `tests/admin-review-load-error.test.tsx`
- risk: low. Only two tests import the route, `tests/admin-review-test-rule.test.tsx` (the #74 test) and `tests/admin-review-load-error.test.tsx` (the #256 test), each running once per page, so both `[id]` cases go with the route. A bookmarked `/admin/review/<id>` URL would 404. #286, fixed first. It makes the `confirm` route return an error when its write fails, and makes both review pages read the response and show the error, including in `[id]/page.tsx:95-116`, which this finding deletes. It lands first on its own `fix/286` branch. This finding does not change behavior.
- verdict: P8 decides. While the route is frozen, admin-review changes go into `review/page.tsx` only.

### WEB-02 Review "Test Rule" runs learned code without the safety gate that `RuleResultPreview` applies
- kind: parallel-implementation
- where: apps/web/lib/admin/rule-sandbox.ts:36-80 (`runRuleInSandbox`), apps/web/app/admin/review/page.tsx:166-179, apps/web/app/admin/review/[id]/page.tsx:63-76 (frozen, not edited), apps/web/app/admin/rule-result-preview.tsx:31-64
- now: `handleTestRule` in both review pages and `RuleResultPreview`'s `evaluate()` all call `runRuleInSandbox`: `isRuleBodySafe` first, then an opaque-origin Worker that is terminated on timeout. Pinned by `tests/admin-review-test-rule.test.tsx`, `tests/lib/admin/rule-sandbox.test.ts` and `e2e/test15-admin-rule-sandbox.spec.ts`. The two function-shape normalizers left (`normalizeExtractLogic` in `lib/admin/extract-logic.ts`, `toFunctionBody` in `rule-result-preview.tsx`) both stay: merging them changes how rule bodies are classified and is not done (PWD-09, D10 in #69).
- verdict: nothing left. The #74 fix (PR #191) put the review pages and the rule preview on one sandboxed eval path behind one gate.

### WEB-03 The three learned-rule admin pages are one page written three times
- kind: near-clone
- where: apps/web/app/admin/rules/page.tsx:29-360, apps/web/app/admin/price-patterns/page.tsx:31-323, apps/web/app/admin/category-keywords/page.tsx:32-375
- evidence: jscpd reports 15 clones between these files (62, 54, 45, 43, 43, 37, 29, 20, 17, 16, 15, 15, 12, 12, 9 lines, baseline report, without the failed-read handling #256 added). Read all three. Same state set (`rules`, `loading`, `sourceFilter`, `statusFilter`, `pendingDelete`, `actionError`, `loadError`), same `fetchAllRows` load ordered by `source` then `priority`, same failed-read handling (the fix for #256, PR #257: `if (error) throw new Error(readErrorMessage(error, status))` in `fetchPage`, a `try/catch` around the load that sets `loadError`, then a `Couldn't load <noun>` alert with the counter and empty state hidden, about 25 lines per page that differ only in the noun), same `toggleActive`/`deleteRule` via `/admin/api/rule-mutation`, same counters, same status/source selects, same card chrome, same error toast, same `<ConfirmDialog>`. They differ in table name, title, nouns, the grouping key (`source ?? "(any)"` on category-keywords), and the card body (regex + `<RuleResultPreview>`, hit counts, or keyword/category/created/last-used). Drift already happened: price-patterns has no `<Pager>` and no page reset on filter change, while `docs/web-architecture.md` section 1 says the pager "is shared by all three list pages".
- target shape: one client component `RuleListPage<T extends LearnedRule>` that takes `{ table, title, noun, sourceOf, renderBody, rowAttr }` and owns load (failed-read handling included), filters, counters, toast and confirm. Each `page.tsx` becomes a config object plus its `renderBody`. Paging is not a boolean switch (skill rule `architecture-avoid-boolean-props`): `RuleListPage` takes an optional pager slot, rules and category-keywords pass `<Pager>`, and price-patterns passes nothing. Giving price-patterns pagination would change existing output and is not done (D10 in #69).
- size: ~500 lines removed / 4 files (3 pages + 1 new)
- risk: medium. Tests read `data-rule-name` and `data-rule-keyword` and mock the Supabase chain ending on `.range()` (`tests/admin-rules-page.test.tsx`, `admin-rules-pagination.test.tsx`, `admin-category-keywords-page.test.tsx`, `-pagination.test.tsx`, `-paging.test.tsx`, `admin-price-patterns-page.test.tsx`, `admin-no-native-confirm.test.tsx`, `admin-rule-pages-load-error.test.tsx`). Keep both attributes, the `aria-label`s and each page's alert text. Not a prerendered page, so no prerender constraint applies.
- verdict: do

### WEB-04 `ai-fix` and `session-audit` each carry the same SGT ISO builder and write-back
- kind: exact-clone
- where: apps/web/app/admin/api/ai-fix/route.ts:99-117, apps/web/app/admin/api/session-audit/route.ts:142-161, apps/scraper/src/lib/autofix/auto-fix.ts:147-159, apps/web/lib/admin/admin-deepseek.ts:36-86 (`askDateAnswer`, shared by both routes)
- evidence: both routes call DeepSeek through `askDateAnswer` in `lib/admin/admin-deepseek.ts`, which sets `max_tokens: ADMIN_DATE_MAX_TOKENS` (3600) and documents that thinking stays on by choice (PR #192, #224). What is left of the clone is the answer-to-timestamp builder plus the `events` update: ai-fix 99-117 and session-audit 142-161 match line for line except for names, and the scraper's `auto-fix.ts` 147-159 is a third copy. The `${date}T${time}:00+08:00` builder appears a fourth and fifth time in review/page.tsx:185-196 and review/[id]/page.tsx:82-93 (frozen, not edited). ai-fix is session-audit with one run id, a 20-event cap instead of 120, and a smaller response. Its only caller is `RunCard` (`app/admin/runs/page.tsx:347`).
- target shape: keep `askDateAnswer` as the one admin DeepSeek client. Both routes and the live review page call `formatSgtIso(dateYmd: string, hhmm: string | null): string`, which DATE-05 moves into `packages/types/src/time.ts`. No `toSgtIso` name: `apps/scraper/src/social/query.ts:604` already has a `toSgtIso(d: Date)` with a different meaning. DATE-05 edits the scraper's `auto-fix.ts` site. PWD-03 is the same work and points here. `ai-fix` stays, and `RunCard` keeps calling it (D5 in #69).
- size: ~25 lines removed / 4 files
- risk: medium. Each admin click is a live DeepSeek call, so it cannot be smoke-tested without asking the owner first. The unit tests mock `fetch`: `tests/admin-ai-fix-unavailable.test.ts`, `admin-session-audit-unavailable.test.ts`, `admin-deepseek-ceiling.test.ts` and `admin-runs-ai-fix.test.tsx`. #124, waits for the owner's decision first. Its fix makes ai-fix and session-audit read each event's current `review_status` before writing and skip `confirmed` events, which changes the very write-back branches this finding merges. It lands first on its own `fix/124` branch. This finding does not change behavior. #124 waits on the owner; if the owner keeps today's behavior and closes it, this finding does not wait. #287, fixed first. It makes ai-fix and session-audit check the `error` of each `events` update and stop counting a failed row as resolved (ai-fix/route.ts:94, 109-120, session-audit/route.ts:153-163, 176), which also changes the write-back branches this finding merges. It lands first on its own `fix/287` branch. This finding does not change behavior. #285, fixed first. It adds a format check to the fields of a DeepSeek date answer, and its fix also handles the same join at ai-fix/route.ts:99-107 and session-audit/route.ts:143-151, the two sites this finding moves to `formatSgtIso`. It lands first on its own `fix/285` branch. This finding does not change behavior. #182's fix changes only the read side (`isEventOver` and the today query) and leaves the write-back's shape as it is, so this finding does not wait for it.
- verdict: do. Merging the admin path into the scraper's `applyDateAutoFix` is cross-slice. It would also pick up the date cache and the thinking policy.

### WEB-05 Concert and exhibition chip filters are one component with two key sets
- kind: near-clone
- where: apps/web/app/[locale]/concerts/concert-filters.tsx:1-142, apps/web/app/[locale]/exhibitions/exhibition-filters.tsx:1-144
- evidence: jscpd 83 + 48 + 38 lines. `diff` after normalizing "concert"/"exhibition" to one token leaves only the key list, the label map and comments. Both files export a chip strip and a mobile `<select>` pill with the same visibility rule (`counts[k] > 0 || active === k`).
- target shape: one `components/chip-filters.tsx` exporting `ChipFilters<K>` and `ChipFiltersMobile<K>` that take `keys`, `labels`, `counts`, `active`, `onChange`. The two route files shrink to a label map each, or disappear.
- size: ~120 lines removed / 3 files (+ 2 callers)
- risk: low. Client-only, no clock or URL access inside, so the prerender rules are untouched. E2E covers both strips (`e2e/test4-mobile-exhibitions.spec.ts`, `test13-concerts.spec.ts`, `test13-mobile-concerts.spec.ts`).
- verdict: do

### WEB-06 `lib/fetch-all-rows.ts` re-implements `fetchAllPages`, and the review page hand-pages with the heuristic both forbid
- kind: parallel-implementation
- where: apps/web/lib/fetch-all-rows.ts:33-55, packages/supabase-client/src/events.ts:140-158, apps/web/app/admin/review/page.tsx:489-517, apps/web/app/sitemap.ts:95-106
- evidence: read both helpers. Same loop, same three exit rules, same "advance by rows collected" offset. Only the callback signature differs (`(from, to)` with `count` vs `(offset, pageSize)` with `total`). `fetchAllRows`'s own header cites `fetchAllPages` as "same reasoning". `fetchAllRows` has four callers: the three rule pages and the `sitemap.ts` lastmod read that #105 (PR #203) pages with it. The review page's occurrence loop says "stop on the exact count" in its comment but requests no count, exits on `batch.length < CHUNK`, and strides `offset += CHUNK` (a failed chunk reports the error and stops, which #256 added). That is the short-page heuristic `docs/web-architecture.md` section 1 calls the clamp bug.
- target shape: export `fetchAllPages` from `@sg-today/supabase-client`, delete `fetchAllRows` from `lib/fetch-all-rows.ts` (its `ADMIN_PAGE_SIZE` export is frozen under WEB-22 and stays in the file until P8), and route the three rule pages and the sitemap lastmod read through it with `count: "exact"`. The `if (error) throw` that #256 added to each rule page's `fetchPage` moves over unchanged, and `fetchAllPages`, like `fetchAllRows`, passes it to the caller. The review occurrence read stays as it is: making it stop on `count: "exact"` would change how it exits, which would change existing output and is not done (D10 in #69).
- size: ~50 lines removed / 6 files (`fetch-all-rows.ts`, its four callers and supabase-client's `index.ts`)
- risk: low. Pinned by `tests/admin-category-keywords-paging.test.tsx`, `tests/sitemap-lastmod-paging.test.ts` and `packages/supabase-client/tests/events.test.ts`. The `sitemap.ts:16-19` comment says it avoids the supabase-client filter graph to keep its edge dependency surface small, so check that exporting `fetchAllPages` adds only that one function to the sitemap.
- verdict: do. PWD-01 is the reference for this work, and this finding adds no work of its own.

### WEB-07 The `/exhibitions` type grouping and sparse-type fold are written twice, in the client and the markdown renderer
- kind: parallel-implementation
- where: apps/web/lib/markdown/exhibitions.ts:6-55, apps/web/app/[locale]/exhibitions/exhibitions-client.tsx:26-63, apps/web/lib/fetch-exhibition-week.ts:11-34, apps/web/app/api/md/[[...path]]/route.ts:83-91, apps/web/app/[locale]/exhibitions/page.tsx:47-53
- now: nothing is left on the read side. The HTML page and the md route both call `fetchExhibitionWeek` in `lib/fetch-exhibition-week.ts` (#79, PR #197): one `fetchAll` read limited to `ALL_DAY_SOURCES`, then `dedupExhibitionEvents`. Each caller then filters with `isAllDayEvent`.
- evidence: read the files. The type grouping with its sparse-type fold (`SPARSE_THRESHOLD = 3`) is written twice, in `exhibitions-client.tsx` `bucketByType` and in `renderExhibitionsMarkdown`. The client uses a fixed-key `Record`, the markdown renderer a `Map` sorted by `EXHIBITION_TYPE_META` `order`.
- target shape: one `groupByExhibitionType(events)` in `lib/exhibition-types.ts` used by the client and the markdown renderer.
- size: ~20 lines removed / 3 files
- risk: low. The merge must keep both outputs' grouping and order. Pinned by `tests/lib/markdown/exhibitions.test.ts`, `tests/api-md.test.ts`, `tests/exhibition-types.test.ts` and `tests/exhibitions-page.test.tsx`.
- verdict: do

### WEB-08 `/concerts` re-implements `fetchHomeConcerts`
- kind: parallel-implementation
- where: apps/web/app/[locale]/concerts/page.tsx:28-48, apps/web/app/[locale]/concerts/page.tsx:66-97, apps/web/lib/fetch-home-concerts.ts:1-40
- evidence: the concerts page runs the same two reads (`orderBy: "on_sale_at"` plus `source: HEADLINER_SOURCE`), the same seen-set merge and the same `rankConcertList` as `fetchHomeConcerts`. Only the limits differ (100/40 against 16/12).
- now: nothing is left on the `/exhibitions` side. `fetchExhibitionWeek` (`lib/fetch-exhibition-week.ts:24-28`, PR #197) makes one `getEvents({ date: "week", fetchAll: true })` call with a `source` list.
- target shape: give `fetchHomeConcerts` a `limits` option and call it from the concerts page.
- size: ~20 lines removed / 2 files
- risk: low. The limits and the ranking stay the same, so the prerendered output does not change. No test pins the two reads (`rg -l 'fetchHomeConcerts' apps/web/tests` is empty), so add one that mocks `getEvents`.
- verdict: do

### WEB-09 `twitter-image.tsx` is a copy of `opengraph-image.tsx`
- kind: exact-clone
- where: apps/web/app/opengraph-image.tsx:1-153, apps/web/app/twitter-image.tsx:1-149
- evidence: jscpd 135 lines. `diff` shows only the function name and four JSX comments differ.
- target shape: keep the drawing in `opengraph-image.tsx`. `twitter-image.tsx` imports its default export and re-declares the literal `runtime`, `alt`, `size` and `contentType` exports, which Next reads statically. Deleting the file is the other option, since X falls back to `og:image`. The `[locale]` layout's `twitter` metadata block needs checking first.
- size: ~140 lines removed / 1 file
- risk: low. No test references either file (`rg -l 'twitter-image|opengraph-image' apps/web/tests apps/web/e2e` is empty). The middleware matcher excludes both paths.
- verdict: P8 decides. First check that X renders the card from `og:image` alone.

### WEB-10 Home, date and date-category pages repeat one prefetch skeleton
- kind: near-clone
- where: apps/web/app/[locale]/page.tsx:50-102, apps/web/app/[locale]/events/[date]/page.tsx:22-24, apps/web/app/[locale]/events/[date]/page.tsx:58-111, apps/web/app/[locale]/events/[date]/[category]/page.tsx:30-36, apps/web/app/[locale]/events/[date]/[category]/page.tsx:92-155, apps/web/app/api/md/[[...path]]/route.ts:24-29
- evidence: each page declares the same five `initial*` variables, runs `Promise.all([getEvents({..., limit: 200}), fetchHomeConcerts(...)])` in a `try` with an empty `catch`, then renders `EventListJsonLd`, `StaticEventsForCrawlers`, `HomeClient` with the same five props, and `BrowseAllNav`. jscpd only sees the 13-line import block. `isValidDate` is written in both events pages and `isDate`/`isCategory` again in the md route.
- target shape: `prefetchHome(supabase, { date, category })` in `lib/` returns the `HomeClient` initial props as one object, which each page spreads. `isDateParam`/`isCategoryParam` move into `lib/ssg-constants.ts`. Each page keeps its own literal `dynamic`, `revalidate` and `generateStaticParams` (Next reads segment config statically) and its own JSON-LD and copy.
- size: ~60 lines removed / 5 files
- risk: low. The empty `catch` must stay: `check-prerender.mjs` relies on an empty list to fail the build. Pinned by `tests/home-page.test.tsx` and `tests/check-prerender.test.ts`.
- verdict: do

### WEB-11 The site origin is hard-coded in 10 constants and about 30 literals
- kind: repeated-config
- where: apps/web/lib/page-metadata.ts:4, apps/web/app/robots.txt/route.ts:3, apps/web/app/feed.xml/route.ts:7, apps/web/app/[locale]/layout.tsx:20, apps/web/app/llms.txt/route.ts:5, apps/web/app/sitemap.ts:8, apps/web/lib/markdown/concerts.ts:4, apps/web/lib/markdown/static.ts:5, apps/web/lib/markdown/events.ts:4, apps/web/lib/markdown/exhibitions.ts:5, apps/web/components/json-ld.tsx:37-295, apps/web/app/api/md/[[...path]]/route.ts:46-141
- evidence: `rg -n 'const [A-Z_]+ = "https://sgtoday.sg"' apps/web/{app,lib,components}` gives 10 hits. `rg -c 'https://sgtoday\.sg'` gives 46 occurrences across 15 files, 19 of them in `json-ld.tsx`. knip lists `SITE_URL` (the one exported constant) as unused outside its file.
- target shape: every file imports `SITE_URL` (or `absoluteUrl`) from `lib/page-metadata.ts`. Prose strings in `data-sources.txt` and `llms.txt` may keep the literal.
- size: ~10 lines removed, ~40 edited / 15 files
- risk: low. Output is byte-identical. Pinned by `tests/robots-txt.test.ts`, `tests/sitemap.test.ts` and `tests/json-ld.test.ts`.
- verdict: do

### WEB-12 Three public email routes repeat the Resend flow
- kind: near-clone
- where: apps/web/app/api/contact/route.ts:26-96, apps/web/app/api/feedback/route.ts:29-136, apps/web/app/api/report-event/route.ts:56-172
- evidence: jscpd 12 lines (contact 81-92 against feedback 121-132). Read all three. Each runs a `RESEND_API_KEY`/`ADMIN_EMAIL` check (503), ``rateLimit(`<name>:${clientIp}`)`` (429), a body parse (400), length caps, an HTML build, then the same `fetch("https://api.resend.com/emails")` with the same headers, the same `RESEND_FROM ?? FROM_EMAIL`, and the same `slice(0, 200)` error log and 502.
- target shape: `lib/admin-email.ts` exporting `sendAdminEmail({ from, subject, html, replyTo?, attachments? })`, which returns a `Response` or null, plus an `emailConfigured()` check. `sendAdminEmail` wraps PWD-05's `sendResendEmail` and adds only the web routes' response mapping. Validation and HTML stay per route.
- size: ~50 lines removed / 4 files
- risk: low. Pinned by `tests/api-contact.test.ts`, `api-feedback.test.ts` and `api-report-event.test.ts`. Status codes and messages must stay as they are ("Failed to send report" differs from "Failed to send email").
- verdict: do

### WEB-13 The SGT day key is re-implemented four times outside `sgtDayOf`
- kind: parallel-implementation
- where: packages/types/src/time.ts:31-33, apps/web/components/time-section.tsx:210-214, apps/web/components/time-section.tsx:227-237, apps/web/lib/markdown/events.ts:33-36, apps/web/app/admin/api/runs/route.ts:158-160
- evidence: `sgtDayOf` exists in `@sg-today/types` and is used by `date-range-picker.tsx`, `home-client.tsx`, `lib/concert-filters.ts` (#80, PR #198) and `lib/markdown/format.ts` (#79, PR #197). Four other sites compute the same key with `toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" })`. The `format.ts:41-43` comment records that this builds a new Intl formatter on every call (~40 µs). `eventDateKey` in `markdown/events.ts` makes that call once per event.
- target shape: every site calls `sgtDayOf(new Date(iso))`.
- size: ~10 lines removed / 3 files
- risk: low. All four are equivalent swaps. Pinned by `tests/components/time-section.test.ts` and `tests/lib/markdown/events.test.ts`.
- verdict: do

### WEB-14 The extraction-report and session-audit types are declared in four places
- kind: repeated-config
- where: apps/scraper/src/lib/health/extraction-report.ts:9-26, apps/web/app/admin/runs/page.tsx:21-79, apps/web/app/admin/runs/page.tsx:352-359, apps/web/app/admin/api/session-audit/route.ts:21-38, apps/web/app/admin/api/session-audit/route.ts:105-115, apps/web/app/admin/api/ai-fix/route.ts:60-62, apps/web/app/admin/api/ai-fix/route.ts:75-79
- evidence: `rg 'interface (ExtractionReport|FailedEvent|RunReport)'`. The scraper writes `ExtractionReport`. The runs page re-declares it with `ai_*` fields, session-audit re-declares it as `RunReport` with fewer fields, and ai-fix inlines a third shape. `AuditRow` and `SessionAuditResult` on the page restate the route's response by hand. The "DeepSeek gave no answer" outcome (PR #193, #224) added hand-written fields to every copy: `ai_unavailable` is in `RunReport` and in the page's `ExtractionReport` and `SessionAuditResult`, and the page types `AuditRow.unavailable_reason` as `string` where the route uses `UnavailableReason` from `lib/admin/admin-deepseek.ts`. `RunCard` (`runs/page.tsx:352-359`) also inlines a copy of the ai-fix response (`processed`, `resolved`, `unavailable`, `results`, `message`, `error`).
- target shape: `ExtractionReport` and `FailedEvent` (with optional `ai_*`) live in `@sg-today/types`. The scraper and all three web sites import them. The session-audit and ai-fix response types live in `lib/admin/contracts.ts`, imported by the routes and the page (SWL-09 is the reference).
- size: ~60 lines removed / 5 files
- risk: low. Types only.
- verdict: PWD-02 is the reference for this work. The session-audit and ai-fix response types (the page's `AuditRow`, `SessionAuditResult` and the response shape in `RunCard`) follow SWL-09. Nothing is left that this finding adds.

### WEB-15 `/concerts` and the concert rail hand-roll a clock instead of `useRenderClock()`
- kind: parallel-implementation
- where: apps/web/app/[locale]/concerts/concerts-client.tsx:72-83, apps/web/components/concert-rail.tsx:28-44, apps/web/lib/render-clock.tsx:1-62
- evidence: both components keep `useState<Date | null>(null)` plus `setInterval(..., 600_000)`, which is `CLOCK_TICK_MS`. Their comments justify this against "exhibitions-client's `useState(() => new Date())`", but `exhibitions-client.tsx:84` now reads `useRenderClock()`, so the comparison is stale. `docs/deployment-and-ops.md` → "Render clock" says client components read `useNow()`/`useRenderClock()`.
- target shape: `const { now, live } = useRenderClock()` and use `live ? now : null` where membership must wait for the live clock. Keep `mockNow` on the rail.
- size: ~20 lines removed / 2 files
- risk: medium. The render clock starts at build time, not null, so the first client render does change. `e2e/test14-prerender-hydration.spec.ts` hydrates `/concerts` with the clock 53 h ahead and must stay green against the production build.
- verdict: not done in the refactor. The render clock starts at build time, so moving onto it changes the first client render (D10 in #69), and SWC-03 does not depend on this finding. PR #901 moved `/concerts` onto `useNow()` as a fix: without a clock its HTML counted every release as still to come. The rail waits for the live clock (`use-concert-rail.ts`).

### WEB-16 FAQ locale files repeat their types, link components and lookup
- kind: near-clone
- where: apps/web/app/[locale]/faq/faq-data.en.tsx:1-49, apps/web/app/[locale]/faq/faq-data.en.tsx:278-285, apps/web/app/[locale]/faq/faq-data.zh.tsx:1-52, apps/web/app/[locale]/faq/faq-data.zh.tsx:261-267, apps/web/app/[locale]/faq/faq-data.tsx:1-6
- evidence: jscpd 41 lines. `FaqItem`, `FaqSection`, `ContactLink`, `ExtLink` and `findFaqItem` are identical. knip flags zh `findFaqItem` as unused. `faq-data.tsx` is a 6-line re-export shim imported by `lib/markdown/static.ts` and two tests.
- target shape: `faq-data.tsx` owns the types, the two link components and `findFaqItem(sections, id)`. Each locale file exports only `FAQ_SECTIONS` (the zh file's unused `findFaqItem` is frozen under WEB-22 and stays until P8). The translated content stays duplicated, because it is translation.
- size: ~45 lines removed / 3 files
- risk: low. Pinned by `tests/faq-data.test.ts` and `tests/lib/markdown/static.test.ts`.
- verdict: do

### WEB-17 Focus-trap handlers and pill-overflow measurement are each written more than once
- kind: near-clone
- where: apps/web/components/report-modal.tsx:93-126, apps/web/components/date-range-picker.tsx:247-304, apps/web/components/event-card.tsx:309-340, apps/web/app/admin/confirm-dialog.tsx:62-88, apps/web/components/date-pills.tsx:59-105, apps/web/components/category-tabs.tsx:16-55
- evidence: jscpd 23 lines (date-range-picker 264-286 against report-modal 101-123) and 15 lines (category-tabs 40-54 against date-pills 90-104). `computeTrapTarget` is shared, but the keydown handler that queries focusables and calls it is copied into three components, and confirm-dialog has a fourth trap of its own. Date pills and category tabs each run the same `ResizeObserver` "fit N pills, then More" loop.
- target shape: `useFocusTrap(panelRef, open, onEscape)` and `useFitCount(containerRef, moreRef, itemCount)` hooks. `computeTrapTarget` moves out of `report-modal.tsx` into the hook file.
- size: ~70 lines removed / 7 files
- risk: medium. Keyboard behaviour differs slightly per site (Escape handling, focusable selector). Pinned by `tests/report-modal-trap.test.tsx`, `tests/admin-confirm-dialog.test.tsx` and `e2e/test9-exhibitions-popover.spec.ts`.
- verdict: do. SWC-06 and SWC-10 depend on it.

### WEB-18 Four price formatters disagree on the same row
- kind: parallel-implementation
- where: apps/web/components/event-card.tsx:418-425, apps/web/components/static-events.tsx:49-63, apps/web/lib/markdown/format.ts:71-82, apps/web/lib/event-utils.ts:409-432
- evidence: read all four. For a row with only `price_max`, the card shows nothing, the crawler block shows "See source" and markdown shows "Up to S$N". For `price_min = 0`, the card shows nothing while the crawler block shows "SGD 0". The currency is written as `$`, `SGD` and `S$`. Sold-out gating differs: the card uses `sold`, the crawler block uses `is_sold_out_known && is_sold_out`.
- target shape: one `priceInfo(event)` in `lib/events/display.ts` (split out of `lib/event-utils.ts` by step 1 of SWL-13, #145, which lands first) returning `{ kind: "free" | "soldOut" | "range" | "from" | "upTo" | "unknown", lo, hi }`. Each surface keeps its own string format.
- size: ~20 lines removed / 4 files
- risk: medium. Unifying the decision changes visible text on some rows. The card format is pinned by event-card tests, JSON-LD by `tests/lib/event-utils.test.ts`.
- verdict: not done. Unifying the decision tree changes visible text on some rows (D10 in #69). The four formatters stay as they are, and SWC-11 does not depend on this finding.

### WEB-19 Concert and exhibition rails share a shell written twice
- kind: near-clone
- where: apps/web/components/concert-end-card.tsx:22-66, apps/web/components/exhibition-end-card.tsx:7-51, apps/web/components/concert-rail.tsx:64-117, apps/web/components/exhibition-rail.tsx:84-125
- evidence: jscpd 27 lines on the end cards. They differ in i18n namespace, emoji and analytics event name. The rails share header plus snap scroller plus end card, while ranking differs (165 diff lines after normalizing). `concert-end-card.tsx:9-20` records a deliberate choice: "If a third rail appears, converge all three then."
- target shape: `RailEndCard({ namespace, emoji, event, href, remaining })`. Leave the rails alone.
- size: ~40 lines removed / 3 files
- risk: low. Analytics names must stay distinct.
- verdict: maybe. The author chose to wait for a third rail. A prop fixes the analytics concern the comment raises.

### WEB-20 Four app icons are one drawing at four sizes
- kind: near-clone
- where: apps/web/app/icon.tsx:1-43, apps/web/app/icon1.tsx:1-41, apps/web/app/icon2.tsx:1-41, apps/web/app/apple-icon.tsx:1-43
- evidence: `diff` shows only sizes and coordinates change. At 32, 192 and 512 px the coordinates scale with size (top 0.1875, left 0.156, width 0.6875, every coordinate a whole number of px times k/32). The 180 px apple-icon is not proportional: its stem is 44 wide and its corner radius 40, where proportion gives 45 and 39.4. jscpd misses it because the numbers differ. knip lists `icon1.tsx` and `icon2.tsx` as unused files, but they are Next file-convention routes referenced by `app/manifest.ts:15-17`, so they are not dead.
- target shape: `app/_logo-icon.tsx` exports `logoIcon(px)`, and the three convention files icon, icon1 and icon2 use it, each keeping its literal `size`/`contentType` and returning `logoIcon(n)`. apple-icon.tsx stays as it is.
- size: ~60 lines removed / 4 files (three convention files and one new file)
- risk: low. All three icons' coordinates are whole numbers of px times k/32, so the output should be pixel-identical; still compare the three PNGs before and after. Moving apple-icon onto `logoIcon` would change existing output (the 180 px icon) and is not done (D10 in #69).
- verdict: maybe. Low value, low risk.

### WEB-21 `revalidate` exports are inert and disagree
- kind: dead-code
- where: apps/web/app/[locale]/page.tsx:38, apps/web/app/[locale]/events/[date]/page.tsx:20, apps/web/app/[locale]/events/[date]/[category]/page.tsx:28, apps/web/app/[locale]/concerts/page.tsx:26, apps/web/app/[locale]/exhibitions/page.tsx:24
- evidence: `rg 'export const revalidate'`. Values are 1800 and 3600. `docs/deployment-and-ops.md` line 39 says "`revalidate` exports are inert" on next-on-pages, and two of the pages say so in comments. `/about`, `/faq`, `/privacy`, `/contact` and `/feedback` are prerendered without one.
- target shape: delete the five exports and their comments.
- size: ~12 lines removed / 5 files
- risk: medium. `revalidate` changes the Vercel build output (it adds an ISR fallback function, which the next-on-pages patch then drops). Run `build:cf` and `check-prerender.mjs` before merging.
- verdict: P8 decides. Removing them needs a `build:cf` and `check-prerender.mjs` run.

### WEB-22 Unused exports and one unused dependency
- kind: dead-code
- where: apps/web/lib/attribution.ts (`getInboundAttribution`), apps/web/package.json (`@supabase/ssr`), apps/web/lib/fetch-all-rows.ts:20 (`ADMIN_PAGE_SIZE` export), apps/web/app/admin/date-range-filter.tsx (`hasRange` export), apps/web/app/[locale]/faq/faq-data.zh.tsx (`findFaqItem`)
- evidence: knip entries, each checked with `rg -l '\b<name>\b' apps/web/{app,components,lib,tests,e2e,scripts}`. `getInboundAttribution` appears only in its own file. `@supabase/ssr` has no import. `hasRange` in the md route is a local variable, not this export. Not dead: `HeroSummaryInner` (`tests/home-page.test.tsx` imports it), `icon1`/`icon2` (manifest), `app/fonts.ts` exports (subsets kept for `fontVariables`).
- target shape: P8 decides each one. Until then they stay where they are: PWD-01 removes `fetchAllRows` (WEB-06 is folded into PWD-01) but leaves the `ADMIN_PAGE_SIZE` export in `lib/fetch-all-rows.ts`, and WEB-16 leaves the zh `findFaqItem` in place.
- size: ~20 lines removed / 4 files plus the lockfile
- risk: low
- verdict: P8 decides. knip and `rg` find no user of any of them.

### WEB-23 Admin API routes parse bodies and report write errors inconsistently
- kind: other
- where: apps/web/app/admin/api/confirm/route.ts:15-58, apps/web/app/admin/api/ai-fix/route.ts:21-129, apps/web/app/admin/api/session-audit/route.ts:40-259, apps/web/app/admin/api/rule-mutation/route.ts:33-90, apps/web/app/admin/review/page.tsx:198-219
- evidence: all six routes open with the same 4-line `try { await requireAdmin(request) } catch (r) { return r as Response }`. Only `rule-mutation` guards `request.json()`, so the other three POST routes turn a malformed body into a 500. `confirm` ignores the `error` from its `events` update and its `date_format_rules` insert and always returns `{ ok: true }`. The review page ignores the response (#286). ai-fix and session-audit answer a failed `scraper_runs` read with a 500 (the fix for #256, PR #257) but ignore every update error (#287).
- target shape: `requireAdmin` returns a result instead of throwing a `Response`, with SWL-08 as the reference.
- size: ~0 net / 5 files
- risk: low
- verdict: not done. A `readJson` would answer a malformed body with a 400 (a 500 today), which would change existing output (D10 in #69). The unchecked write errors are defects #286 and #287, each fixed on its own. The `requireAdmin` half follows SWL-08, and nothing is left that this finding adds.

### WEB-24 Date and category tables are restated outside their source
- kind: repeated-config
- where: apps/web/lib/ssg-constants.ts:4-53, packages/types/src/event.ts:332-342, apps/web/app/[locale]/home-client.tsx:74, apps/web/app/admin/api/runs/route.ts:8-10, apps/web/app/admin/pager.tsx:120-129, apps/web/middleware.ts:41, apps/web/lib/consent-state.ts:20-21, apps/web/components/cookie-notice.tsx:8, apps/web/app/[locale]/privacy/manage-cookies.tsx:6, apps/web/app/layout.tsx:38
- evidence: `CATEGORIES`/`CATEGORY_LABELS` in ssg-constants restate the ids and labels of `@sg-today/types` `CATEGORIES` and have drifted ("Other" vs "Others"). `VALID_DATES` in home-client is `DATES` plus `"past"`. The runs route's `ALLOWED_PAGE_SIZES = [3, 7, 14, 30]` and default 7 restate `DAY_PAGE_SIZE_OPTIONS` (the route cannot import a `"use client"` module). The middleware's `COOKIE_NAME` restates `COOKIE_DEFAULT_KEY`. `"sg-today-cookie-notice"` is written four times: `NOTICE_STORAGE_KEY`, a local `STORAGE_KEY` in `cookie-notice.tsx` and in `manage-cookies.tsx`, and inside the root layout's inline consent script.
- target shape: derive the ssg category id list from `@sg-today/types` (same change as PWD-06, which is the reference). `CATEGORY_LABELS` keeps its own spelling: taking the labels from `@sg-today/types` would turn "Other" into "Others" in page headings, markdown and JSON-LD, which would change existing output and is not done (D10 in #69). This finding adds only the tables below. Move the day page sizes into a non-client `lib/` file both sides import. Have the middleware, `cookie-notice.tsx` and `manage-cookies.tsx` import the `consent-state.ts` keys. The inline script in `app/layout.tsx` can interpolate them into its template string.
- size: ~20 lines removed / 6 files
- risk: low. The ssg category order drives `generateStaticParams` and the sitemap, so keep the order explicit.
- verdict: maybe

### WEB-25 Four files over 750 lines
- kind: oversized-file
- where: apps/web/app/admin/runs/page.tsx:1-1210, apps/web/app/[locale]/home-client.tsx:1-819, apps/web/components/date-range-picker.tsx:1-781, apps/web/components/event-card.tsx:1-763
- evidence: `wc -l`. The runs page holds 7 interfaces, 9 helpers and 4 components (`SessionRow`, `RunCard`, `SessionDetail`, `RunsPageContent`). Each other file is one component with many effects.
- target shape: no split for its own sake. The runs page shrinks with WEB-04, PWD-02 and SWL-09. SWC-11 splits `event-card.tsx` into five files under `components/event-card/`, the overflow sheet going to `overflow-sheet.tsx` and rendering where it does today.
- size: n/a
- risk: n/a
- verdict: leave. Splitting moves lines without removing duplication.

### WEB-26 The admin pages write the same read-failure alert 8 times
- kind: near-clone
- where: apps/web/app/admin/rules/page.tsx:221-226, apps/web/app/admin/price-patterns/page.tsx:180-185, apps/web/app/admin/category-keywords/page.tsx:230-235, apps/web/app/admin/review/page.tsx:224-226, 585-590 and 593-598, apps/web/app/admin/runs/page.tsx:1060-1065, apps/web/app/admin/review/[id]/page.tsx:121-126 (frozen, not edited)
- evidence: `rg -n "Couldn&apos;t load" apps/web/app/admin` finds 8 sites, all opened. Six are identical except for the noun and the variable (`rules`, `price patterns`, `category keywords`, `events`, `occurrence dates`, `runs`):
  ```tsx
  <p
    role="alert"
    className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3"
  >
    Couldn&apos;t load rules: {loadError}
  </p>
  ```
  The review page's inline editor has `<p role="alert" className="text-sm text-red-700 bg-red-50 px-4 py-3">`, with no border, no rounding and no `mb-3`, and the text `Couldn&apos;t load this event: {loadError}`. The frozen `[id]` page lacks only `mb-3`. The error text in every alert comes from `readErrorMessage` in `lib/read-error.ts` (#256). When WEB-03 merges the three rule pages into `RuleListPage`, those three sites become one; the other four are not its business.
- target shape: add `apps/web/app/admin/read-error-alert.tsx`, beside `confirm-dialog.tsx` and `pager.tsx`: every caller is a page under `app/admin/`, and `lib/read-error.ts` holds the text rule only, no JSX. The component `ReadErrorAlert({ what, message, className })` renders `<p role="alert" className={className}>` with the content `` {`Couldn't load ${what}: `}{message} ``, two text nodes as today. `className` defaults to the class the six sites share, and the inline editor passes its current class, so every site keeps its tag, attributes, class and text. Each caller keeps its own display condition (`loadError !== null &&`, `loadError &&`, the `if (!event)` branch). The frozen `[id]` page is not edited. If WEB-03 lands first, `RuleListPage` calls it once.
- size: ~30 lines removed, ~15 added / 6 files (5 pages and 1 new component)
- risk: low. Admin only, and the output does not change. The existing read-failure tests (apps/web/tests/admin-rule-pages-load-error.test.tsx, admin-review-load-error.test.tsx, admin-runs-load-error.test.tsx) assert `role="alert"` and its text, not the class, so first add a test that pins each alert's class and full text as they are today, then move the sites onto the component.
- verdict: maybe. Each site is 6 lines; the gain is one copy of the alert's markup and style.

## Not duplication
- `messages/en.json` and `messages/zh.json` (571 lines each): one key tree in two languages. Key parity is the contract.
- FAQ section content in `faq-data.en.tsx` and `faq-data.zh.tsx`: translation, not a clone (only the scaffolding is, see WEB-16).
- `lib/supabase.ts`, `lib/supabase-server.ts` and `lib/admin/supabase-admin.ts`: three 9-19 line clients that differ in key (anon vs service role) and lifetime (browser singleton vs per call).
- Server-side pagination on `/admin/review` and the day-window pagination on `/admin/runs`: deliberately different from the rule pages' full load (`docs/web-architecture.md` section 1).
- `app/admin/date-range-filter.tsx` against `components/date-range-picker.tsx`: documented as deliberately separate (no next-intl provider under `/admin`, no analytics, unbounded history).
- Event time formatters (`formatTime` in `lib/event-utils.ts` and `lib/markdown/format.ts`, `formatSgtDateTime` in `static-events.tsx`, `formatDate` in `report-event/route.ts`, `formatSgtSmart`/`formatClock` in `admin/review/page.tsx`, `fmtTime` in `lib/schedule-pattern.ts`): each output string is a separate contract (card, markdown, crawler, email, admin, cadence). Only the SGT day key is shared logic (WEB-13).
- `concert-rail.tsx` against `exhibition-rail.tsx` ranking: different lifecycle rules (`lib/concert-rail-rank.ts` vs `getTimeDisplay`).
- `about`, `faq`, `privacy` and `contact` page headers (jscpd 17 + 13 lines): a 10-line breadcrumb plus back-link plus container. A shared shell would save little and hide each page's own copy.
- `concerts/page.tsx` against `exhibitions/page.tsx` imports (jscpd 15 lines): import lists.
- The `requireAdmin` try/catch in six routes: 4 explicit lines each (see SWL-08).

## Could not check
- Whether X/Twitter cards render from `og:image` alone once `twitter-image.tsx` is gone (WEB-09 option b). This needs a network check.
- The `build:cf` output with `revalidate` removed (WEB-21). The full build was not run on a shared machine.
- Every line of `admin/runs/page.tsx`, `home-client.tsx`, `event-card.tsx`, `date-range-picker.tsx`, `search-bar.tsx`, `time-section.tsx`, `json-ld.tsx` and `sitemap.ts`. These were outlined by grep and read in the ranges cited above, not end to end.
- Doc drift found on the way, owned by the docs: `docs/web-architecture.md` section 1 says all three rule pages share `<Pager>` (price-patterns does not), and section 3 gives the FAQ source as `app/faq/faq-data.tsx` (it is under `app/[locale]/faq/`).
