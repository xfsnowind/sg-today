# E2E completion plan

This is step T6 of the [refactor test plan](refactor-test-plan.md), for [issue #69](https://github.com/xfsnowind/sg-today/issues/69). Before the web code is reshaped, every user-visible flow of the public site and the admin panel should have an E2E test that fails when that flow breaks. This document lists the flows, says which ones a test covers today, and lists the cases to add, fix or remove. It is a plan only. No test was written or run for it.

Static analysis on 2026-12-21 at commit `52680dfa`, rechecked on 2026-12-22 at commit `8318bc97` for the fixes of #236 to #244, #253 and #256 (in `apps/web/e2e` only `test14-prerender-hydration.spec.ts` changed). I read all 20 spec files, `prewarm.setup.ts`, `playwright.config.ts`, `e2e/README.md`, `docs/e2e-test-spec.md`, the e2e slice of the audit ([e2e-workers-packages.md](refactor-test-audit/e2e-workers-packages.md)) and the routes and components they drive. The only command I ran was `pnpm --dir apps/web exec playwright test --list`, which lists 82 tests in 21 files. A claim marked **(inferred)** comes from reading code. I did not run it.

## Overview

| Measure | Count |
| --- | --- |
| Tests today | 82 in 21 files: 70 desktop, 11 mobile, 1 prewarm |
| Tests that can `test.skip` on missing data | 17 (test8 5, test9 3, test4-mobile-exhibitions 3, test13 4, test13-mobile 2) |
| Steps that `return` early and still count as passed | 60+ sites (listed per file in [Inventory](#1-inventory)) |
| User-visible flows mapped | 107 |
| Covered | 39 |
| Partly covered | 29 |
| Not covered | 39 |
| Cases to add | 47: Tier 1 26, Tier 2 17, Tier 3 4. E2E-20 is retired: test13 covers it |
| Existing tests or steps to fix or remove | 25, plus 3 reviewed and kept (X-23, X-25, X-28) |

The main points, with a link to each section:

1. **The suite can pass when the database returns nothing.** Most home-page steps return early on an empty page, and nothing fails the run when Supabase is empty or not configured. The first addition is a gate (E2E-01) that fails the run when the data is missing. See [Order](#7-order).
2. **Several refactor targets cite E2E tests that do not test them.** SWC-10 cites `test4-mobile` for the mobile overflow sheet, but no spec opens that sheet. SWC-16 cites the `test3` report modal step, but that step never submits, never checks that the modal closed, and is likely clicking the Share button instead of Report **(inferred)**. SWC-01's recovery chips and SWC-04's empty and error states have no E2E test at all. See [Cases to add](#5-cases-to-add).
3. **Home client states can be made deterministic cheaply.** The home page and `/concerts` refetch from Supabase in the browser once the page has hydrated. A Playwright `page.route` mock on the Supabase REST endpoints therefore controls what the user ends up seeing. `/exhibitions` and all server HTML do not refetch in the browser, so those still need live data behind the gate. See [Data dependence](#4-data-dependence).
4. **One bug class is only visible against the production build.** On 2026-12-02 filter URLs failed to commit in production, and CI runs E2E only against the dev server. A small `@prod` subset is needed before SWC-01 and SWC-13 reshape the URL writes (E2E-25).
5. **The spec has drifted from the code in both directions.** See [Spec drift](#3-spec-drift).
6. **Admin UI flows can run in a browser with no real account.** `test15-admin-rule-sandbox` already does it: it mocks GoTrue and the REST reads with `page.route` and signs in through the login form. The server guard is covered by a no-bearer 401 request test. See [Admin](#admin-sign-in).

Sections: [1 Inventory](#1-inventory) · [2 Flow map](#2-flow-map) · [3 Spec drift](#3-spec-drift) · [4 Data dependence](#4-data-dependence) · [5 Cases to add](#5-cases-to-add) · [6 Cases to fix or remove](#6-cases-to-fix-or-remove) · [7 Order](#7-order) · [8 Not determined](#8-not-determined)

## 1. Inventory

"Early return" means a `return` inside a test or step that leaves the test passing. "Impl" means an assertion or locator tied to implementation detail (Tailwind classes, DOM shape) where a role, label or URL would carry the same behaviour.

| Spec | Project | Tests | Flows covered | Skip / early return (`file:line`) | Impl-tied assertions (`file:line`) |
| --- | --- | --- | --- | --- | --- |
| `test1-morning-audit` | desktop | 1 | nav chrome, hero H1 + stat baseline, weekday pill set, category tabs + overflow, no Ended at 8am, exhibitions rail header, logo alignment, cards + collapse, no h-scroll, sticky bar, scroll-to-top | early return :115, :133, :141, :200. Conditional assert :185. `:37-38` body regex also matches the empty-state copy "No events today" | `div.hidden.sm\:block` :59, :79. Orange-gradient class :72. `.sticky` :54, `.sticky.top-14` :177. `div.absolute.right-0 button` :88. `opacity-100`/`opacity-0` :202, :206 |
| `test2-evening-audit` | desktop | 1 | hero, weekday pills, Ended badges, exhibitions Closed, sold-out dimming, tomorrow no Ended, sticky + scroll-to-top | early return :41, :46, :66, :76. Conditional :49, :117. Tautology :59 (`if (n>0) expect(n>0)`). `:88` `toHaveCount(0)` also passes on an empty page | DOM walk `..`/`..` :51. Class contains `opacity` :80. `div.hidden.sm\:block` :31. `.sticky.top-14` :109. `opacity-100` :119 |
| `test3-filters-search-modal` | desktop | 2 | date-pill URL sync, category URL sync, combined filter, search debounce + mid-typing race, search ANDs category (tab state only), no-match copy, Load More probe, report modal (see note), Sat/Sun Next Week swap | cannot fail: :97 (polls for "Today", which the pill row always renders), :108-109 (`Array.isArray`), :175 (regex matches the page before search), :229 (`>=`). Early return :253, :261. Conditional :224, :267, :273, :278, :286 | `div.hidden.sm\:block` :33, :168, :302. Orange-gradient class :45, :115, :151. **Note:** the report-button locator at :257-260 is `'[aria-label*="Report"], button'` filtered to SVG buttons, then `.last()`. In DOM order the last SVG button in a card is desktop Share (`event-card.tsx:697`), so the step most likely opens Share and the modal checks never run **(inferred)** |
| `test4-mobile` | mobile | 1 | hero stat baseline, `<select>` filters + URL, sticky bar, section bottom toggle, search overlay (see note), scroll-to-top | early return :88, :115, :120, :137. The search step :110-125 has no `expect` at all | `.sticky.top-14 div.sm\:hidden` :39. `div.hidden.sm\:block` :47. `nav button` first :114. `opacity-100` :140 |
| `test4-mobile-exhibitions` | mobile | 3 | sticky strip, touch-target floor, Last chance scroll, sheet geometry, backdrop, z-index, backdrop dismiss, preset Apply, draft stays local | skip :37, :104, :200. Early return :80. Conditional :93 | `.h-1.w-10` drag handle :132. `bg-black` class scan :147. `.overflow-x-auto` :83. `.sticky.top-14` :44. `scrollLeft` is read right after it is assigned (:89-90). If the rail scrolls smoothly, that read returns the old value, the same trap test13-mobile:189-194 describes **(inferred)** |
| `test5-ssg-routes` | desktop | 7 (loop) | 7 `/events/{date}/{category}` cells: 200, h1, nav, footer, active tab | none | none |
| `test6-about-contact` | desktop | 3 | /about copy + link, contact form happy path (stubbed `/api/contact`), category options, footer links | none | none. The prewarm `goto("/contact")` at :18 predates `prewarm.setup.ts` and is redundant |
| `test7-faq` | desktop | 3 | FAQ sections, takedown deep link, `?category=` valid and bogus, footer link | none | none |
| `test8-exhibitions` | desktop | 8 | home rail (see-all, end card, equal heights, lifecycle order, cf-image), /exhibitions hero, chrome, cf-image, back links, sticky + blur, chips, zero-hide, filter applies to Last chance, type sections, empty filter, visibility predicate, in-place search | skip :22, :221, :260, :270, :412, :420, :437. Early return :38, :50, :66, :75, :124, :129, :147, :162, :203, :310, :312, :349 | `div.snap-start > a` :48, :64. `span.tabular-nums` :130. `.sticky.top-14` :219. Computed colour "is truthy" :125-127 cannot fail. Step :196-207 duplicates the test at :433 |
| `test9-exhibitions-popover` | desktop | 3 | scaffold, bounds, anchor, scroll re-anchor, preset on calendar, restart, nav clamp, Apply / Cancel / outside / Escape, Clear, reopen resets draft | skip :137, :257, :325 | none (uses `data-date-range-popover`, roles and `aria-pressed`) |
| `test10-i18n` | desktop | 9 | locale URL shape, nav + footer switcher, cookie, no auto-redirect, `/zh/admin` redirect, query kept on switch, hreflang on `/`, `/zh` link prefix, `/zh/concerts` copy | conditional :237 | the cookie URL is hard-coded to `http://localhost:3000` at :87, so under `PLAYWRIGHT_BASE_URL` the cookie is never sent and the test passes without testing anything |
| `test10-link-headers` | desktop | 3 | Link headers, `*.pages.dev` noindex, robots Content-Signal | none | none |
| `test10-mobile-i18n` | mobile | 2 | mobile switcher both ways, cookie | none | none |
| `test11-markdown-negotiation` | desktop | 7 | md on `/`, HTML without the header, about/faq/contact/privacy, exhibitions, `/events/today/music`, unsupported path, multi-value Accept | none | none |
| `test12-home-date-range` | desktop | 2 | trigger placement, scaffold, bounds, tap-tap Apply, pills deselect, day grouping, pill clears range, URL preload, Clear | early return :132 | `bg-gradient` class :118, :144, :186. `.sticky.top-14` :58 |
| `test12-mobile-home-date-range` | mobile | 2 | trigger in filter row, sheet shape, Apply, Custom dates sentinel, preset clears range, URL preload | none | `.sticky.top-14` :49 |
| `test13-concerts` | desktop | 6 | /concerts hero, chrome, self-hiding link, grid, overflow, server-HTML headliners, srcset widths, cf-image, Sports Hub split, ordering, crawler text, JSON-LD; chips + deep link + unknown filter; counts follow search; show-dates picker; malformed `?from=`/`?to=` render the page, not the error page; home concert rail | skip :274, :383, :492, :598. Early return on empty data :83, :96, :115, :128, :147, :162, :164, :177, :193, :197, :199, :207, :236, :251, :307, :349, :546, :574, :644, :657, :681, :712, :730 | `div.sticky.top-0 .hidden.sm\:flex` :282. :256 repeats :253. :742-749 extracts badges with the vocabulary regex, then asserts they are in the same vocabulary |
| `test13-mobile-concerts` | mobile | 3 | pill replaces strip, touch floor, overlay covers pill, options + counts, select commits + clears, deep link, sticky bar, home rail touch scroll | skip :34, :118, :127. Early return :175, :199, :204 | the comment at :192-194 says the Last chance rail no longer exists. It does: `last-chance-rail.tsx:19` labels it "Last chance — …" |
| `test14-prerender-hydration` | desktop | 13 (loop) | `/`, `/events/today`, `/exhibitions`, `/concerts`, `/zh` hydrate with no mismatch 53 h after render. Five filtered URLs on `/`, `/concerts` and `/exhibitions`, served the build's query-less HTML, hydrate with no mismatch and then apply the URL. A filtered full load of `/` sends one events round, carrying the URL's filters | none. The commit-settle poll in `expectCleanHydration` (:81-99), which the first ten tests share, times out on `/zh` under full parallel load (X-27) | a round is recognised by the concert-rail read's query string, `order=on_sale_at` with no `source=` (:184-187), so a change to that query breaks the count, not the page (X-28) |
| `test15-admin-rule-sandbox` | desktop | 2 | admin sign-in through the login form (GoTrue and REST mocked), review editor Test Rule and rules Run preview: a rule body cannot read the session token, a `sendBeacon` sends nothing, a busy loop is cut off after 2 s, a normal rule still returns its result | none | `input[type="email"]` and `input[type="password"]` :120-121. `locator("textarea")` :147, `locator("pre")` :148 |
| `prewarm.setup.ts` | prewarm | 1 | compiles routes before the timed tests, `/admin/login`, `/admin/review` and `/admin/rules` included (asserts nothing, by design) | n/a | n/a |

## 2. Flow map

Status: **C** covered, **P** partly covered (what is missing is named), **N** not covered. "Case" points to [section 5](#5-cases-to-add) or [section 6](#6-cases-to-fix-or-remove).

### Home `/` (desktop unless marked)

| # | Flow | Status | Evidence / what is missing | Case |
| --- | --- | --- | --- | --- |
| F01 | Nav chrome: logo, search, feedback, Concerts/Exhibitions links, saved counter | P | logo, search and feedback at test1:22. Saved counter and the nav links clicked from home are not covered | E2E-16, E2E-28 |
| F02 | Hero H1 + headline number | P | the text and the presence of a number at test1:32. Nothing asserts the number equals the cards on screen (`countRenderedEvents`) | E2E-11 |
| F03 | Weekday pill set, Today active | C | test1:58 (class oracle) | X-02 |
| F04 | Sat/Sun swap This Week for Next Week | C | test3:301 | — |
| F05 | Date pill switching (tomorrow, weekend, week, past) | P | URL at test3:40-115. The week content check cannot fail (:97, :108). Past checks only URL + class | E2E-09, X-05 |
| F06 | Category tabs incl. "More" overflow, URL sync | C | test3:117-134, test1:78 | — |
| F07 | Combined filter, then reset to defaults | P | combined at test3:137. The reset is a `goto`, not clicks (:143) | X-09 |
| F08 | Time-of-day sections: order, counts, no Ended in the morning | P | only "no Ended" at test1:106 | E2E-08 |
| F09 | Evening: Ended sections dimmed, active section first | P | vacuous, test2:39-60 | E2E-08, X-03 |
| F10 | Tomorrow has no Ended badge | P | test2:85, passes on an empty page | E2E-08 |
| F11 | Multi-day grouping (weekend, week, next week) | P | weekend at test3:71, next week at test3:341, week vacuous | E2E-09 |
| F12 | Custom range picker (desktop) | C | test12:51, :152 | — |
| F13 | Custom range sheet (mobile) | C | test12-mobile:41, :110 | — |
| F14 | Card anatomy: time badge, venue, tags, price, Free | N | test1:135 checks only that a heading is visible | E2E-08 |
| F15 | Sold-out card dimmed and sorted last | P | class contains `opacity`, test2:74 | E2E-08, X-04 |
| F16 | Section collapse / expand (top and bottom controls) | P | test1:131, test4-mobile:86, both early-return | E2E-08 |
| F17 | Exhibitions rail | C | test8:16 (skips when empty) | — |
| F18 | Concert rail | C | test13:570 (skips when empty) | — |
| F19 | Search: debounce, `?search=`, ANDs category, mid-typing value | P | value at test3:188, tab state at :203. The URL `?search=` and the result set are not asserted (:175 cannot fail) | E2E-05, X-06 |
| F20 | Search no-match: copy, Clear search, Search all dates | P | visible at test3:209-210. Neither button is clicked | E2E-05 |
| F21 | Ended badge on cards during a search | N | — | E2E-10 |
| F22 | Search answered by the concert rail, so no "No matches" | N | stays at unit level (`home-page.test.tsx` "the concert rail follows the search"). Separating the three `events` reads in a route mock would tie the test to the query shape SWL-02 changes | — |
| F23 | Search from a non-self-filtering page routes to home, keeps `/zh` | N | — | E2E-06 |
| F24 | `/` keyboard shortcut focuses search | N | — | E2E-05 |
| F25 | Browse empty state "Nothing here yet" + 3 recovery chips | N | unit only (`home-page.test.tsx`). Each chip commits date and category in one `applyFilters` call | E2E-02 |
| F26 | Fetch error + Retry + contact link | N | — | E2E-03 |
| F27 | Loading overlay (`role="status"`) | P | used only as a wait (test2:107, test3:337). Never asserted to appear | E2E-04 |
| F28 | Load More | P | conditional, and `>=` cannot fail (test3:224-230) | E2E-12, X-07 |
| F29 | Report modal: open, pick issues, details, submit, success, error, three ways to close | N | test3:238-296 asserts nothing reliable (see Inventory) | E2E-13, X-08 |
| F30 | Mobile "More actions" sheet (share, calendar, report) | N | — | E2E-14 |
| F31 | Add to Calendar: Google URL, `.ics` download | N | — | E2E-15 |
| F32 | Share (native or WhatsApp fallback) | N | — | E2E-15 |
| F33 | Save event: toggle, nav counter, survives reload | N | — | E2E-16 |
| F34 | Card click-out: http(s) href with UTM, `target=_blank`, unsafe URL is not a link | N | — | E2E-17 |
| F35 | Sticky filter bar (desktop) | C | test1:176 (conditional on page height) | X-12 |
| F36 | Scroll-to-top shows, scrolls, hides | P | test1:194 and test4-mobile:129 return early on short pages. test2:117 is conditional | X-11 |
| F37 | Mobile `<select>` filters | C | test4-mobile:46 | — |
| F38 | Mobile sticky bar | C | test4-mobile:71 | — |
| F39 | Mobile search overlay | N | test4-mobile:110-125 has no `expect` | E2E-07, X-10 |
| F40 | Mobile single-column grid | N | — | E2E-38 |
| F41 | Layout: logo aligns with H1, no horizontal scroll | C | test1:122, :166 | — |
| F42 | Under `?mockDate=`, card labels use the mock clock (SWC-03) | N | — | E2E-10 |

### Event cells `/events/*`

| # | Flow | Status | Evidence / what is missing | Case |
| --- | --- | --- | --- | --- |
| F43 | `/events/{date}/{category}` loads with the active tab | C | test5:24 (7 of 40 cells) | — |
| F44 | `/events/{date}` date-only page | P | hydration only (test14:101) | E2E-28 |
| F45 | Related Events and Browse all links navigate | N | — | E2E-28 |
| F46 | BreadcrumbList / EventList JSON-LD, crawler list on cells | N | covered for `/concerts` only (test13:213) | E2E-28 |
| F47 | Invalid cell `/events/bogus`, `/events/today/bogus` returns 404 | N | `notFound()` at `events/[date]/[category]/page.tsx:90` | E2E-31 |
| F48 | Legacy 308 redirects (`/events`, `/events/this-weekend/...`) | N | unit only (`tests/lib/legacy-redirects.test.ts`) | E2E-32 |

### `/exhibitions`

| # | Flow | Status | Evidence / what is missing | Case |
| --- | --- | --- | --- | --- |
| F49 | Hero, chrome, back links | C | test8:110 | X-15 |
| F50 | Chip filters (desktop) | C | test8:254 | — |
| F51 | Mobile filter `<select>` changes the filter | N | geometry only (test4-mobile-exhibitions:61) | E2E-21 |
| F52 | Visit-date popover (desktop) | C | test9:134, :254, :320 | — |
| F53 | Visit-date bottom sheet (mobile) | C | test4-mobile-exhibitions:99, :194 | — |
| F54 | Last chance rail follows the chip | P | test8:308, conditional on a Free chip and on Last chance rows | live data, kept |
| F55 | Recently ended archive shows and expands | P | absence only (test8:381) | E2E-43 |
| F56 | Empty filter copy | C | test8:364 | — |
| F57 | Nav search filters in place | C | test8:433 | X-14 |
| F58 | Sticky strip + blur | C | test8:215 | — |
| F59 | Card status pill (Open now / Closed) and time line | P | test2:70 finds some "Closed" text anywhere on the page | E2E-44 |

### `/concerts`

| # | Flow | Status | Evidence / what is missing | Case |
| --- | --- | --- | --- | --- |
| F60 | Structure, chrome, JSON-LD, headliners in server HTML | C | test13:39 (10 steps return early on an empty page) | X-17 |
| F61 | Chips, deep link, unknown filter | C | test13:269 | — |
| F62 | Chip counts follow the search | C | test13:376 | — |
| F63 | Show-dates picker (180 days, no presets) | C | test13:486 | — |
| F64 | Mobile filter pill | C | test13-mobile:27, :113, :168 | X-18 |
| F65 | Malformed `?from=abc` renders without an error (SWC-13) | C | test13:563 (`from=abc`, `to=abc`, `from=2026-13-01`). The inverted pair is dropped by `parseRangeParams`, unit-tested in `date-range-picker.test.tsx` | — |
| F66 | Sports Hub section split | P | test13:161, conditional on Sports Hub rows | live data, kept |

### Content pages, forms, chrome

| # | Flow | Status | Evidence / what is missing | Case |
| --- | --- | --- | --- | --- |
| F67 | `/about` | C | test6:14 | X-19 |
| F68 | `/faq` accordion + takedown deep link | C | test7:14 | — |
| F69 | `/contact` form, `?category=` | P | happy path at test6:40, query at test7:44. The error and rate-limit states are not covered | E2E-36 |
| F70 | `/feedback` form: fields, attachments, too-large message, submit | N | only the markdown fallthrough touches `/feedback` (test11:82) | E2E-27 |
| F71 | `/privacy` page + "Reset cookie preferences" | N | markdown twin only (test11:43) | E2E-33 |
| F72 | Cookie notice: shows, dismisses, stays dismissed | N | — | E2E-34 |
| F73 | Footer links | C | test6:83, test7:63 | X-19 |
| F74 | Unknown path shows the 404 page with a link home | N | — | E2E-31 |

### Locales

| # | Flow | Status | Evidence / what is missing | Case |
| --- | --- | --- | --- | --- |
| F75 | Switcher in nav, footer and mobile nav, cookie set | C | test10-i18n:33, :119, test10-mobile-i18n:22, :48 | — |
| F76 | No auto-redirect with the locale cookie | P | cookie host hard-coded (test10-i18n:87) | X-16 |
| F77 | Query string kept on switch | C | test10-i18n:142 (`/exhibitions` only) | E2E-30 |
| F78 | hreflang alternates | C | test10-i18n:160 (`/` only) | E2E-39 |
| F79 | Internal links keep `/zh` | C | test10-i18n:187, :243 | — |
| F80 | `/zh` home: Chinese pills, filters stay on `/zh` | N | hydration only (test14) | E2E-30 |
| F81 | `/zh/events/*` cells | N | never visited | E2E-29 |
| F82 | `/zh/exhibitions` content (Free badge, SWC-21) | P | switcher only | E2E-22 |
| F83 | `/zh/concerts` | C | test10-i18n:211 | — |
| F84 | `/zh/about`, `/zh/faq`, `/zh/contact`, `/zh/feedback`, `/zh/privacy` | N | only the footer `href` (test10-i18n:197) | E2E-35 |
| F85 | `<html lang>` follows the locale | N | — | E2E-35 |

### Machine-readable surfaces and prerender

| # | Flow | Status | Evidence / what is missing | Case |
| --- | --- | --- | --- | --- |
| F86 | Markdown negotiation for every supported path | P | test11 does not request `/concerts`, `/events/{date}`, an invalid cell, or `?from=&to=` | E2E-23 |
| F87 | Link headers, `*.pages.dev` noindex | C | test10-link-headers:13, :31 | — |
| F88 | robots.txt Content-Signal | C | test10-link-headers:47 | — |
| F89 | sitemap.xml, llms.txt, feed.xml, data-sources.txt | N | unit only | E2E-37 |
| F90 | OG / Twitter image, icons, manifest | N | — | E2E-46 |
| F91 | `sg-consent-default` cookie from `cf-ipcountry` | N | middleware.ts:41, :91 | E2E-45 |
| F92 | Hydration survives the build-to-visit clock gap | P | 5 routes, desktop only (test14:101). The content pages, the cells, `/zh/exhibitions` and `/zh/concerts` are not checked | E2E-26 |
| F93 | Filter URL writes commit in the production build | N | dev server only. See `docs/deployment-and-ops.md` §4, "URL writes" and "E2E against the production build" | E2E-25 |
| F94 | `?mockDate=` is ignored in production | N | no automated test anywhere (mock-date plan 11.1) | E2E-25 |
| F95 | Canonical + hreflang per page family | P | `/` only. `check-prerender.mjs` checks canonical at build | E2E-39 |
| F106 | A prerendered page opened with a query string hydrates with no mismatch, then applies the URL | C | test14:161: `/` with `date`+`category`, `from`+`to` and `search`, `/concerts` and `/exhibitions` with `filter`, a range and `search`, desktop only. The `/zh` twins, the nav `SearchBar` on other pages and the mobile project are not checked | E2E-26 |
| F107 | A filtered full load of `/` fetches the events once, with the URL's filters | C | test14:189 (`category`, `search`, both) | X-28 |

### Admin `/admin/*`

| # | Flow | Status | Evidence / what is missing | Case |
| --- | --- | --- | --- | --- |
| F96 | `/zh/admin*` redirects to `/admin*` | C | test10-i18n:105 | — |
| F97 | Signed-out visit redirects to `/admin/login` | N | `admin/layout.tsx:13-23` | E2E-40 |
| F98 | Login: error message, success goes to `/admin/review` | P | success through the form at test15:118 (mocked `/auth/v1/token`). The error message is not covered | E2E-41 |
| F99 | Admin API refuses a request with no bearer token | N | unit only (`require-admin.test.ts`, `api-*.test.ts`) | E2E-24 |
| F100 | Review queue: list, filter, paging, editor save | P | one mocked row opens the editor at test15:146. Filter, paging and save are not covered | E2E-42 |
| F101 | Rules, category keywords, price patterns: list, paging, toggle, delete with confirm | P | `/admin/rules` renders one mocked rule at test15:192. Paging, toggle, delete and the other two tables are not covered | E2E-42 |
| F102 | Runs: sessions, day paging, date filter, audit buttons, trigger, load-error alert | N | unit only (`admin-runs-*.test.tsx`) | E2E-42 |
| F103 | Scrapers schedule table | N | — | E2E-42 |
| F104 | Logout | N | — | E2E-42 |
| F105 | Rule sandbox: Test Rule on review and Run preview on rules run the body in an opaque-origin Worker (`lib/rule-sandbox.ts`) | C | test15:136, :187 | — |

## 3. Spec drift

### Cases in `docs/e2e-test-spec.md` with no test

| Spec section | Case with no test |
| --- | --- |
| Test 1 (:34-95) | inactive pill and tab styling, emoji per tab, section header icon + count, section order, card anatomy, price badge and "Free", closed-card opacity, glassmorphism on home, flex-wrap |
| Test 2 (:104-144) | section opacity + DOM order, After Dark first, evening times, closed-card opacity, sold-out grayscale + sort, "click After Dark while sticky" |
| Test 3 (:153-291) | weekend/week day icons and Today/Tomorrow labels, exhibitions absent on weekend/week, Past h1 muted, arts tags on cards, loading overlay, result set under search, report submit / success / Done / close, calendar button |
| Test 4 (:302-331) | glassmorphism, h1 scrolled away, single-column grid, search overlay behaviour |
| Test 5 (:351-364) | active date pill, BreadcrumbList JSON-LD, Related Events links |
| Summary rows 9 and 12 (:380, :382) | resize re-anchor (only scroll is tested, test9:184), hover band preview |
| `e2e-mock-date-test-plan.md` 7.4, 7.5, 10.1-10.4, 11.1 | Friday extended hours, Science Centre Monday, year boundary, midnight, mockDate ignored in production |

### Statements the code has moved past

| Spec says | Code and tests say |
| --- | --- |
| h1 "What's on today (Thu, 24 Apr)" (:40, :107) | "Things to do in Singapore … today", with no mock-date suffix (test1:34, test2:24) |
| 2026-04-24 is a Thursday (:19-21) | it is a Friday (test1:14, test2:14) |
| empty search shows "No events found" (:248) | "No matches for …" + "Clear search" (test3:209) |
| search bypasses the category (:237, :240-243) | search ANDs with the category since 2026-08-26 (`home-client.tsx:385-392`, test3:190). `docs/web-architecture.md` §3 line 32 still says "Search is global — bypasses category filter" |
| 7 report chips | test3:269 asserts at least 5 |
| Load More appears over 200 events (:256) | under `fetchAll` the gate is `hasMore`, i.e. page fullness or the safety cap (`docs/web-architecture.md` §2) |
| Test 6, 7, 8, 9, 4b, 12, 12m | appear only as one-line rows in the summary table. They have no body section |
| `e2e/README.md` §7 names test9 as the canonical `setDateInput` site | test9 has no date inputs any more |
| `e2e/README.md` §10 mobile routing `/test4-mobile/` | config uses `/test\d+-mobile/` (playwright.config.ts:43) |
| `CLAUDE.md` "55 Playwright tests across 16 specs", `deployment-and-ops.md` §4 the same | 82 tests in 21 files (`playwright test --list`) |

### Tests with no spec entry

- Whole files: `test10-i18n`, `test10-mobile-i18n`, `test10-link-headers`, `test11-markdown-negotiation`, `test13-concerts`, `test13-mobile-concerts`, `test14-prerender-hydration`, `test15-admin-rule-sandbox`.
- Steps: test1 logo alignment (:122), stat baseline (:32), no h-scroll (:166). test3 mid-typing race (:177-188). test8 and test13 image URL `r=cf-image` and srcset widths (test8:84, :146, test13:127, :146). test13 server-HTML headliners (:114, :608). test13 malformed `?from=`/`?to=` (:563).

**Proposal.** Rewrite the spec as one table per spec file, each row naming its `file:line`, and add every new case below to it in the same commit as the test. Do not keep prose that no test checks.

## 4. Data dependence

The suite runs against the live production Supabase (CI `ci.yml:116-120` passes only the URL and anon key). That has three consequences. Content changes daily. The 03:00 scrape can overlap a run (`docs/deployment-and-ops.md` §4). An empty or unconfigured database turns most home steps into silent passes.

### What each approach can reach

| Approach | Reaches | Cannot reach | Cost |
| --- | --- | --- | --- |
| **Data-sentinel gate** (setup project) | every spec: fails the run instead of skipping | — | ~40 lines. One extra project in `playwright.config.ts` that `desktop` and `mobile` depend on |
| **`page.route` on Supabase REST** (`**/rest/v1/events*`, `**/rest/v1/event_occurrences*`) | anything rendered by a browser refetch: home `HomeClient` (refetches once hydrated, with the URL's filters, `home-client.tsx:485-496`) and `/concerts` (`concerts-client.tsx:99-103`). The client-side transforms in `getEvents` (ended policy, occurrence flatten, merge) still run on the fixture | server HTML, JSON-LD and crawler text, and `/exhibitions`, which does not refetch in the browser (no `getEvents` in `exhibitions-client.tsx`). Also bypasses the PostgREST predicates, so it cannot test query correctness | a fixture module (`e2e/fixtures/events.ts`) plus a `mockEvents(page, rows)` helper that answers every `events` request with the same rows and sets `content-range` for `count: "exact"`. Answering every request the same way keeps it out of SWL-01/SWL-02's query shape. Dispatching per query would tie it to that shape |
| **`page.route` on same-origin APIs** (`/api/contact`, `/api/feedback`, `/api/report-event`, `/admin/api/*`) | form success / error / 429 states, request payload shape | the route handler itself (unit-tested) | trivial, already done in test6:42. Required in CI: E2E has no `RESEND_API_KEY`, so the real routes return 503 (`report-event/route.ts:58-63`) |
| **Dev clock `?mockDate=`** | home sections, pills, picker bounds, rails, and client `getEvents` window (`events.ts:225`) | `EventCard`, `CollapsibleSection` sort and `HeroSummary` read the real clock (SWC-03 **(inferred)**). Ignored in production builds | free |
| **`page.clock.setFixedTime`** | browser clock for prerender-gap tests (test14) and for `/exhibitions`/`/concerts` pickers | the server's clock | free |
| **Seeded shadow Supabase** (`supabase start` + seed SQL, as `docs/deployment-and-ops.md` §2 does for the scraper) | everything, including server HTML and the real PostgREST predicates | — | Docker inside the Playwright container job, migrations on each run, a seed to maintain, several minutes per run. Not recommended now |

### Recommendation per kind of flow

| Kind of flow | Approach | Why |
| --- | --- | --- |
| Precondition for all flows | sentinel gate (E2E-01) | an empty DB must fail, not skip |
| Home result states: loading, error, browse empty + chips, no-match, load more, headline count | `page.route` fixture, no dispatch, plus `?mockDate=` | final state is fully set by the mock. Empty and error need no fixture rows at all |
| Home time rendering: sections, Ended, sold-out order, collapse, multi-day grouping, card anatomy | `page.route` fixture + `?mockDate=` | rows with fixed SGT times and a fixed clock give exact expected output. Fixture dates must sit before the real date so the concert rail's freshness filter drops them, or the assertions must be scoped to the time sections |
| Card actions: report, sheet, calendar, share, save, click-out | `page.route` fixture (a few rows with known URLs) + stubbed `/api/report-event` | a known `source_url` is needed to assert the outbound URL and the `javascript:` case |
| `/concerts` client behaviour (malformed range, chips) | live data, or the fixture where exact counts matter | it refetches, so a fixture works there too |
| `/exhibitions`, server HTML, JSON-LD, crawler text, cf-image URLs | live data behind the gate, shape assertions only (README §8) | `page.route` cannot touch the server render |
| Query correctness (window bounds, category `contains`, search on Query 2) | not E2E. A contract test of `getEvents` against the shadow Supabase, as the audit recommends | a browser test that mocks REST cannot see a wrong predicate |
| Headers, markdown, redirects, 404s, locale routing, admin 401 | `request` fixture, no data | already deterministic |
| Production-only behaviour (URL commits, mockDate ignored) | `@prod` project against `wrangler pages dev` of `build:cf` output (E2E-25) | the dev server renders per request and never shows the 2026-12-02 bug |

### Admin sign-in

Recommendation: **mock at the browser boundary, and keep the server guard at unit level plus one 401 request test.**

- The layout gates on `getSupabase().auth.getUser()` (`admin/layout.tsx:14-22`), which calls GoTrue's `/auth/v1/user`. `test15-admin-rule-sandbox` shows what works: `mockBackend` (test15:87) answers `/auth/v1/token` with a session and `/auth/v1/user` with a fake user, and `/rest/v1/*` with fixtures plus a `content-range` header. `signIn` (test15:118) fills the login form, so supabase-js stores the session itself and no `addInitScript` is needed. Move the two helpers to `e2e/helpers/admin.ts` and reuse them in E2E-40 to E2E-42. The pages' writes go to same-origin `/admin/api/*` and can be fulfilled too.
- A real allow-listed test account is rejected. CI E2E points at production. A real token would let a test reach service-role writes on production tables, and the runs page's audit buttons call DeepSeek, which costs money and needs the owner's approval for each call (`CLAUDE.md`).
- `requireAdmin` stays at unit level (`require-admin.test.ts`, the `api-*.test.ts` files). E2E-24 adds a request with no bearer token to each admin route. That path returns 401 before any Supabase, GitHub or DeepSeek call (`require-admin.ts:44-49`).

## 5. Cases to add

Columns: **Project** D desktop, M mobile, B both. **Data**: G gate only (no special data), L live data behind the gate, F `page.route` fixture, S stubbed API, R request only. A case marked `test.fail()` asserts the intended behaviour, which the code does not have today **(inferred)**. It is committed with `test.fail()` and the annotation is removed in the commit of the finding named in the row. IDs of retired cases are not reused.

### Tier 1: protects code the refactor will reshape (add before that reshape)

| ID | Flow | User action | Observable result to assert | Project | Data | Protects |
| --- | --- | --- | --- | --- | --- | --- |
| E2E-01 | No-data gate (precondition) | none. A setup project before `desktop`/`mobile` | fails when `NEXT_PUBLIC_SUPABASE_URL` is unset, or when the server HTML of `/` or `/exhibitions` carries the empty-state copy ("No events today", "No exhibitions running right now") | setup | R | all |
| E2E-02 | Browse empty state + recovery chips | open `/?date=tomorrow&category=music&mockDate=…` with every `events` read returning `[]`, click "This weekend · all" | "Nothing here yet" shown with 3 chips. After the click the URL has `date=weekend` and no `category`, the This Weekend pill is the active one, the All tab is selected, and a reload shows the same view. Repeat for the today and week chips, and for the week chip from a `?from=&to=` view (the URL loses `from`/`to`) | B | F | SWC-01, SWC-04 |
| E2E-03 | Fetch error + Retry | abort the `events` requests, load `/`, then unroute and click Retry | error line with a `/contact` link and a Retry button. After Retry the fixture cards render and the error is gone | B | F | SWC-02, SWC-04 |
| E2E-04 | Loading overlay | delay the `events` response by 1 s, click Tomorrow | `role="status"` with "Loading events" is visible during the delay, then gone. With a search, the overlay copy names the term | D | F | SWC-02, SWC-04 |
| E2E-05 | Home search | press `/`, type a term, wait for the debounce. Select Music, search again. Search a no-match term, click "Search all dates", then "Clear search" | `/` focuses the search box. URL gains `?search=term` and keeps `category=music`. No-match shows "No matches for …". "Search all dates" sets `date=week` and keeps `search`. "Clear search" removes `search` and the cards return | D | L (no-match term) + F | SWC-01, SWC-17 |
| E2E-06 | Search from other pages | from `/about`, type a term. From `/zh/about`, the same | lands on `/?search=term`, or on `/zh?search=term` for the Chinese page. From `/exhibitions` and `/concerts` the path does not change (already pinned by test8:433, test13:396) | D | G | SWC-17 |
| E2E-07 | Mobile search overlay | tap "Open search", type, wait, press Escape | the search box is visible and focused. URL gains `?search=`. After Escape the overlay is gone and the URL keeps the search. Replaces test4-mobile:110-125 | M | G | SWC-17 |
| E2E-08 | Time sections and cards under a fixed clock | fixture of one day, with rows at 09:00, 14:00, 20:00, one sold out, 12 rows in one section. Load `?mockDate=…T08:00`, then `T20:00`, then `?date=tomorrow&mockDate=…T20:00` | 08:00: three section headings in time order with their counts, no "Ended". 20:00: After Dark is first, Early Birds and Afternoon Plans show "Ended" and come after it, and the sold-out card is last in its section. Tomorrow: no "Ended". Card anatomy: time, venue, category chips, the price label for a paid row and none for a free row. "View all 12" expands, the bottom "Collapse …" shrinks it back to 10. Replaces the vacuous test2 steps | B | F | SWC-03, SWC-18, SWC-19, SWC-11 |
| E2E-09 | Multi-day grouping | fixture spanning Mon-Sun plus one row that started before the window. On a Friday mockDate click This Weekend, then This Week. On a Saturday click Next Week | headings only for the days in the window, in order, with "Today"/"Tomorrow" labels where they apply. The row that started earlier sits under the first day of the window. No time-of-day headings and no exhibition rail on these views | D | F | SWC-18, SWC-19 |
| E2E-10 | Card labels follow the dev clock | fixture row ending at 10:00 on a 2099 day. Load `/?search=x&mockDate=2099-…T14:00` | the card shows the "Ended" badge and is dimmed. `test.fail()` until SWC-03 step 2: today `EventCard` reads the real clock, so it shows no badge **(inferred)** | D | F | SWC-03, SWC-10 |
| E2E-11 | Headline number equals what is shown | fixture of N timed rows + M all-day rows, one all-day row duplicated as two occurrences | hero stat, the active pill's `· N` and the range trigger count all equal N + M (deduped), the number of cards and rail cards actually on screen | B | F | SWC-05, SWC-20, SWL-03 |
| E2E-12 | Load More | `?date=past` with the first `events` response a full page (`PAGE_SIZE` rows), the next one short | Load More is visible. A click strictly increases the card count, and the button then disappears | D | F | SWC-02 |
| E2E-13 | Report modal (desktop) | hover a card, click "Report event issue", pick two issues, type details, Submit (stub 200). Reopen and press Escape. Reopen and click the backdrop. Stub 500 and submit | a `role="dialog"` named after the event. The stubbed request body carries `event_id` and both issue ids. A success heading, and Done closes the dialog. Escape and backdrop each remove it. On 500 an error line shows and the dialog stays open. The card link is not followed at any point (no new page) | D | F + S | SWC-10, SWC-16, SWL-09 |
| E2E-14 | Mobile "More actions" sheet | tap "More actions", then "Report event issue". In a new sheet tap Cancel. In a third, press Escape | the sheet is a dialog. Report from the sheet leaves exactly one dialog, the report modal. Cancel and Escape close the sheet, and focus returns to the trigger | M | F | SWC-10 |
| E2E-15 | Calendar and share | desktop: open "Add to Calendar", choose Google, then Download `.ics`, then Share. Mobile: the same three from the sheet | Google opens a popup whose URL is `calendar.google.com` with the event title. The download has an `.ics` name and its body contains `BEGIN:VCALENDAR` and the title. Share calls a `navigator.share` stub (installed with `addInitScript`) with a URL that carries `utm_source=whatsapp_share`. With the stub removed, the WhatsApp popup URL holds the same text. The card's own link never navigates | B | F | SWC-10, SWC-11 |
| E2E-16 | Save event | click "Save event" on a card, reload, then click "Remove from saved" | `aria-pressed` turns true. The nav counter reads "1 saved event". After reload both survive. Removing hides the counter | B | F | SWC-10, SWC-11 |
| E2E-17 | Card links | fixture rows with an http `source_url`, a `javascript:` `source_url`, and an empty `source_url` with a valid `ticket_url`, on the timeline, the concert rail (`/`), and `/concerts` | the safe row's href is http(s) with `utm_source=sgtoday`, `utm_medium=event_card` and `target=_blank`. The `javascript:` row carries no `javascript:` href on any card type: `EventCard` renders it as a non-link, and `ConcertCard` keeps its `"#"` fallback link, which SWC-12 does not change (#69 D10). `test.fail()` for `ConcertCard` until SWC-12 step 3. React already replaces such an href with a throwing stub, and B29b checked it is not a defect, so the case asserts the href, not that a click fails. `ExhibitionCard` stays at unit level, because `/exhibitions` cannot be mocked | D | F | SWC-12 |
| E2E-18 | Picker keyboard and focus | on `/` and `/exhibitions`: open the picker, Tab past the last control, pick a range, press Enter. Reopen, press Escape | focus stays inside the dialog. Enter commits `from`/`to`. Escape closes without changing the URL. Focus returns to the trigger | D | G | SWC-06, SWC-08 |
| E2E-19 | Draft follows a value changed while closed | on `/?from=…&to=…` click Tomorrow (clears the range), then open the picker | no day is pressed and Apply is disabled | D | G | SWC-06 |
| E2E-21 | `/exhibitions` mobile filter select | select an option in "Filter exhibitions", then select All | URL gains `?filter=…`, the "N matching" line appears, the type sections stay. All clears the param | M | L | SWC-14 |
| E2E-22 | `/zh/exhibitions` Free badge | open `/zh/exhibitions` | grid cards with a free badge show the Chinese label, never the literal "Free". Skips only if the gate passes and no free exhibition exists | D | L | SWC-21 |
| E2E-23 | Markdown route table and range parsing | `Accept: text/markdown` on `/concerts`, `/events/today`, `/events/today/bogus`, `/events/bogus`, `/?from=2026-07-11&to=2026-07-12`, `/?from=2026-07-12&to=2026-07-11`, `/?from=2026-13-01` | the first two are 200 `text/markdown` with their headings. The two bogus paths fall through to HTML and return no markdown 404. The valid range prints `2026-07-11 → 2026-07-12`. The inverted and the impossible ranges print no range label (`api/md/[[...path]]/route.ts:119-124`) | D | R | SWL-10, SWL-11 |
| E2E-24 | Admin API guard | `request` to each of the six `/admin/api/*` routes with no `Authorization` header, then with `Authorization: bearer` and an empty token | 401 with a JSON `{error}` body. Nothing else is called | D | R | SWL-08 |
| E2E-25 | Production-build smoke (`@prod`) | run against `wrangler pages dev` of `build:cf`. Click a home pill. Apply a home range. Click an `/exhibitions` chip and Apply a visit date. Click a `/concerts` chip and the same on `/zh/concerts`. Open `/?mockDate=2026-04-24T20:00:00` | every click commits its query to the address bar (`expect(page).toHaveURL`). `/zh/concerts` stays under `/zh`. `mockDate` changes nothing: the pills match the real SGT day | D | L | SWC-01, SWC-06, SWC-13 |
| E2E-26 | Hydration, more routes | extend test14 `ROUTES` with `/events/today/music`, `/events/weekend`, `/zh/exhibitions`, `/zh/concerts`, `/about`, `/faq`, `/contact`, `/feedback`, `/privacy`. Extend `QUERY_ROUTES` with `/zh?date=week&category=tech`, `/zh/concerts?filter=has-tickets`, `/zh/exhibitions?filter=free` and `/about?search=jazz` (the nav `SearchBar` reads `?search=` on every page). Run both sets in the mobile project too | no hydration error on any route, and each query route applies its URL | B | L | SWC-01, SWC-03, SWC-13, SWC-17 |
| E2E-27 | Feedback form | fill the form, attach an 11 MB buffer through `setInputFiles`, then a small image, remove it, Submit (stub `/api/feedback`) | the oversize file shows `"<name>" exceeds 10 MB — skipped` and is not listed. Two oversize files in one pick are both named in that one message. Submit is disabled until email and message are filled. The stubbed request is multipart with the fields. The done state shows | D | S | SWC-15 |

### Tier 2: user-visible flows with no coverage

| ID | Flow | User action | Observable result to assert | Project | Data | Protects |
| --- | --- | --- | --- | --- | --- | --- |
| E2E-28 | Cell navigation and crawler surfaces | open `/events/today/music`, click one Related link of each kind, a Browse all link, and the nav Exhibitions and Concerts links from `/`. Open `/events/today` | Related links point at `/events/today/<other>` and `/events/<other>/music`, and the landing page has the matching active tab and pill. BreadcrumbList JSON-LD has 3 items (2 on the date page). The EventList JSON-LD and the crawler list are in the server HTML (`request.get`) | D | L | WEB-10 (inferred) |
| E2E-29 | `/zh` cells | open `/zh/events/weekend/food` | Chinese h1. Food tab selected. Related links keep `/zh` | D | L | — |
| E2E-30 | `/zh` home and switch with filters | on `/?date=weekend&category=music` switch to 中, then click a pill on `/zh` | lands on `/zh?date=weekend&category=music` with the same pill and tab active and Chinese labels. The pill click stays on `/zh` | B | G | SWC-01 |
| E2E-31 | 404 pages | `/no-such-page`, `/events/bogus`, `/events/today/bogus`, `/zh/no-such-page` | 404 status, the not-found heading, a link home. The Chinese copy on `/zh` | D | R + G | — |
| E2E-32 | Legacy redirects | `request` with `maxRedirects: 0` to `/events`, `/events/this-weekend/music?utm_source=x`, `/events/this-week` | 308 with `location` `/`, `/events/weekend/music?utm_source=x`, `/events/week` | D | R | — |
| E2E-33 | Privacy + reset cookie preferences | dismiss the cookie notice, open `/privacy`, click "Reset cookie preferences", reload | h1 shown. A `role="status"` confirmation. After reload the cookie notice is back | D | G | — |
| E2E-34 | Cookie notice | first visit. Click "Got it". Reload | the "Cookie notice" region is visible with a privacy link. After the click it is gone and stays gone after reload. On mobile it does not cover the filter row | B | G | — |
| E2E-35 | Chinese content pages | open `/zh/about`, `/zh/faq` (expand takedown, follow the link), `/zh/contact`, `/zh/feedback`, `/zh/privacy` | Chinese h1 on each. The takedown link lands on `/zh/contact?category=data-source` with that option selected. `document.documentElement.lang` starts with `zh` (exact value inferred) | D | G | — |
| E2E-36 | Contact form failures | stub `/api/contact` with 500, then 429 | an error message. The form keeps its values and the button is enabled again | D | S | SWL-09 |
| E2E-37 | Machine endpoints | `request` to `/sitemap.xml`, `/llms.txt`, `/feed.xml`, `/data-sources.txt` | 200 with the right content type. The sitemap lists `/`, `/zh`, and 40 cells per locale under `/events/`. The feed is RSS with at least one item (live data) | D | R + L | SWL-19 |
| E2E-38 | Mobile single-column grid | load `/` on mobile with the fixture | each card is close to the viewport width, and consecutive cards are stacked vertically | M | F | — |
| E2E-39 | Canonical + hreflang per family | `/exhibitions`, `/concerts`, `/events/today/music`, `/zh/about` | `link[rel=canonical]` equals the absolute URL of the path. hreflang `en` and `zh-Hans` point at the paired paths | D | G | — |
| E2E-40 | Admin signed-out redirect | open `/admin/review` with no session | URL becomes `/admin/login`. The Sign In form is visible | D | G | — |
| E2E-41 | Admin login failure | mock GoTrue's token endpoint with 400, then submit the login form | the error message is shown and the URL stays `/admin/login`. The success path is test15's `signIn` (test15:118) | D | F | — |
| E2E-42 | Admin page smoke | test15's `mockBackend` + `signIn`, with more REST fixtures. Open review (next page), rules (toggle, Cancel and Confirm in the dialog), runs (day pager, a 500 from `/admin/api/runs`), scrapers, then Logout | rows render. The pager moves the offset. Confirm posts to `/admin/api/rule-mutation` (fulfilled) with the row id. A runs 500 shows the "Couldn't load runs" alert, not "No runs found.". Logout returns to login. No DeepSeek or trigger button is clicked | D | F | SWL-04, SWL-05, SWL-06 (browser layer only) |
| E2E-43 | Recently ended archive | open `/exhibitions` | "Recently ended (N)" summary shown, N > 0. Expanding lists N cards. Fails rather than skips when the gate passes and the archive is missing (assumes ended rows always exist, inferred) | D | L | SWC-14 |
| E2E-44 | Exhibition status pill on the home rail | all-day fixture rows at a museum venue. `?mockDate=` at 10:00, then at 20:00 | "Open now" at 10:00 and "Closed" at 20:00 on the same card. The pill is absent on `?date=weekend` | D | F | SWC-21 |

### Tier 3: nice to have

| ID | Flow | User action | Observable result to assert | Project | Data | Protects |
| --- | --- | --- | --- | --- | --- | --- |
| E2E-45 | Consent-default cookie | `request` to `/` with `cf-ipcountry: SG`, then with `DE` | `set-cookie` carries `sg-consent-default` with different values (values inferred, read `middleware.ts:41-100` first) | D | R | — |
| E2E-46 | Share image, icons, manifest | `request` to `/opengraph-image`, `/twitter-image`, `/icon`, `/apple-icon`, `/manifest.webmanifest` | 200 with an image type. The manifest JSON lists the icons | D | R | WEB-09, WEB-20 |
| E2E-47 | Category "More" menu by keyboard | at a narrow desktop width, open "More", arrow to a category, press Enter | the menu closes, the tab is selected, and the URL has the category | D | G | — |
| E2E-48 | Clock edge days | the fixture and `?mockDate=` at 23:59 and 00:01, at a year boundary, and a Friday 20:00 at an extended-hours venue | sections, pills and status pills switch at the right instant (mock-date plan 7.4, 7.5, 10.1-10.4) | D | F | SWC-19 |

### Stays at unit level

- Search answered by the concert rail (F22). The reason is in the flow map.
- The error boundary (`[locale]/error.tsx`): there is no user action that makes a render throw on demand.
- The `/api/*` request parsing (SWL-09): in CI the routes return 503 before parsing, because there is no Resend key.
- `getEvents` query predicates: these need a contract test against the shadow Supabase, not a browser test.
- `requireAdmin`'s GoTrue and allow-list branches: the E2E side covers the 401 path only (E2E-24).

## 6. Cases to fix or remove

25 rows need a fix or a removal. X-23, X-25 and X-28 were reviewed and are kept.

| ID | Test (`file:line`) | Problem | Action |
| --- | --- | --- | --- |
| X-01 | test1:131-161, test1:115 | early returns make the steps pass on an empty page | after E2E-01, turn each `return` into a failure. Move card and collapse checks to E2E-08 and keep test1 for chrome and layout |
| X-02 | test1:72, test3:45, :115, :151, test12:118, :144, :186 | active pill read from a Tailwind class | assert the URL plus the `· N` count suffix only the active pill carries. Adding `aria-pressed` to `DatePills` would change the rendered output, so it is not done (#69 D10, D11) |
| X-03 | test2:39-60 | tautology (:59) and a DOM walk (:51) | delete. E2E-08 replaces it |
| X-04 | test2:74-81 | class contains `opacity` | delete. E2E-08 asserts sold-out sorts last |
| X-05 | test3:93-109 | poll accepts "Today" (:97). `Array.isArray` (:108-109) cannot fail | delete :108-109. Replace the poll with a day-section heading check, or rely on E2E-09 |
| X-06 | test3:170-175 | the regex matches the page before the search | assert `?search=music` in the URL (E2E-05) |
| X-07 | test3:224-230 | conditional, and `>=` cannot fail | delete. E2E-12 replaces it |
| X-08 | test3:238-296 | likely clicks Share (:257-260, inferred). Never submits. Never asserts the modal closed | delete. E2E-13 replaces it |
| X-09 | test3:142-154 | "reset" is a `goto`, not the click path | click Today and All, then assert the clean URL |
| X-10 | test4-mobile:110-125 | no `expect`, two early returns | delete. E2E-07 replaces it |
| X-11 | test1:194-207, test4-mobile:129-146 | return early on short pages. State read from `opacity-*` classes | after the gate, settle with `role="status"` count 0, scroll absolutely, and fail if the page cannot scroll. Read the state with `toHaveCSS("opacity", …)`, not the class names. The button stays focusable while invisible (`scroll-to-top.tsx:23-33`). Making it unfocusable while hidden would change the output, so it is not done (#69 D10, D11) |
| X-12 | `.sticky.top-14` in test1, test2, test4-mobile, test4-mobile-exhibitions, test8, test12, test12-mobile. test13:282 `div.sticky.top-0 .hidden.sm\:flex` | layout classes as locators | locate each bar through a control inside it that already has a role and a name (a date pill, the category `tablist`, the search box), for example `page.locator("div", { has: page.getByRole("tablist") })`. Giving the bars an accessible name would change the rendered output, so it is not done (#69 D10, D11). The `boundingBox().y` checks are behaviour and stay |
| X-13 | test4-mobile-exhibitions:130-140, :142-169 | drag handle by `.h-1.w-10` (decorative, `aria-hidden`). Backdrop by `bg-black` class | delete the handle step. Backdrop: keep the tap-dismiss step (:205) and drop the class scan |
| X-14 | test8:193-207, test8:456-457 | duplicate of test8:433. Dead `export type` | delete both |
| X-15 | test8:122-127, test13:52-54 | "computed colour is truthy" passes for any colour | delete the colour check, keep the span text check |
| X-16 | test10-i18n:87 | cookie URL hard-coded to `localhost:3000` | build the URL from `test.info().project.use.baseURL` |
| X-17 | test13:253-256, :742-749 | :256 repeats :253. The badge step cannot fail | assert `eventTypes` contains `MusicEvent` when the ItemList has a performer. Replace the badge step with "each card shows at most one badge", or delete it |
| X-18 | test13-mobile:192-194, test4-mobile-exhibitions:82-93 | stale comment. Possible read-after-assign on a smooth scroller | fix the comment. Poll `scrollLeft` as test13-mobile:209 does |
| X-19 | test6:15-18, test7:63-67 | redundant prewarm. A third `goto("/")` for one footer link | delete the prewarm. Merge the FAQ footer link into test6:83 |
| X-20 | test2:85-89 | `toHaveCount(0)` passes on an empty page | keep behind the gate, or move into E2E-08 |
| X-21 | test1:37-38, test2:27-28 | body-wide regex also matches "No events today" | after the gate, assert the numeric stat inside the H1 only |
| X-22 | test12:130-135 | early return when the range window has no events | move the day-grouping check to E2E-09 (fixture). Keep the URL checks here |
| X-23 | test8, test9, test4-mobile-exhibitions, test13, test13-mobile `test.skip` guards (17) | correct pattern, but they cannot tell an empty DB from a dry data shape | keep them, and have E2E-01 run first so a skip means a dry data shape. Report the skip count in CI (refactor plan T9) |
| X-24 | the `openPopover` copies (test9:56, test12:36, test12-mobile:28, test4-mobile-exhibitions:13) and the SGT date helpers (test9:70-116, test13:437-467) | copied helpers | move them to `e2e/helpers/date-range.ts` before E2E-18 and E2E-19 add more callers |
| X-25 | test3:177-188 (mid-typing race), test8/test13 cf-image and srcset checks | these look implementation-tied but assert user-visible input and outgoing request URLs | keep. No change |
| X-26 | 85 `waitForLoadState("networkidle")` calls | README §8b already names them as the flake source | when a file is touched for the cases above, replace its waits with state waits (`role="status"` count 0, the target element) in the same commit |
| X-27 | test14:81-99 (`expectCleanHydration`), the `/zh` route | the commit-settle poll (1 s interval, 25 s timeout) times out under full parallel load and passes alone. The first two groups, ten tests, share it. The last full run on `main` (`0e9086d8`) was 72 passed, 1 skipped, 1 failed, and the failure was this test | measure how long `/zh` takes to settle under load, then give the poll a budget that holds there: `test.slow()` with a poll timeout taken from `test.info().timeout`, or test14 in its own project with fewer workers. No `retries`: a retry hides the flake instead of fixing it. Fix it before E2E-26 adds thirteen routes to the same poll |
| X-28 | test14:184-187 (`isConcertRailRead`) | the third group counts event rounds by the concert-rail read's query string (`order=on_sale_at`, no `source=`). It asserts a real outcome, one fetch per full load, but its matcher follows the query shape that SWL-01 and SWL-02 change | keep. The commit that reshapes the `getEvents` reads updates the matcher in the same commit and checks by hand that the test still fails on a double fetch |

## 7. Order

Each step ends with `pnpm --dir apps/web test:e2e` green, with the skip count recorded.

| Step | What | Needs first | Why this position |
| --- | --- | --- | --- |
| 1 | E2E-01 gate. X-16 cookie host. X-27 test14 poll | nothing | without it, every later case can pass on an empty database, and a red run can be the known flake |
| 2 | Fixture kit: `e2e/fixtures/events.ts`, `mockEvents(page, rows)`, `stubApi(page, path, status)`. X-24 helper module | step 1 | most Tier 1 cases need it. Build it once and prove it on one case (E2E-03) |
| 3 | Remove what cannot fail: X-03, X-04, X-05, X-07, X-08, X-10, X-14, X-15, X-17, X-19 | step 1 | subtract before adding. Each removed step names its replacement case, so do 3 and 4 file by file |
| 4 | Home Tier 1 before SWC-01 to SWC-05: E2E-02, -03, -04, -05, -11, -12, then E2E-08, -09, -10 | step 2 | SWC-01/02/04 rewrite `home-client.tsx` first in the findings' order |
| 5 | Card Tier 1 before SWC-10/11/12/16: E2E-13, -14, -15, -16, -17 | step 2 | `event-card.tsx` and `report-modal.tsx` are split next |
| 6 | Search and picker Tier 1 before SWC-06/08/17: E2E-06, -07, -18, -19 | step 1 | independent of the fixture |
| 7 | Exhibitions, markdown, admin guard, forms: E2E-21, -22, -23, -24, -27 | step 1 | before SWC-14/15/21 and SWL-08/10/11 |
| 8 | E2E-25 `@prod` project and E2E-26 hydration routes | a CI job or a `deploy.yml` step that runs `build:cf` + `wrangler pages dev` | must exist before SWC-01/SWC-13 change URL writes. It is slow, so run it per PR to `main` or nightly, not on every push |
| 9 | Class-locator cleanup X-02, X-11, X-12, X-13, X-21 | step 1 | do each in the commit that reshapes the component it locates. The locators use roles and names the components already have, so the reshape keeps them |
| 10 | Tier 2 cases, then the spec rewrite ([section 3](#3-spec-drift)) | steps 1-2 | every flow then has one test. Update `docs/e2e-test-spec.md`, `e2e/README.md` §7/§10 and the test count in `CLAUDE.md` in the same series |
| 11 | Tier 3 cases | — | when convenient |

A `test.fail()` case (E2E-10, -17 partial) is committed before its finding. The commit of SWC-03 step 2 and of SWC-12 step 3 removes the annotation. Playwright fails a `test.fail()` test that passes, so each fix leaves a check behind.

## 8. Not determined

- Whether the `test3` report step clicks Share. Inferred from the locator and the DOM order. Not run.
- The `content-range` handling that `getEvents`' count-driven paging needs from a fixture (E2E-11, E2E-12). Read `fetchAllPages` when building `mockEvents`. test15 sets `content-range` on the admin reads only.
- The values of `sg-consent-default` per country and the exact `<html lang>` value on `/zh`.
- Whether the production-build smoke (E2E-25) fits in the CI time budget. `docs/deployment-and-ops.md` §4 describes the commands but gives no timing.
- Whether `/exhibitions` always has a free exhibition and recently ended rows (E2E-22, E2E-43). That depends on live data.
