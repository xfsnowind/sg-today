# Findings: shared packages, Cloudflare workers, database

Slice: `packages/*` (source), `workers/*` (source and config), `supabase/**`, root `wrangler.toml`. App files appear only where they re-implement something a package has or should have.

### PWD-01 One count-driven Supabase paging loop, written twelve times
- kind: parallel-implementation
- where: packages/supabase-client/src/events.ts:140-158 (`fetchAllPages`), apps/web/lib/fetch-all-rows.ts:33-54 (`fetchAllRows`), apps/scraper/src/lib/onsale/on-sale-state.ts:88-112, apps/scraper/src/lib/store/abandoned-rows.ts:157-185, apps/scraper/src/lib/store/ended-rows.ts:90-113, apps/scraper/src/lib/category/category-keyword-cache.ts:42-64, apps/scraper/src/dedup.ts:116-132, apps/scraper/src/audit.ts:78-110 (`runValidationAndAutoFix`), apps/scraper/src/audit.ts:166-191 (snapshot), apps/scraper/src/lib/health/zero-streaks.ts:113-134, apps/scraper/src/scripts/export-events.ts:18-35 (frozen, not edited), apps/web/app/admin/review/page.tsx:494-517
- evidence: read each loop. The first six share the same three exit rules (`batch.length === 0`, `received >= count`, `count == null && batch.length < pageSize`) and each carries its own copy of the "clamped page" comment. `fetch-all-rows.ts:13` names `fetchAllPages` as the original and copies it with a different callback signature (`(from, to)` and `count` instead of `(offset, pageSize)` and `total`). `dedup.ts:131`, `audit.ts:109` (the validation read #125 added) and `zero-streaks.ts:133` (added by #85) stop on `count ?? 0`, so a null count ends after one page. `audit.ts:190` (the snapshot read), `export-events.ts:32` and `review/page.tsx:516` still use the short-page heuristic that the other loops were written to replace. The `review/page.tsx:493` comment says "stop on the exact count" over code that requests no count. The lastmod read in `apps/web/app/sitemap.ts` (added by #105) calls `fetchAllRows`, its fourth caller. Each handles a failed read its own way: `on-sale-state.ts`, `abandoned-rows.ts` and `ended-rows.ts` throw; the `category-keyword-cache.ts` loop is the callback of `ruleTableReads` and returns `{ data: null, error }` on a failed page, which `ruleTableReads` retries and reports in the digest (#253); `zero-streaks.ts` returns `readError` (#238); the review occurrence loop shows an alert and stops (#256). jscpd sees none of this because the copies differ in names.
- target shape: Keep `fetchAllPages` in `@sg-today/supabase-client` as the only walker. Add the package to `apps/scraper` dependencies and move `@sg-today/types` in `packages/supabase-client`'s own package.json from `devDependencies` to `dependencies`. Delete `fetchAllRows` and point its 4 callers (3 admin pages and `sitemap.ts`) at `fetchAllPages`. The four scraper loops whose exit rules match it (`on-sale-state.ts`, `abandoned-rows.ts`, `ended-rows.ts`, `category-keyword-cache.ts`) each become one call with a per-row callback. The `category-keyword-cache.ts` callback throws `new Error(error.message)` on a failed read, which `ruleTableReads` catches, records and retries as it does today, so the digest line stays the same. `dedup.ts`, the two in `audit.ts`, `zero-streaks.ts` and `review/page.tsx` exit by different rules and stay as they are: moving them onto it would change how they exit, which would change existing output and is not done (D10 in #69). Ordering the `audit.ts` snapshot read and the review occurrence read by a unique key (B9 found offset paging unstable in both) would also change existing output and is not done (D10 in #69). WEB-06 and OPS-07 name narrower parts of this work and point here.
- size: about 90 lines removed / 8 files
- risk: low. The sites that move share `fetchAllPages`'s exit rules, so behaviour does not change. `audit.ts`, `dedup.ts`, `zero-streaks.ts` and `review/page.tsx`, whose exit rules differ, stay as they are. Pinned by packages/supabase-client/tests/events.test.ts (`fetchAllPages` block), apps/web/tests/fetch-all-rows.test.ts, apps/web/tests/sitemap-lastmod-paging.test.ts, apps/scraper/tests/lib/category-keyword-cache.test.ts, apps/scraper/tests/lib/category-keyword-cache-read-failure.test.ts, apps/scraper/tests/dedup-pagination.test.ts, apps/scraper/tests/audit-validation-paging.test.ts, apps/scraper/tests/lib/zero-streaks-pagination.test.ts, apps/scraper/tests/lib/abandoned-rows.test.ts, apps/scraper/tests/lib/ended-rows.test.ts. Not a rule or parser, so the four-step audit does not apply.
- verdict: do. Biggest repeated job in the slice. Three copies still use the short-page heuristic. Today they read every row, because the page size equals `max_rows` (1000), but the heuristic is a latent trap (B9 checked this: true, not a defect). These three copies stay: making the audit snapshot and the review read stop on the count would change how they exit (D10 in #69), and `export-events.ts` is frozen.

### PWD-02 `scraper_runs.extraction_report` and `ScraperRun` declared in four places
- kind: parallel-implementation
- where: apps/scraper/src/lib/health/extraction-report.ts:9-27 (`FailedEvent`, `ExtractionReport`), apps/web/app/admin/runs/page.tsx:21-44 and 81-92 (`FailedEvent`, `ExtractionReport` with `ai_*`, local `ScraperRun`), apps/web/app/admin/api/session-audit/route.ts:21-39 (`FailedEvent`, `RunReport`), apps/web/app/admin/api/ai-fix/route.ts:60-62 (inline cast), packages/types/src/event.ts:120-130 (`ScraperRun`)
- evidence: opened all five. The scraper writes the report and the web session-audit route patches `ai_resolved`/`ai_failed`/`ai_unavailable` into the same jsonb, so the shape is a cross-app contract with no shared type. `ai_unavailable` (added by #102) is declared once in `runs/page.tsx` and once in session-audit's `RunReport`. The package `ScraperRun` is imported by nothing (`rg -U 'import[^;]*ScraperRun[^;]*@sg-today/types'` returns 0). Its `status` union is `success | failed | partial`, while `apps/scraper/src/runner.ts:31,60,75` writes `running`, `success`, `failed`. It also lacks `extraction_report`.
- target shape: Move `FailedEvent` and `ExtractionReport` (with optional `ai_resolved`, `ai_failed`, `ai_unavailable`, `ai_audited_at`) into `packages/types`. Fix `ScraperRun` to `status: "running" | "success" | "failed"` plus `extraction_report: ExtractionReport | null`. Delete the four local copies. WEB-14 is the same work and points here.
- size: about 55 lines removed / 5 files
- risk: low. Types only. `tsc` catches any field a page reads that the shared type lacks.
- verdict: do

### PWD-03 Admin DeepSeek date calls keep their own client, and the answer-to-instant block is written three times
- kind: near-clone
- where: apps/web/lib/admin/admin-deepseek.ts:36-86 (`askDateAnswer`), apps/web/app/admin/api/ai-fix/route.ts:99-106, apps/web/app/admin/api/session-audit/route.ts:143-150, apps/scraper/src/lib/autofix/auto-fix.ts:147-156
- evidence: both routes share `askDateAnswer` (added by the fix for #73, PR #192, and the #124 PR #224). It sets `max_tokens: ADMIN_DATE_MAX_TOKENS` (3600) and sends no `thinking`, on purpose, so thinking stays on. It is one more DeepSeek client that builds its own request, beside the scraper's `deepseek.ts`. The answer-to-timestamp block (`${start_date}T${start_time}:00+08:00` plus the end-time ternary) appears in all three files. jscpd reports ai-fix/route.ts:99-117 against session-audit/route.ts:143-161, and auto-fix.ts:147-159 against session-audit/route.ts:142-153.
- target shape: The answer-to-instant conversion is `formatSgtIso(dateYmd: string, hhmm: string | null): string`, which DATE-05 moves into `packages/types/src/time.ts`, and all three call it. No new name (`toSgtIso` is taken by `toSgtIso(d: Date)` at `apps/scraper/src/social/query.ts:604`, with a different meaning). DATE-05 edits the `auto-fix.ts` site. `askDateAnswer` stays as it is and does not go into the scraper's `DeepSeekCallSpec` (see SEXT-01, WEB-04): it sends no `thinking` on purpose, so an edit must not turn thinking off as if it were missing.
- size: about 20 lines removed / 4 files
- risk: low to medium. The answer-to-instant conversion is pure and can be verified with mocked fetch, since live calls need the owner's permission. `auto-fix.ts` sits on the date path; its site belongs to DATE-05 and needs the four-step audit. The rest of #124 in the ai-fix route ("do not overwrite `confirmed`") waits for the owner. It changes the same write code, so it is a prerequisite of WEB-04. Pinned by apps/scraper/tests/lib/auto-fix*.test.ts (not opened), apps/web/tests/admin-deepseek-ceiling.test.ts, apps/web/tests/admin-ai-fix-unavailable.test.ts, apps/web/tests/admin-session-audit-unavailable.test.ts.
- verdict: not done on its own. WEB-04 is the reference for this work (it also covers the two review-page copies), and DATE-05 is the reference for the helper; this finding adds no work of its own.

### PWD-04 SGT formatting and day math hand-copied outside `packages/types/src/time.ts`
- kind: parallel-implementation
- where: workers/ig-publisher/src/alert.ts:35-58 (`formatSgt`), workers/ig-publisher/src/queue-view.ts:41-51 (`formatSgt`), workers/scraper-trigger/src/alert.ts:20-36 (`sgtDay`, `sgt`), workers/ig-publisher/src/schedule.ts:131, workers/ig-publisher/src/slots.ts:26 and 101, apps/scraper/src/lib/health/zero-streaks.ts:37-39 and 135 (belongs to PIPE-11), apps/web/lib/exhibition-time.ts:4 and 20-24 (`sgtMidnight`), apps/web/app/sitemap.ts:20 and 25-29 (`startOfSgtDay`), packages/supabase-client/src/events.ts:42-54 (`extractSGTTime`), apps/scraper/src/lib/occurrences/occurrence-generator.ts:8-19 (`extractTimeFromISO`)
- evidence: read each. The two ig-publisher `formatSgt` bodies are the same function with the arrays hoisted in one (knip flags queue-view's export as unused). scraper-trigger renders the same `Tue 8 Dec 03:00` string. `zero-streaks.ts` `sgtDay` is `sgtDayOf` from `packages/types`. `sgtMidnight` and `startOfSgtDay` are the same function in two web files. `extractSGTTime` and `extractTimeFromISO` differ only in returning seconds.
- target shape: Add `sgtParts(epochMs)`, `formatSgtShort(epochMs)` and `startOfSgtDay(instant)` to `packages/types/src/time.ts`, which is already dependency-free and safe for Workers. Workers add `@sg-today/types` as a dependency. Delete the local copies. Leave the extract-time pair for last, because the two callers want different precision.
- size: about 75 lines removed / 9 files
- risk: low for the workers and web (pure functions, rendering tests in workers/ig-publisher/tests/alert.test.ts, queue-view.test.ts, workers/scraper-trigger/tests/alert.test.ts, apps/web/tests/lib/sitemap-cells.test.ts). Medium for `occurrence-generator.ts`, which is scraper parsing and needs the four-step audit.
- verdict: do for the workers and the two web helpers. The `zero-streaks.ts` `sgtDay` belongs to PIPE-11 (see B16a). Replacing the internal +8h in `extractTimeFromISO` with the `sgt-time.ts` form belongs to DATE-05 (required). maybe for merging it with `extractSGTTime` into one function.

### PWD-05 Six hand-written Resend sends
- kind: near-clone
- where: workers/scraper-trigger/src/alert.ts:187-227, workers/ig-publisher/src/alert.ts:184-221, apps/scraper/src/lib/digest/email.ts:2836-2864, apps/web/app/api/report-event/route.ts:152-170, apps/web/app/api/feedback/route.ts:121-135, apps/web/app/api/contact/route.ts:81-95
- evidence: `rg -n api.resend.com apps workers` returns these 6. jscpd reports the two worker `sendAlert` bodies as a 16-line clone (ig-publisher 195-210, scraper-trigger 200-215). The copies have drifted: the three web routes set no `AbortSignal.timeout`, the workers and the digest set 10 s, and only scraper-trigger accepts an injected `fetch`.
- target shape: One `sendResendEmail({ apiKey, from, to, subject, text, html, replyTo, attachments, timeoutMs }, fetchImpl)` returning `{ ok, status, detail }`, in a small leaf package both workers and both apps can import. The caller passes the timeout: the workers and the digest keep 10 s, and the three web routes keep none. Giving the web routes a timeout would turn a slow Resend request from a wait into an error, which would change existing behaviour and is not done (D10 in #69). Each caller keeps its own logging and its own response mapping. The three web routes reach it through WEB-12's `sendAdminEmail`, which wraps it.
- size: about 60 lines removed / 7 files (plus one new package)
- risk: low. Tests mock fetch in workers/ig-publisher/tests/alert.test.ts and workers/scraper-trigger/tests/alert.test.ts. Web route tests not opened.
- verdict: do. WEB-12 wraps its `sendResendEmail`. The worker pair merges once PWD-04 gives workers a package dependency.

### PWD-06 Category id list in four TypeScript places plus one CHECK, gradients in three
- kind: repeated-config
- where: packages/types/src/event.ts:332-342 (`CATEGORIES` with `all`), apps/web/lib/ssg-constants.ts:4-13 (`CATEGORIES`), apps/scraper/src/lib/category/category-fix.ts:214-223 (`VALID_CATEGORIES`) and its prompt text at 224, supabase/migrations/20260817000000_add_tech_category.sql:17-18, packages/types/src/event.ts:355-365 (`CATEGORY_GRADIENTS`), apps/scraper/src/social/templates/rednote.ts:4-13 (frozen, not edited), apps/scraper/src/social/templates/instagram.ts:3-12 (frozen, not edited)
- evidence: read all. The three TypeScript id lists hold the same 8 ids. The two template gradient tables lack `tech`, so a tech event falls back to grey there. Adding a category today means editing all of these by hand, and CLAUDE.md already warns that a missed CHECK loses the event batch.
- target shape: Export `CATEGORY_IDS` derived from `CATEGORIES` (minus `all`) in `packages/types`. Import it in `ssg-constants.ts` and `category-fix.ts`, and add one test that parses the latest CHECK and compares. The two template files are frozen under SOC-01, so their gradient tables stay as they are until P8. WEB-24 names the `ssg-constants.ts` part of this work and points here. PCD-12 is the `category-fix.ts` part and points here too; it adds only the line removed from the `docs/data-pipeline.md` §3 checklist.
- size: about 15 lines removed / 3 files
- risk: medium. `VALID_CATEGORIES` filters DeepSeek output, so replacing it is a MODIFY of a scraper allow-list and needs the four-step audit, even with identical values. Pinned by apps/scraper/tests/lib/category-batch-cache.test.ts and category-batch-thinking-disabled.test.ts.
- verdict: do for the id list.

### PWD-07 Dead shared exports and a dead table
- kind: dead-code
- where: packages/types/src/event.ts:112-118 (`Category`), packages/types/src/event.ts:325-330 (`VenueInsert`), packages/types/src/llm-config.ts:30-35 (`GLM_API_URL`, `GLM_MODEL`), supabase/migrations/20260403000000_initial_schema.sql (table `categories` and its seed)
- evidence: multiline `rg -U` over `apps workers packages scripts` finds no import of `Category` or `VenueInsert`. `GLM_*` is imported only by apps/scraper/scripts/smoke-glm.ts, which knip lists in `files[]` and `rg smoke-glm` finds referenced nowhere. No code calls `.from("categories")`. The table's seed still has `free` and lacks `tech` and `others`.
- target shape: P8 decides each part. `Category` and `VenueInsert`: delete or keep. The `GLM_*` constants and `smoke-glm.ts` go with the OPS-10 decision (the script header records a deliberate keep). Dropping the `categories` table is a separate migration that deletes data, so the owner decides it.
- size: about 25 lines removed / 2 files, plus an optional migration
- risk: low for the TypeScript. The table drop deletes data and needs the owner.
- verdict: P8 decides. Nothing imports the two types or reads the table.

### PWD-08 Sitemap re-implements the `getEvents()` date windows with different semantics
- kind: parallel-implementation
- where: apps/web/app/sitemap.ts:39-57 (`dateKeyForStart`), packages/supabase-client/src/events.ts:60-106 (`getDateRange`), apps/web/lib/ssg-constants.ts:1 (`DATES`)
- evidence: read both. The sitemap comment at 16-19 says it avoids importing the supabase-client "filter graph". Its `week` is a rolling today+7 and `next-week` is days 8-14, while `getDateRange` uses Mon-Sun calendar weeks. On a Sunday the sitemap's `weekend` points at the next Saturday while `getEvents` shows today only. apps/web/tests/lib/sitemap-cells.test.ts pins "day 8 into next-week", so the rolling rule is tested, not accidental. The effect is a `lastModified` for `/events/week` computed from rows the page does not list. `DATES` restates `DateFilter` without `past`.
- target shape: Export the pure `getDateRange` from `@sg-today/supabase-client` (it takes no client) and bucket sitemap rows with it. The read window #105 added, `BUCKET_WINDOW_DAYS` (sitemap.ts:23, value 14), is sized to what `dateKeyForStart` can bucket, so it is derived from `getDateRange` too. Derive `DATES` from `DateFilter`.
- size: about 25 lines removed / 3 files
- risk: low. Only sitemap `lastmod` values change. The pinned test changes with it on purpose.
- verdict: not done. It changes the sitemap's `lastmod`, which is existing output (D10 in #69). Two definitions of "this week" is the drift class `isEventOver` was moved into the package to stop, and that drift stays as it is.

### PWD-09 Three detectors for the `extract_logic` function shape
- kind: parallel-implementation
- where: apps/scraper/src/lib/rules/rule-safety.ts:36-63 (`FUNCTION_EXPRESSION_START`, `buildCallable`), apps/web/app/admin/rule-result-preview.tsx:31-38 (`toFunctionBody`), apps/web/lib/admin/extract-logic.ts:16-29 (`normalizeExtractLogic`), apps/web/app/admin/review/page.tsx:168-171, apps/web/app/admin/review/[id]/page.tsx:65-68 (frozen, not edited)
- evidence: read all. The scraper wraps a bare body and invokes an expression. The preview's `toFunctionBody` does the same, producing a body like `return (<expression>)(text);`, with different regexes (it accepts `async (x) =>`, the scraper accepts `function*` and `async function`). `normalizeExtractLogic` strips the wrapper instead. All three web callers hand the converted body to `runRuleInSandbox` (`apps/web/lib/admin/rule-sandbox.ts`, added by the fix for #74, PR #191), which runs `isRuleBodySafe` first and then executes in an opaque-origin Worker with a 2 s timeout. So the web side already has one executor but still two shape detectors. The production-row shape counts in the preview comment (45/62/205/2) show all four shapes are live.
- target shape: No change; each of the three detectors stays. Merging them into one `toCallableSource` changes how some rule bodies are classified: the scraper accepts `async function` and not `async (x) =>`, the preview the other way round; `normalizeExtractLogic`, which the two review pages' Test Rule uses, does not strip `function*` or an arrow without braces, so moving Test Rule onto the calling conversion changes the test result for those two shapes as well. What keeps every classification as it is comes down to moving each regex unchanged into one package, which removes no copy.
- size: none
- risk: none, no code changes.
- verdict: not done. Merging the shape detectors changes how an `async` arrow, an `async function` and a generator body are classified, which is existing output (D10 in #69); the part that keeps every classification is only a move and removes no duplication.

### PWD-10 Three shapes of one post inside `ig-publisher`
- kind: near-clone
- where: workers/ig-publisher/src/schedule.ts:8-24 (`ScheduledPost`), workers/ig-publisher/src/alert.ts:19-27 (`AlertPost`), workers/ig-publisher/src/queue-view.ts:20-31 (`QueuePost`), workers/ig-publisher/src/schedule.ts:140-141 (re-export of `THEME_SLOTS`)
- evidence: `AlertPost` and `QueuePost` are field subsets of `ScheduledPost` with `state` widened to `string`. `publishingSince`, added by #106, is written once in `ScheduledPost` and once in `AlertPost`. knip lists the `THEME_SLOTS` re-export as unused.
- target shape: `type AlertPost = Pick<ScheduledPost, "id" | "theme" | "publishAt" | "state" | "attempts" | "publishingSince" | "error">`, `QueuePost` likewise. Delete the re-export.
- size: about 20 lines removed / 3 files
- risk: low. Type-only. The worker is paused, so nothing ships until it resumes. #279 (fix first). `pnpm ig:queue` gives no warning for a post stuck in `publishing`; the fix adds `publishingSince` to `QueuePost`, the type this finding turns into a `Pick`. It goes on branch `fix/279` and merges into the integration branch before this finding. This finding does not change behavior.
- verdict: do, bundled with PWD-04.

### PWD-11 Web reaches into the scraper app for the schedule
- kind: one-caller-wrapper
- where: apps/web/lib/admin/scraper-schedule.ts:1-15, apps/scraper/src/lib/run/scraper-schedule.ts:1-158, workers/scraper-trigger/src/plan.ts:9-11
- evidence: the web file is a pure re-export from `../../scraper/src/lib/run/scraper-schedule`, a cross-app relative import. The cron string is restated in `plan.ts`, `workers/scraper-trigger/wrangler.toml:23`, and `scripts/scraper-run-guard.mjs:28-29`, all pinned by apps/scraper/tests/scraper-trigger/config-parity.test.ts.
- target shape: None. SRUN-10 moves `scraper-schedule.ts` to `apps/scraper/src/lib/run/`, and the web re-export stays and points there. The `.toml` and `.mjs` copies stay, as noted below.
- size: about 15 lines removed / 4 files
- risk: low. Parity test keeps the non-TS copies honest.
- verdict: leave. SRUN-10 gives the file its place, and moving it again into a package would be a second move for a small payoff.

### PWD-12 `requireAdmin()` rebuilds the anon client
- kind: near-clone
- where: apps/web/lib/admin/require-admin.ts:52-55, apps/web/lib/supabase-server.ts:4-9
- evidence: same `createClient(NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY)` body. The other web factories (`supabase.ts` memoised anon, `supabase-admin.ts` service role) differ on purpose. `packages/supabase-client` builds no client, which is right. The scraper has one singleton (`apps/scraper/src/lib/store/supabase.ts`) and its scripts build their own.
- target shape: `requireAdmin` calls `getServerSupabase()`.
- size: 4 lines / 1 file
- risk: low
- verdict: do

### PWD-13 `Event.status` type is narrower than the data
- kind: other
- where: packages/types/src/event.ts:76, packages/types/src/event.ts:208, apps/scraper/src/dedup.ts:295, apps/scraper/src/sources/sentosa.ts:69, supabase/migrations/20260403000000_initial_schema.sql (`status text not null default 'active'`)
- evidence: `Event.status` is `"active" | "cancelled" | "postponed"` and `EventInsert.status` is `string`. The scraper writes `duplicate` and `inactive`. No CHECK constrains the column.
- target shape: One `EVENT_STATUSES` const in `packages/types` used by both types, and a CHECK migration listing it.
- size: 5 lines changed / 2 files plus a migration
- risk: medium. A CHECK fails any write with an unlisted value, so prod needs a `select distinct status` first. A failed sentosa stale-row sweep UPDATE (sentosa.ts:67-84) records a `kind: "database"` structure warning, which the digest files under its database-step heading (#237), so a value the CHECK misses shows up as a line in the digest.
- verdict: maybe

### PWD-14 Worker config pinned to app config by regex-reading tests
- kind: repeated-config
- where: workers/image-proxy/src/resizers/cf-image.ts:4-5, apps/web/lib/image-variants.ts:18-20, workers/image-proxy/src/index.ts:10-51 (`ALLOWED_HOSTS`)
- evidence: `CF_IMAGE_WIDTHS`/`CF_IMAGE_QUALITY` equal `CARD_IMAGE_WIDTHS`/`CARD_IMAGE_QUALITY`. workers/image-proxy/tests/cf-image.test.ts:182-189 and apps/scraper/tests/lib/image-proxy-hosts.test.ts read the other file's source with a regex because the worker imports no package.
- target shape: Once workers depend on `@sg-today/types` (PWD-04), move the width and quality pair there and delete the regex test. `ALLOWED_HOSTS` stays in the worker.
- size: about 15 lines removed / 3 files
- risk: low
- verdict: maybe, only after PWD-04

### PWD-15 Instagram cadence split between the scraper and the worker
- kind: repeated-config
- where: workers/ig-publisher/src/slots.ts:35-53 (`THEME_SLOTS`, `REPEAT_SLOTS`), apps/scraper/src/social/phase-a.ts:30-39 (`THEME_DAY_OFFSET`), apps/scraper/src/social/repost.ts:40-55 (`REPOSTS`)
- evidence: weekdays live in both `THEME_SLOTS` and `THEME_DAY_OFFSET`. The Saturday repeat lives in both `REPEAT_SLOTS` and `REPOSTS`. apps/scraper/tests/ig-publisher/repost-slots.test.ts pins them.
- target shape: one cadence table in a package, read by both.
- size: about 20 lines / 3 files
- risk: low
- verdict: leave. Instagram is paused since 2026-11-28, the parity test holds, and RedNote's cadence (`PLATFORM_DAY_OFFSET`) already differs from the worker's, so the tables change for different reasons.

### PWD-16 The read-failure rule "an empty message falls back to the HTTP status" is written twice
- kind: parallel-implementation
- where: apps/web/lib/read-error.ts:1-8 (`readErrorMessage`), apps/scraper/src/lib/health/zero-streaks.ts:125-127 (`getZeroStreaks`)
- evidence: read both. The web copy:
  ```ts
  export function readErrorMessage(error: { message: string }, status: number): string {
    return error.message || `HTTP ${status}`;
  }
  ```
  The scraper copy sits in `getZeroStreaks`' paging loop:
  ```ts
  const readError = error ? error.message || `HTTP ${status}` : "no data";
  ```
  Both comments say the same thing: postgrest-js uses a non-JSON error body as the message, so a 502, 503 or 504 with an empty body has an empty message and the status is the only thing that names the error (#256 and #238 each added a copy). The web side has 7 callers: the three rule pages, the review page, the frozen `[id]` page, and the `ai-fix` and `session-audit` routes. The scraper's other read failures do not use the rule, checked with `rg -n 'error\.message|HTTP \$\{' apps/scraper/src/lib`: `ruleTableReads` (rule-engine.ts:59-61), `loadHealthHistory` (health-history.ts:377) and ended-rows.ts:101 and 169 use `error.message` raw, and abandoned-rows.ts:171 throws `error` as it is.
- target shape: move `readErrorMessage` to `packages/supabase-client/src/read-error.ts`, exported from the package barrel. The scraper gains a `@sg-today/supabase-client` dependency (it already depends on `@supabase/supabase-js`, and its tsconfig uses `bundler` resolution), and `zero-streaks.ts` calls `readErrorMessage(error, status)`, with the `"no data"` branch unchanged. The web `lib/read-error.ts` re-exports it from the package and keeps `SingleRowRead`, so none of the 7 web callers changes and the frozen `[id]` page is not touched. Only the two sites that already share the rule are covered: making the scraper's other reads fall back to the status on an empty message would turn today's empty string in the digest into `HTTP N`, which changes existing output and is not done (D10 in #69).
- size: ~6 lines removed, ~8 added / 5 files (the new file, the barrel, the web `read-error.ts`, `zero-streaks.ts`, the scraper `package.json`)
- risk: low. The expression moves unchanged, so neither side's text changes. Pinned by apps/scraper/tests/lib/zero-streaks-pagination.test.ts:122 (an empty body gives `HTTP 504`) and apps/web/tests/admin-run-read-error.test.ts, admin-review-load-error.test.tsx, admin-rule-pages-load-error.test.tsx (an empty body gives `HTTP 503`).
- verdict: maybe. The rule is one line; the gain is that the two sides cannot drift apart.

## Not duplication

- `slotStart()` in workers/scraper-trigger/src/plan.ts:62-73 and scripts/scraper-run-guard.mjs:31-42: the guard runs as plain `node` in `scraper.yml` before any install, so it cannot import TypeScript. The parity test pins them.
- `apps/web/lib/supabase.ts`, `supabase-server.ts`, `supabase-admin.ts`: three factories with three different keys or lifetimes.
- `photonResizer` and `cfImageResizer` share an upstream-fetch fallback shape but are switchable backends with different cache semantics (#66).
- The `do $$ if not exists (select 1 from pg_policies ...)` policy blocks repeated in 6 migrations: applied migrations are immutable history.
- Superseded migrations (`20260418` unique, `20260503000000` CHECK, `20260412200000` read policy) and one-off data steps (`20260409`, `20260810`, `20260906000000`): history, not code. Squashing needs a prod schema diff first because prod once drifted (`20260502120000`).
- `ScheduledPost` in ig-publisher and the skill-side scheduling payload: the worker is the only reader of its storage.
- `packages/analytics`: one implementation, no copies found.

## Could not check

- Prod data for PWD-13 (distinct `events.status`) and for the NULL-distinct unique constraints noted in the module doc. No database access.
- Test files outside the slice beyond their names (auto-fix tests, web admin route tests).
- apps/web/app/admin/runs/page.tsx beyond lines 15-100 and 280-300.
- The remaining 300 lines of `workers/ig-publisher/src/index.ts` (`alarm()` body) beyond the route list and `scheduled`/`fetch`.
