# Web app

`apps/web` is the Next.js 15 App Router site at sgtoday.sg, plus its admin panel. Public pages are prerendered at build time in English (`/`) and Chinese (`/zh`). Each reads events once through `getEvents()`, and a client component refetches and filters them in the browser. Per-request edge code covers the middleware, the API routes, machine-readable feeds, OG images and the admin panel. The admin panel lets an allow-listed operator review flagged events, manage learned rules and inspect scraper runs.

Scope of this page: `app/`, `components/`, `lib/`, `i18n/`, `scripts/`, `messages/`, `middleware.ts` and `next.config.ts`. That is 222 source files and 22,805 lines (`git ls-files apps/web/{app,components,lib,i18n,scripts,messages} apps/web/middleware.ts apps/web/next.config.ts | grep -v test | grep -E '\.(ts|tsx|mjs|sh|css|json)$' | xargs cat | wc -l`). Tests (`tests/`, `e2e/`) are documented separately.

## Entry points

- `pnpm dev` from the repo root, or `cd apps/web && pnpm dev`, runs Next dev with Turbopack. `next.config.ts` loads the root `.env` through `lib/root-env.ts`, then refuses a production Supabase URL outside CI (`lib/production-guard.ts`, during the #69 refactor).
- `pnpm build:cf` runs `scripts/prime-vercel-project.mjs`, then `vercel build` with `PRERENDER_READS_MUST_SUCCEED=1`, then `next-on-pages`, then `scripts/check-prerender.mjs`. `.github/workflows/deploy.yml` runs it once a day after the scrape and on pushes to `main`.
- `scripts/check-link-imports.sh` fails if user-facing code imports `next/link`. The `lint` script runs it after oxlint, so `pnpm lint` (CI and the precommit skill) fails on such an import.
- Every request first passes `middleware.ts`. Its matcher excludes `api`, `admin`, static assets and the feed routes.
- Prerendered routes (`export const dynamic = "force-static"`): `app/[locale]/page.tsx`, `concerts`, `exhibitions`, `events/[date]`, `events/[date]/[category]`, `about`, `faq`, `privacy`, `contact`, `feedback`.
- Edge routes (`export const runtime = "edge"`): `app/api/{contact,feedback,report-event}/route.ts`, `app/api/md/[[...path]]/route.ts`, `app/admin/api/*/route.ts`, `app/{sitemap.ts,robots.txt,llms.txt,feed.xml,data-sources.txt}`.
- Made once, by the build: `app/opengraph-image.tsx`, `app/{icon,icon1,icon2,apple-icon}.tsx`, `app/manifest.ts`. They set no `runtime`: with `runtime = "edge"` a function draws the picture again on every request.
- The admin panel is the client pages under `app/admin/`. They are not localized, and the middleware 308-redirects `/zh/admin*` to `/admin*`.

## How it works

```mermaid
flowchart LR
  B[build:cf] --> P["[locale] pages<br/>getServerSupabase + getEvents, getConcerts"] --> H[static HTML + JSON-LD + crawler text]
  H --> C["client component<br/>(HomeClient, ConcertsClient, ExhibitionsClient)"]
  C -->|refetch, fetchAll| S[(Supabase anon)]
  R[request] --> M[middleware.ts]
  M -->|Accept: text/markdown| MD["api/md route<br/>lib/markdown/*"]
  M -->|else| I[next-intl middleware] --> H
  A[admin pages] -->|reads| S
  A -->|adminFetch + Bearer| AA["admin/api/*<br/>adminRoute"] --> SR[(Supabase service role)]
```

1. **Build.** `app/[locale]/layout.tsx` declares both locales in `generateStaticParams`, mounts `NextIntlClientProvider` with `getMessages({ locale })`, and wraps the tree in `RenderClockProvider` with the build time. Each page's `generateMetadata` calls `pageMetadata()` (`lib/page-metadata.ts`), which emits the per-locale canonical, hreflang and openGraph with the share image. Next fills the twitter tags from that openGraph.
2. **Data read.** Pages call `getEvents()` from `@sg-today/supabase-client` with `getServerSupabase()`. `/`, `/events/{date}` and `/events/{date}/{category}` read through `prefetchHome()` (`lib/prefetch-home.ts`), which adds `fetchHomeConcerts()` for the concert rail and returns the props `HomeClient` starts with. It reads the whole view (`fetchAll`) and picks at most 200 one-off events for the HTML: those nearest the top of their section, so that the first cards of each section stay when the browser has read the view (#855). It counts the ones it leaves out (`initialLeftOut`), and the page's numbers add them until then (#881). The JSON-LD and the hidden list of these pages name the first events of the same read (`forCrawlers`), put in order by `firstEventsFirst()`. `/exhibitions` calls `fetchExhibitionWeek()` (`lib/fetch-exhibition-week.ts`: `getEvents` with `fetchAll` over `ALL_DAY_SOURCES`, then `dedupExhibitionEvents`) and keeps the `isAllDayEvent` rows. `/concerts` reads through `prefetchConcerts()` (`lib/prefetch-concerts.ts`): all upcoming concerts in one read, of which the HTML gets the first 100 by ticket release and up to 40 Sports Hub shows. The page adds the ones left out to its numbers in the same way (`leftOut`). A failed read is caught and renders an empty list, except in `build:cf`, where `stopDeployOnFailedRead()` (`lib/prerender-read.ts`) makes Next retry the page and then stop.
3. **Server markup.** Pages render JSON-LD from `components/json-ld.tsx` (built by `buildEventSchema` and `buildBreadcrumbSchema` in `lib/seo/event-schema.ts`), `StaticEventsForCrawlers` (`components/static-events.tsx`), and `BrowseAllNav`/`RelatedLinks` with an explicit `locale`.
4. **Hydration.** `HomeClient` (`app/[locale]/home-client.tsx`) puts the page together from `app/[locale]/_home/`. `useHomeFilters` holds one `HomeFilters` value (a preset or a range, and a category) and is its only URL writer. `useHomeEvents` holds the rows: once the page has hydrated it refetches with `fetchAll: true` (a filtered full load sends one round, with the URL's filters), and again when the view changes. The page splits rows with `isAllDayEvent` into `TimeSections`, which puts what starts in the view first (`orderCards()`, once per read or view and not on each clock tick), and `ExhibitionRail`, and derives the headline number with `countRenderedEvents`. `ConcertsClient` and `ExhibitionsClient` follow the same pattern for their pages. Clock reads go through `useNow()`/`useRenderClock()`. The three clients and the nav `SearchBar` read the query through `useRenderSearchParams()` and seed filter state with `useUrlState()` (`lib/url-state.ts`; `/concerts` and `/exhibitions` through `useUrlParam()` and `useUrlRange()`, which also write it back): the render that hydrates the prerendered HTML sees the build's empty query, the next render sees the URL's, and a write made before that render wins. The dev-only `?mockDate=` is read raw (`_home/use-mock-date.ts`) and stops the clock of the whole page through `RenderClockOverride`. Filter state is written with `replaceSearchParams` (`lib/url-state.ts`) or `window.history.replaceState`. All three clients read `from`/`to` through `parseRangeParams`, which drops a malformed bound. On the home page one click is one `apply` or `applyRange` call, so a click that changes the date and the category writes the URL once.
5. **Per request.** `middleware.ts` redirects localized admin paths, rewrites `Accept: text/markdown` requests for paths in `lib/markdown/paths.ts` to `/api/md/...`, otherwise runs the next-intl middleware. It then sets `Vary: Accept`, the `sg-consent-default` cookie from `cf-ipcountry`, `Link` headers, and `X-Robots-Tag: noindex` on `*.pages.dev`.
6. **Markdown twin.** `app/api/md/[[...path]]/route.ts` dispatches to `renderEventsMarkdown`, `renderConcertsMarkdown`, `renderExhibitionsMarkdown` and the `static.ts` renderers. Its `/exhibitions` read is `fetchExhibitionWeek()` plus the `isAllDayEvent` filter, the same rows the HTML page lists. Its other reads are its own. Home and `/events/*` list 50 events, which `fetchFirstEvents()` reads part by part (`getEvents`' `part`): what starts in the window, what runs already, what is over (#753). `feed.xml` reads today with it too (#760). When the window holds more, the events markdown says more are listed on the web page instead of printing a total. A failed read answers 503 (`READ_FAILED_HEADERS`), as `feed.xml` does (#590).
7. **Public forms.** `contact-form.tsx`, `feedback-form.tsx` and `components/report-modal.tsx` post to `app/api/{contact,feedback,report-event}`. What a form posts is declared once, for the form and its route: `contact/issue-categories.ts`, `lib/forms/feedback.ts`, and `lib/forms/report-issues.ts`, whose `parseReportPayload` holds the checks of `report-event`. Each route asks `openAdminMailbox` (`lib/admin-email.ts`) before it reads the body (503 without the mail variables, 429 over the per-IP limit), escapes input with `escapeHtml`, and answers with `sendAdminEmail`, which sends one email through `sendResendEmail` in `packages/integrations`.
8. **Admin.** `app/admin/layout.tsx` redirects signed-out users to `/admin/login` (Supabase Auth, session in localStorage). Pages read with the anon client `getSupabase()`. Writes go through `adminFetch()` to `/admin/api/*`. Every handler there is made with `adminRoute()`, which runs it only when `requireAdmin()` accepts the bearer token against GoTrue and `ADMIN_EMAILS`; `getAdminSupabase()` performs the write. `lib/admin/contracts.ts` declares what each route takes and answers, for the route and its page. A body that is not JSON gets a 400 from `rule-mutation` and a bare 500 from `confirm`, `ai-fix` and `session-audit`. `rule-mutation` and `confirm` gate learned code with `isRuleBodySafe`/`isRegexPatternSafe` from `@sg-today/rule-safety`. The admin pages run a learned rule body only through `runRuleInSandbox()` (`lib/admin/rule-sandbox.ts`): the `isRuleBodySafe` gate, then a Worker started from a `data:` URL (opaque origin, no localStorage or cookies) that is terminated after 2 s. "Test Rule" on the review page and `RuleResultPreview` use it. `ai-fix` (one run, 20 events) and `session-audit` (several runs, 120 events) treat a failed event alike, through `lib/admin/failed-events.ts`: `collectWork` picks the events, `fixFailedEvent` asks DeepSeek with `askDateAnswer()` (`lib/admin/admin-deepseek.ts`, `max_tokens` 3,600), and `decideFix` says what an answer writes. They differ in what they report: only `session-audit` stores its counts in the report of the run (`lib/admin/session-audit.ts`). Both return 503 when `DEEPSEEK_API_KEY` is unset. A call that brings back no answer leaves the event alone and is reported as `unavailable` with its reason (`http_<status>`, `network`, `truncated`, `parse`); session-audit counts it in `ai_unavailable` and does not overwrite the report of a run where no row got an answer. An `events` write that fails is not counted as resolved (#287): the row is reported as `write_failed` with the error, counted in ai-fix's `write_failed` and session-audit's `ai_write_failed` (also stored in the report), and a run report session-audit could not store is named in `report_write_errors`. An `events` write that matched no row (the event was deleted after the run) is not counted as resolved or failed either (#362): the row is `gone`, counted in ai-fix's `gone` and session-audit's `ai_gone` (also stored in the report). An event that is `confirmed` now, whatever the report of the run says, is left alone (#124): `readConfirmedIds` (`lib/admin/unconfirmed-events.ts`) finds these before the first DeepSeek call, so none is spent on them, and `updateUnlessConfirmed` does not write one that was confirmed while the route waited for an answer. Such a row is `skipped_confirmed`, counted in ai-fix's `skipped_confirmed` and session-audit's `ai_skipped_confirmed` (also stored in the report). The runs page shows all five. `confirm` writes the times of the form; with both fields empty it confirms the stored start and end. No scrape moves a confirmed time (#401), and the site lists a recurring event by its sessions and shows its `schedule_pattern`, so `confirm` makes both agree with the time (`fitSeries`, `lib/admin/confirmed-sessions.ts`). It compares with the stored time: an unchanged one leaves the sessions and their pattern alone (a pattern without sessions has to agree with it all the same), another clock moves the sessions that had the old one, and another day leaves sessions out. Those are only removed when `removeSessions` names their number. Otherwise the answer is a 409 `ConfirmAsk`, nothing is saved, and the form asks. Sessions are written before the event (`replace_event_occurrences`), so a save that fails halfway can be repeated. An event left without a session is listed by its own time (`is_recurring: false`), and an end before the start gets a 400. Both forms start from the stored time (`timeFields`), and the one on `/admin/review` takes the time that DeepSeek read on a click. `trigger` dispatches `scraper.yml` on GitHub, sending the `User-Agent` header GitHub requires. `/admin/runs` shows a load error as a banner instead of "No runs found.", and keeps the runs on screen when a refresh of the same query fails. The three rule pages and `/admin/review` (the events, occurrence and single-event reads) show a failed read as an alert instead of an empty or partial list, naming the HTTP status when the error message is empty (`readErrorMessage`, `lib/read-error.ts`). `ai-fix` and `session-audit` answer a failed `scraper_runs` read with 500 and the error, and 404 only when no run matches. The runs page labels the AI audit's date-only count `Date-only (00:00 SGT)`.

## File map

Line counts are `wc -l` at commit `d5e0f666`.

### Public pages (`app/[locale]/`)

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `layout.tsx` | Locale layout: intl provider, render clock, Nav, GA, html lang | `generateStaticParams`, `generateMetadata`, `viewport`, default | 143 |
| `page.tsx` | Home prefetch (today + concerts), JSON-LD | `dynamic`, `generateMetadata`, default | 64 |
| `home-client.tsx` | Home and `/events/*` client: puts hero, filter bar, rails, sections and empty states together | `HomeClient` (default) | 249 |
| `_home/home-filters.ts` | The home filters as one value, its query string and its views | `HomeFilters`, `readHomeFilters`, `homeQueryString`, `selectRange`, `dateViewOf`, `presetOf`, `rangeOf` | 87 |
| `_home/use-home-filters.ts` | Filter state, the one URL writer, `filter_change` and `filter_view` | `useHomeFilters` | 119 |
| `_home/home-queries.ts` | The three reads behind one view: list, concerts, headliners | `buildHomeQueries`, `mergeConcertReads`, `PAGE_SIZE` | 107 |
| `_home/use-home-events.ts` | Rows, load more, retry, stale-read guard | `useHomeEvents` | 149 |
| `_home/use-concert-rail.ts` | The concerts the rail shows, by the page's clock. The exhibition rail leaves the same ones out | `useConcertRail` | 22 |
| `_home/use-mock-date.ts` | Dev-only `?mockDate=` | `useMockDate` | 20 |
| `_home/use-sticky-engaged.ts`, `_home/use-scroll-depth.ts` | `sticky_filter_engaged` and `scroll_depth` analytics | `useStickyEngaged`, `useScrollDepth` | 37, 33 |
| `_home/home-filter-bar.tsx` | Sticky filter strip, mobile and desktop | `HomeFilterBar` | 80 |
| `_home/home-empty-state.tsx` | Failed read, no match, nothing here, and their ways out | `emptyStateOf`, `HomeEmptyState` | 187 |
| `_home/loading-overlay.tsx` | Loading status over the old cards | `LoadingOverlay` | 33 |
| `loading.tsx`, `error.tsx`, `not-found.tsx` | Route boundaries, copy from the layout's client provider | default | 17, 29, 10 |
| `events/[date]/page.tsx` | Date page prefetch and copy | `generateStaticParams`, `generateMetadata`, default | 84 |
| `events/[date]/[category]/page.tsx` | Date x category cell, 40 cells per locale | `generateStaticParams`, `generateMetadata`, default | 127 |
| `concerts/page.tsx` | Concerts prefetch, JSON-LD | `generateMetadata`, default | 83 |
| `concerts/concerts-client.tsx` | Concert list, chips, range, stadium split | `ConcertsClient` | 320 |
| `exhibitions/page.tsx` | Exhibitions prefetch (week walk, dedup, all-day) | `generateMetadata`, default | 92 |
| `exhibitions/exhibitions-client.tsx` | Type sections, chips, visit window, toasts | `ExhibitionsClient` | 239 |
| `exhibitions/last-chance-rail.tsx` | Closing-soon rail | `LastChanceRail` | 39 |
| `exhibitions/recently-ended.tsx` | Archive `<details>` | `RecentlyEnded` | 32 |
| `exhibitions/type-section.tsx` | One type heading plus grid | `TypeSection` | 51 |
| `exhibitions/visit-date-picker.tsx` | Wrapper over `DateRangePicker` | `VisitDatePicker` | 40 |
| `about/page.tsx` | Mission page | default | 145 |
| `faq/page.tsx` | FAQ accordion, `FAQPageJsonLd` | default | 123 |
| `faq/faq-data.en.tsx`, `faq-data.zh.tsx`, `faq-data.tsx` | FAQ content per locale, and the types, link components and lookup both use | `FAQ_SECTIONS`, `ContactLink`, `ExtLink`, `findFaqItem` | 242, 232, 49 |
| `contact/page.tsx`, `contact/contact-form.tsx` | Contact page and form (reads `?category=` after mount) | default, `ContactForm` | 79, 165 |
| `contact/issue-categories.ts` | Categories and request body shared by form and API | `ISSUE_CATEGORIES`, `isValidIssueCategory`, `ContactRequest` | 44 |
| `feedback/page.tsx`, `feedback/feedback-form.tsx` | Feedback page and multipart form | default, `FeedbackForm` | 29, 286 |
| `privacy/page.tsx`, `privacy/manage-cookies.tsx` | Privacy page and consent reset | default, `ManageCookies` | 104, 51 |

### Root app files (`app/`)

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `layout.tsx` | Root `<html>`, fonts, GA consent-default inline script | default | 49 |
| `global-error.tsx` | Root error boundary | default | 30 |
| `not-found.tsx` | 404 page for a path that matches no route; in every page's payload, so no props | `dynamic`, `metadata`, default | 27 |
| `globals.css` | Tailwind v4 theme tokens, picker keyframes | n/a | 73 |
| `fonts.ts` | Self-hosted Outfit and DM Sans | `fontVariables` | 135 |
| `fonts/*.woff2`, `fonts/OFL-*.txt` | Font files and licences (6 files) | n/a | binary |
| `icon.tsx`, `icon1.tsx`, `icon2.tsx`, `apple-icon.tsx` | Generated logo at 32, 192, 512, 180 px | `size`, `contentType`, default | 43, 41, 41, 43 |
| `manifest.ts` | Web manifest pointing at the icons | default | 26 |
| `opengraph-image.tsx` | The 1200x630 share image of every page, X included | `alt`, `size`, default | 156 |
| `sitemap.ts` | Sitemap rows per route and locale, cell lastmod from a paged read of the 14-day bucket window | default | 150 |
| `robots.txt/route.ts` | robots.txt with Content Signals per bot | `GET` | 67 |
| `llms.txt/route.ts` | LLM index (English) | `GET` | 72 |
| `feed.xml/route.ts` | RSS of today's events | `GET` | 56 |
| `data-sources.txt/route.ts` | Plain-text source manifest | `GET` | 72 |

### API routes (`app/api/`)

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `contact/route.ts` | Contact form to Resend | `POST` | 65 |
| `feedback/route.ts` | Feedback with attachments to Resend | `POST` | 104 |
| `report-event/route.ts` | Event issue report to Resend | `POST` | 108 |
| `md/[[...path]]/route.ts` | Markdown twin dispatcher and data reads | `GET` | 240 |

### Admin (`app/admin/`)

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `layout.tsx` | Auth redirect and admin nav | default | 104 |
| `login/page.tsx` | Supabase email/password login | default | 83 |
| `review/page.tsx` | Review queue: filters, server paging, dates of recurring events, read-error alerts, saves that failed | default | 356 |
| `review/event-detail.tsx` | The editor of an opened event: reads it, then the form with Test Rule and Save, and the question before sessions are removed | `EventDetail` | 346 |
| `rules/page.tsx` | `date_format_rules`: the names, tags and card body for `RuleListPage` | default | 28 |
| `price-patterns/page.tsx` | The same for `price_patterns`, with hit counts and no pager | default | 37 |
| `category-keywords/page.tsx` | The same for `category_keywords`, where a rule without a source is listed under "(any)" | default | 64 |
| `rule-list-page.tsx` | The learned-rule list of all three pages: one read, filters, counters, on and off, delete with a dialog, and an optional pager slot | `RuleListPage`, `RuleTag`, `LearnedRule` | 438 |
| `regex-rule-body.tsx` | Card body of a date rule and of a price pattern | `RegexRuleBody` | 31 |
| `read-error-alert.tsx` | "Couldn't load …" for a failed read | `ReadErrorAlert` | 18 |
| `action-error-notice.tsx` | A failed change, at the bottom of the window until it is dismissed | `ActionErrorNotice` | 22 |
| `runs/page.tsx` | Session list by day, day paging, Run Scraper button, load-error banner | default | 308 |
| `runs/session-row.tsx`, `runs/session-detail.tsx` | A session in the list, and open with its AI audit button | `SessionRow`, `SessionDetail` | 72, 139 |
| `runs/run-card.tsx` | One source's run in a session, with its AI fix button | `RunCard` | 230 |
| `runs/use-action.ts` | The state of a button of `/admin/runs`, and the POST it sends | `useAction`, `postAdmin`, `Refused` | 55 |
| `runs/audit-report.tsx`, `runs/extraction-bar.tsx` | The AI audit tables, and the green, yellow and red bar | `AuditReport`, `ExtractionBar` | 219, 31 |
| `scrapers/page.tsx` | Schedule table from `getScraperSchedules` | default | 100 |
| `pager.tsx` | `<Pager>`, `<PageSizeSelect>`, page-size constants | `Pager`, `PageSizeSelect`, `DEFAULT_PAGE_SIZE` | 153 |
| `confirm-dialog.tsx` | Destructive-action dialog with focus trap | `ConfirmDialog` | 142 |
| `date-range-filter.tsx` | Native date inputs for `/admin/runs` | `AdminDateRangeFilter`, `isInvertedRange` | 114 |
| `rule-result-preview.tsx` | Click-to-run sandboxed evaluation of a stored rule | `RuleResultPreview`, `evaluate` (async) | 138 |
| `api/rule-mutation/route.ts` | setActive/delete on the three rule tables | `POST` | 87 |
| `api/confirm/route.ts` | Confirm event times, make the sessions and the pattern agree with them, optionally insert a rule | `POST` | 189 |
| `api/runs/route.ts` | Day-window paging over `scraper_runs` | `GET` | 134 |
| `api/ai-fix/route.ts` | DeepSeek date fix for one run's failed events, unanswered rows reported as `unavailable`, confirmed ones as `skipped_confirmed` | `POST` | 108 |
| `api/session-audit/route.ts` | DeepSeek date fix across a session, patches reports with the `ai_*` counts | `POST` | 102 |
| `api/trigger/route.ts` | Dispatch `scraper.yml` via GitHub API | `POST` | 50 |

### Components (`components/`)

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `nav.tsx` | Top nav with search and locale switch | `Nav` | 192 |
| `footer.tsx` | Footer, year from render clock | `Footer` | 102 |
| `search-bar.tsx` | Nav search, in-place on `SELF_FILTERING_ROUTES`; hands typing over when its search unmounts it (404 page); keeps what was typed before it hydrated | `SearchBar` | 439 |
| `locale-switcher.tsx` | en/zh switch keeping the query | `LocaleSwitcher` | 54 |
| `hero-summary.tsx` | H1 and stat row | `HeroSummary`, `HeroSummaryInner` | 132 |
| `date-pills.tsx` | Date preset pills with overflow "More" | `DatePills`, `getDateLabels` | 190 |
| `category-tabs.tsx` | Category tabs with overflow "More" | `CategoryTabs` | 136 |
| `mobile-filters.tsx` | Two `<select>` pills under 640 px | `MobileFilters` | 189 |
| `chip-filters.tsx` | The filters of `/concerts` and `/exhibitions`: chip strip, and one select under 640 px | `ChipFilters`, `ChipFiltersMobile` | 105 |
| `date-range-picker/index.tsx` | Date range picker (home, exhibitions, concerts): the draft, the dialog, its keys and events | `DateRangePicker` | 290 |
| `date-range-picker/picker-trigger.tsx` | Its button: chip or pill, range label, count | `PickerTrigger`, `TriggerVariant` | 93 |
| `date-range-picker/preset-chips.tsx` | Today, this weekend, next 7 and 30 days | `PresetChips` | 36 |
| `date-range-picker/range-calendar.tsx` | One month of days with the range's band | `RangeCalendar` | 134 |
| `date-range-picker/range-preview.tsx` | The line under the calendar: the range, or why it cannot be applied | `RangePreview` | 71 |
| `date-range-picker/picker-footer.tsx` | Clear, Cancel, Apply | `PickerFooter` | 54 |
| `time-section.tsx` | Morning/afternoon/evening or per-day sections | `TimeSections` | 257 |
| `event-grid.tsx` | Grid of `EventCard` | `EventGrid` | 30 |
| `event-card/index.tsx` | Event row: one link with the time, price, title, venue and categories; the click event | `EventCard` | 221 |
| `event-card/event-card-image.tsx` | Its picture or category icon, and the badge on it | `EventCardImage` | 80 |
| `event-card/event-card-actions.tsx` | Its save, report, calendar and share buttons, and which panel is open | `EventCardActions` | 246 |
| `event-card/overflow-sheet.tsx` | The phone's sheet with share, calendar and report | `OverflowSheet` | 101 |
| `event-card/card-action.ts` | Click handler of a control: does not follow the card's link | `cardAction` | 15 |
| `event-card/icons.tsx` | Icons of the buttons | `BookmarkIcon`, `FlagIcon`, `CalendarIcon`, 2 more | 72 |
| `load-more.tsx` | Load-more button | `LoadMore` | 23 |
| `report-modal.tsx` | Report sheet | `ReportModal` | 297 |
| `concert-rail.tsx` | Home concert rail | `ConcertRail` | 61 |
| `concert-card.tsx` | Concert rail card with badge | `ConcertCard` | 103 |
| `exhibition-rail.tsx` | Home exhibition rail | `ExhibitionRail`, `RAIL_MAX` | 62 |
| `exhibition-card.tsx` | Exhibition card, compact and row | `ExhibitionCard` | 159 |
| `exhibition-time-line.tsx` | Renders a `TimeDisplay` | `ExhibitionTimeLine` | 84 |
| `rail.tsx` | The shell of both home rails: header, scrolling row, "+N more" card | `Rail` | 123 |
| `rail-header.tsx` | Rail title and "See all N" | `RailHeader` | 50 |
| `json-ld.tsx` | All JSON-LD components | `EventListJsonLd`, `WebsiteJsonLd`, 7 more | 324 |
| `static-events.tsx` | Hidden crawler list of 20 events, in the order they come | `StaticEventsForCrawlers` | 82 |
| `browse-all-nav.tsx` | Server hub links | `BrowseAllNav` | 76 |
| `related-links.tsx` | Sibling cell links | `RelatedLinks` | 76 |
| `faq-anchor.tsx` | Opens the answer the hash names, and scrolls to it | `FaqAnchor` | 25 |
| `faq-details.tsx` | `<details>` item | `FaqDetails` | 39 |
| `analytics-init.tsx` | GA4 consent, first visit, attribution | `AnalyticsInit` | 99 |
| `ga4-script.tsx` | Wrapper over `@next/third-parties` GoogleAnalytics | `GA4Script` | 5 |
| `cookie-notice.tsx` | Consent banner | `CookieNotice` | 72 |
| `html-lang.tsx` | Keeps `<html lang>` on the locale | `HtmlLang` | 19 |
| `not-found-body.tsx` | 404 copy and link home, for both not-found pages | `NotFoundBody` | 32 |
| `not-found-page.tsx` | Root 404 page: nav, copy, locale read from the path after hydration | `NotFoundPage` | 64 |
| `not-found-page-lazy.tsx` | `lazy()` wrapper that keeps it out of every other page | `LazyNotFoundPage` | 30 |
| `scroll-to-top.tsx` | Floating scroll button | `ScrollToTop` | 43 |

### Library (`lib/`)

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `events/classify.ts` | Which rows run all day, how many cards a list makes, one row per exhibition | `isAllDayEvent`, `ALL_DAY_SOURCES`, `NO_TIME_SOURCES`, `getSingaporeHour`, `countRenderedEvents`, `dedupExhibitionEvents` | 225 |
| `events/display.ts` | Order within a section, the time line and the "New" badge of a card | `compareForDisplay`, `hasUsableImage`, `formatTime`, `formatDay`, `isNew` | 157 |
| `events/sections.ts` | The cards of a date view in order, and the sections they stand in, for `TimeSections` and for the pick of `prefetchHome`; the type of what the HTML leaves out | `orderCards`, `cardSections`, `hasDaySections`, `isSectionEnded`, `getRangeStartDateKey`, `dayAfter`, `LeftOut`, `NOTHING_LEFT_OUT` | 131 |
| `seo/event-schema.ts` | Event and breadcrumb JSON-LD | `buildEventSchema`, `buildBreadcrumbSchema`, `escapeJsonLd` | 289 |
| `event-card-view.ts` | What an event card shows: its badge, venue line and categories | `cardBadge`, `venueLine`, `categoryChips` | 58 |
| `format-date.ts` | Locale-aware `Intl` wrappers | `formatMonthDay`, `formatDateRange`, `localeToBCP47` | 51 |
| `date-range.ts` | The from/to range of a page and its URL params | `DateRange`, `parseRangeParams`, `isRangeActive` | 17 |
| `range-calendar.ts` | Rules of the date range picker: month grid, presets, bounds, draft after a tap, day cell | `nextDraft`, `draftStatus`, `draftPreview`, `dayCell`, `rangePresets`, `rangeBounds`, `buildMonthGrid`, `addDaysIso` | 162 |
| `schedule-pattern.ts` | Cadence text from `schedule_pattern` | `formatSchedulePattern` | 112 |
| `exhibition-time.ts` | Exhibition lifecycle state | `getTimeDisplay`, `TimeDisplay` | 56 |
| `exhibition-types.ts` | Exhibition type classifier and metadata, and the sections of the page and its markdown twin | `classify`, `groupByExhibitionType`, `EXHIBITION_TYPE_META` | 152 |
| `exhibition-filters.ts` | Exhibition filters as one table of key and rule, chip counts, visit dates, search | `EXHIBITION_FILTER_KEYS`, `matchesExhibitionFilter`, `exhibitionFilterCounts`, `visitWindowMs`, `overlapsVisit` | 66 |
| `museum-hours.ts` | Known venue hours, open-now | `getOpenStatus` | 117 |
| `concert-badge.ts` | Concert badge priority | `concertBadge`, `BADGE_TONE` | 165 |
| `concert-filters.ts` | Concert chip keys, scope, counts, those of the concerts the HTML leaves out, next night on an open page | `matchesConcertFilter`, `applyConcertScope`, `concertFilterCounts`, `addCounts`, `NO_CONCERTS_LEFT_OUT`, `upcomingConcerts` | 189 |
| `concert-rail-rank.ts` | Concert ranking, quota, dedup, and the home rail's pick | `rankConcertList`, `selectConcertRail`, `fillRailQuota`, `dedupConcerts`, `byStartAsc`, `CONCERT_RAIL_MAX` | 237 |
| `exhibition-rail-rank.ts` | The exhibitions of a list in the order of the home rail | `rankExhibitions` | 51 |
| `prefetch-home.ts` | First list and what it leaves out, concert rail and crawler list of `/`, `/events/{date}` and `/events/{date}/{category}` | `prefetchHome`, `EMPTY_PREFETCH` | 114 |
| `prerender-read.ts` | Stops the build of a deploy on a failed read, for the `catch` of a prerendered page | `stopDeployOnFailedRead` | 21 |
| `fetch-home-concerts.ts` | The concert reads of the rail: main and headliners, ranked | `fetchHomeConcerts` | 34 |
| `prefetch-concerts.ts` | The concerts in the HTML of `/concerts`, and the counts of those it leaves out | `prefetchConcerts`, `EMPTY_CONCERTS` | 62 |
| `fetch-first-events.ts` | The order of a date view, for its sections and for the lists that are cut: what starts in it, then what runs already, then what is over | `fetchFirstEvents`, `firstEventsFirst` | 119 |
| `fetch-exhibition-week.ts` | The week `/exhibitions` and its markdown twin list: `fetchAll` over `ALL_DAY_SOURCES`, one row per event | `fetchExhibitionWeek` | 34 |
| `ssg-constants.ts` | Prerendered dates, categories, labels, and the guards of a date or category param | `DATES`, `CATEGORIES`, `DATE_LABELS`, `isDateParam`, `isCategoryParam` | 58 |
| `sitemap-cells.ts` | The newest event of each `/events` page: rows by SGT date view and first known category | `bucketLastModified`, `bucketWindow` | 75 |
| `ssg-utils.ts` | Related-cell links | `generateRelatedLinks` | 51 |
| `page-metadata.ts` | Canonical, hreflang, openGraph, and the share image's address, size and alt text | `pageMetadata`, `absoluteUrl`, `SHARE_IMAGE`, `SITE_URL` | 64 |
| `render-clock.tsx` | Build-time clock, then live, or stopped at a mocked time | `RenderClockProvider`, `RenderClockOverride`, `useNow`, `useRenderClock` | 128 |
| `url-state.ts` | Hydration-safe query reads for prerendered pages, History API query writer, and both as filter state | `useRenderSearchParams`, `useUrlState`, `useUrlParam`, `useUrlRange`, `useHydrated`, `replaceSearchParams` | 120 |
| `use-scroll-lock.ts` | Page scroll lock while a modal or sheet is open | `useScrollLock` | 13 |
| `hooks/use-focus-trap.ts` | Tab stays in an open dialog, Escape calls back | `useFocusTrap` | 54 |
| `hooks/use-fit-count.ts` | How many pills fit in a row, and which go behind "More" | `useFitCount`, `splitForOverflow` | 73 |
| `hooks/use-latest.ts` | Newest value for a listener that subscribes once | `useLatest` | 17 |
| `hooks/use-media-query.ts` | Media query as state, false while hydrating | `useMediaQuery` | 24 |
| `hooks/use-anchored-position.ts` | Fixed popover position under its trigger | `useAnchoredPosition` | 40 |
| `breakpoints.ts` | The 640 px breakpoint, for handlers and media queries | `SM_MIN_PX`, `isSmViewport` | 7 |
| `url-utils.ts` | Share, outbound and UTM URLs | `buildShareUrl`, `buildOutboundUrl` | 75 |
| `legacy-redirects.ts` | 308 redirects used by `next.config.ts` | `LEGACY_REDIRECTS` | 31 |
| `calendar-utils.ts` | Google Calendar URL and ICS. 3 hours when no end is known, all-day with the last day included when no clock time is known (#439) | `buildGoogleCalendarUrl`, `downloadICS` | 178 |
| `saved-events.ts` | localStorage bookmarks | `toggleSaved`, `subscribeSaved` | 111 |
| `attribution.ts` | Session UTM capture | `captureInboundAttribution` | 79 |
| `consent-state.ts` | Consent cookie and notice keys | `deriveConsentState` | 54 |
| `source-utils.ts` | Source labels and URLs, and the measured date accuracy we publish | `prettySourceName`, `SOURCE_COUNT`, `DATE_ACCURACY` | 69 |
| `social-links.ts` | Social profile links | `SOCIAL_LINKS` | 16 |
| `image-loader.ts`, `image-variants.ts` | Image proxy loader and allowed widths | `imageLoader`, `CARD_IMAGE_WIDTHS` | 51, 26 |
| `supabase.ts`, `supabase-server.ts` | Browser singleton and server anon clients | `getSupabase`, `getServerSupabase` | 20, 10 |
| `admin/admin-day-pages.ts` | Days per page of `/admin/runs`, for the page and its route | `DAY_PAGE_SIZE_OPTIONS`, `DEFAULT_DAY_PAGE_SIZE` | 8 |
| `admin/admin-deepseek.ts` | DeepSeek date call for `ai-fix` and `session-audit`, with `max_tokens` and a typed "unavailable" reason | `askDateAnswer`, `ADMIN_DATE_MAX_TOKENS`, `UnavailableReason` | 88 |
| `admin/admin-fetch.ts` | fetch with session token, and the rule change the three rule pages send | `adminFetch`, `mutateRule` | 31 |
| `admin/admin-route.ts` | Makes an admin handler that runs only for an admin | `adminRoute` | 20 |
| `admin/contracts.ts` | What each admin route takes and answers, for the route and its page | `ConfirmRequest`, `RuleMutationRequest`, `AiFixResponse`, `SessionAuditResponse`, `RunsResponse`, 9 more | 149 |
| `admin/confirmed-sessions.ts` | What a confirmed time does to the stored sessions and the weekly pattern, and the stored time as form values | `fitSeries`, `timeFields`, `dayAndClock`, 2 types | 188 |
| `admin/failed-events.ts` | What the two AI routes do with the failed events of a run: which ones they ask about, what an answer writes, what became of each | `collectWork`, `fixFailedEvent`, `EventFix`, `WorkItem`, `ReportedRun` | 87 |
| `admin/extract-logic.ts` | Strip function wrappers from rule bodies | `normalizeExtractLogic` | 29 |
| `admin/occurrence-summary.ts` | Summarise occurrences for admin review | `summarizeOccurrences`, `isDateOnlyPlaceholder` | 106 |
| `admin/require-admin.ts` | Bearer and allow-list guard | `requireAdmin`, `AdminCheck` | 85 |
| `admin/review-queue.ts` | The two reads of `/admin/review`: a page of events, and the dates of its recurring ones | `readReviewPage`, `readOccurrences`, `REVIEW_FILTERS`, `ReviewEvent`, `ReviewFilter` | 107 |
| `admin/rule-sandbox.ts` | Runs a learned rule body behind `isRuleBodySafe` in an opaque-origin Worker with a timeout | `runRuleInSandbox`, `SandboxResult` | 80 |
| `admin/run-sessions.ts` | The model of `/admin/runs`: runs grouped into sessions and merged by source, one shape for a live or stored AI audit, labels | `groupSessions`, `mergeRunsBySource`, `AuditSummary`, 10 more | 204 |
| `admin/sanitize-untrusted.ts` | Scraped text for LLM prompts | `sanitizeUntrusted` | 25 |
| `admin/scraper-schedule.ts` | Re-export of scraper schedules | `getScraperSchedules` | 15 |
| `admin/session-audit.ts` | What `session-audit` stores in the report of a run and answers, without I/O | `auditedReport`, `summarise`, `AuditedRun`, `AuditedEvent` | 117 |
| `admin/supabase-admin.ts` | Service-role client | `getAdminSupabase` | 10 |
| `admin/unconfirmed-events.ts` | How the two AI routes leave a confirmed event alone | `readConfirmedIds`, `updateUnlessConfirmed` | 57 |
| `admin-email.ts` | The 503 and 429 of the three mail routes, and their send with its 502 | `openAdminMailbox`, `sendAdminEmail` | 59 |
| `api-answers.ts` | What the admin and mail routes answer when done or refusing | `ApiOk`, `ApiError` | 9 |
| `read-error.ts` | `readErrorMessage` from `@sg-today/supabase-client`, and the headers of a 503 for a failed public read | `readErrorMessage`, `READ_FAILED_HEADERS` | 4 |
| `require-env.ts` | Throw on missing env | `requireEnv` | 20 |
| `root-env.ts` | Load root `.env` for Next | `loadRepoRootEnv` | 119 |
| `production-guard.ts` | Refuse production Supabase and a remote E2E base URL in a local run (#69) | `refuseProductionSupabase`, `refuseRemoteBaseUrl`, `productionAllowed` | 43 |
| `forms/report-issues.ts` | The report form's issues and body, and the check its route runs | `REPORT_ISSUES`, `reportIssueLabel`, `parseReportPayload`, `ReportPayload` | 90 |
| `forms/feedback.ts` | The feedback form's fields, written by the form and read by its route | `writeFeedback`, `readFeedback`, `MAX_FILE_MB`, `FeedbackRequest` | 36 |
| `rate-limit.ts` | In-memory sliding window | `rateLimit`, `clientIp` | 45 |
| `escape-html.ts` | Email HTML escaping | `escapeHtml`, `httpUrlOrNull` | 72 |
| `email-validation.ts` | Email shape check | `isValidEmail` | 11 |
| `markdown/paths.ts` | The one table of paths with a markdown twin, for the middleware, `/api/md` and its 404, and the rewrite target | `parseMarkdownRoute`, `MarkdownRoute`, `MARKDOWN_PAGES`, `isMarkdownSupportedPath`, `markdownRewriteTarget` | 56 |
| `markdown/format.ts` | Event card, price, venue, when lines (a run of 18 hours or more, or with a last day and no end time, is printed as its span, and any run with the `allDay` option) | `formatEventCard`, `formatPriceLine` | 216 |
| `markdown/events.ts` | Home and `/events/*` markdown, with an "Ongoing" section after the days | `renderEventsMarkdown` | 117 |
| `markdown/concerts.ts` | `/concerts` markdown by month | `renderConcertsMarkdown` | 96 |
| `markdown/exhibitions.ts` | `/exhibitions` markdown by type | `renderExhibitionsMarkdown` | 47 |
| `markdown/static.ts` | About, FAQ, contact, privacy markdown | `renderFaqMarkdown`, 3 more | 138 |
| `markdown/tokens.ts` | `x-markdown-tokens` estimate | `estimateTokens` | 10 |

### i18n, config, scripts, messages

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `i18n/routing.ts` | Locales, prefix rule, alternates | `routing`, `localizedPath`, `buildAlternates` | 43 |
| `i18n/navigation.ts` | Locale-aware `Link`, `usePathname`, `useRouter` | re-exports | 15 |
| `i18n/request.ts` | next-intl request config | default | 13 |
| `middleware.ts` | Admin redirect, markdown rewrite, intl, headers, consent cookie | `middleware`, `config` | 132 |
| `next.config.ts` | Root env, production guard, image loader, redirects, next-intl plugin | default | 90 |
| `postcss.config.mjs`, `next-env.d.ts` | Tailwind v4 PostCSS plugin, Next's generated type references | default, n/a | 6, 6 |
| `playwright.config.ts` | E2E projects (the `gate` no-data check and `prewarm` run first), base URL, dev-server start, and the JSON report CI reads for the skip count (the specs are documented with the tests) | default | 113 |
| `scripts/check-prerender.mjs` | Build gate over the Vercel output | n/a | 240 |
| `scripts/check-ga4-page-views.mjs` | Manual check that GA4 counts each page view once | n/a | 108 |
| `scripts/prime-vercel-project.mjs` | `.vercel/project.json` stub | n/a | 36 |
| `scripts/check-link-imports.sh` | Bans `next/link` outside admin, run by `lint` | n/a | 29 |
| `messages/en.json`, `messages/zh.json` | UI strings, same key tree | n/a | 571, 571 |

## Data shapes

- `Event`, `Venue`, `CATEGORIES`, `isEventOver`, `sgtDayOf`, `parseDayRange` and its `DayRange`: `packages/types/src/event.ts`, `categories.ts` and `time.ts`.
- `getEvents(supabase, EventFilters)` and `getConcerts(supabase, ConcertQuery)` return `{ data, dbMatchCount, hasMore, nextOffset }`. Recurring rows carry `_occurrence_date` and `_parent_*`. Read `docs/web-architecture.md` section 2 before using `dbMatchCount`.
- Local types: `DateParam`/`CategoryParam` (`lib/ssg-constants.ts`), `DateRange` (`lib/date-range.ts`), `RenderClock` (`lib/render-clock.tsx`), `TimeDisplay` (`lib/exhibition-time.ts`), `ExhibitionClassification` (`lib/exhibition-types.ts`), `ConcertFilterKey`/`ConcertScope` (`lib/concert-filters.ts`), `OccurrenceSummary` (`lib/admin/occurrence-summary.ts`), `FaqSection` (`faq-data.en.tsx`).
- Tables read: `events`, `event_occurrences`, `venues` (through `getEvents` and `getConcerts`), `scraper_runs`, `date_format_rules`, `price_patterns`, `category_keywords`.
- Tables written, admin routes only: `events` (`confirm`, `ai-fix`, `session-audit`), `date_format_rules` (`confirm` insert, `rule-mutation`), `price_patterns` and `category_keywords` (`rule-mutation`), `scraper_runs.extraction_report` (`session-audit`, which adds `ai_resolved`, `ai_failed`, `ai_unavailable`, `ai_write_failed`, `ai_gone` and `ai_skipped_confirmed`), and `event_occurrences` (`confirm`, deletes only).
- `extraction_report` JSON: `ExtractionReport` in `@sg-today/types`, written by `apps/scraper/src/lib/health/extraction-report.ts`, read by `lib/admin/run-sessions.ts`, `app/admin/runs/run-card.tsx`, `ai-fix` and `session-audit`.
- Browser state: `sg-consent-default` cookie (middleware), `sg-today-cookie-notice` and `sg-today-first-visit` in localStorage, saved events (`SAVED_EVENTS_STORAGE_KEY`), attribution in sessionStorage.
- Env: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_EMAILS`, `ADMIN_EMAIL`, `RESEND_API_KEY`, `RESEND_FROM`, `DEEPSEEK_API_KEY`, `GITHUB_TOKEN`, `NEXT_PUBLIC_GA4_MEASUREMENT_ID`, `NEXT_PUBLIC_IMAGE_PROXY`, `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION`. The full list is in `docs/data-pipeline.md` section 4.

## Invariants and traps

- No public page may be edge SSR. A query param is read in the client through `useRenderSearchParams()` or `useUrlState()`, never during the render that hydrates, because one prerendered HTML is served for every query (#241). See `docs/deployment-and-ops.md` → "Prerendered pages".
- Segment config (`dynamic`, `generateStaticParams`, `runtime`, image `size`) must be a literal in the route file. Next reads it statically, so a shared helper can return data but cannot export these.
- Client components read the clock with `useNow()`/`useRenderClock()` while rendering, never `new Date()`. See "Render clock" in the same section.
- Filter URLs are written with the History API, never `router.replace()`. See "URL writes" in the same section.
- Every server next-intl call names its locale. See `docs/deployment-and-ops.md` → "Locale on prerendered pages".
- `check-prerender.mjs` fails the build on an empty data page, a wrong canonical, English chrome on `/zh`, or a missing GA tag. A prefetch `catch` calls `stopDeployOnFailedRead(error)` and leaves the list empty, not substituted: an empty category page passes the check (#567).
- Every `NEXT_PUBLIC_*` a prerendered page reads must be in `deploy.yml`'s build `env` (pinned in `apps/scraper/tests/ci-deploy-scope.test.ts`).
- The headline number comes from `countRenderedEvents`, never `dbMatchCount`. `hasMore` drives load-more. See `docs/web-architecture.md` section 3.
- Admin list reads page past PostgREST's 1,000-row clamp, and exhaustion follows the exact count. See `docs/web-architecture.md` section 1.
- Learned rule bodies are semi-trusted. A page runs one only through `runRuleInSandbox()`, never with `new Function` in the page's own window, which holds the admin session.
- `requireAdmin` is fail-closed on an empty `ADMIN_EMAILS`. It returns its verdict and stops nothing by itself, so a handler under `app/admin/api/` is always made with `adminRoute`. `tests/api-answers.test.ts` calls every handler on disk without a token and as a user who is not on the list.
- Internal links import `Link` from `@/i18n/navigation`. `scripts/check-link-imports.sh` checks it as part of `pnpm lint`.
- `components/date-range-picker/` cannot be used under `/admin`. It needs the next-intl provider and fires analytics.
- React's `useEffectEvent` throws on the site and passes every unit test: the App Router runs the React that Next bundles, which is older than the `react` in `node_modules` and has no such export. Use `useLatest` (`lib/hooks/use-latest.ts`).

## Overlap and duplication

- Admin routes: body parsing is inconsistent (WEB-23).
- Paging: the review occurrence read hand-pages (WEB-06).
- Markdown twins: those of home and `/events/*` read their events with `fetchFirstEvents`, apart from the pages' `prefetchHome` (#753). The order is the same (#810). `/exhibitions` and its twin share `fetchExhibitionWeek` and `groupByExhibitionType`, but fold the sparse types into "Other Experiences" in a different order: the page in section order, the twin as they come.
- Images: the four icons are one drawing (WEB-20).
- Helpers and config: the site origin (WEB-11), price labels (WEB-18), constant tables (WEB-24).
