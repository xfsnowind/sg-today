# SG Today — E2E Test Specification

This file lists what the Playwright suite in `apps/web/e2e/` checks, one section per spec file. Each row names a `test()` or `test.step()` by its title as it appears in the code, so `grep` finds it. A case that is not in a spec file does not belong here. Planned cases live in [`test-plans/e2e-completion-plan.md`](test-plans/e2e-completion-plan.md). How to write a spec is in [`apps/web/e2e/README.md`](../apps/web/e2e/README.md).

## Environment

- **Runner:** Playwright, config `apps/web/playwright.config.ts`. `cd apps/web && pnpm test:e2e`.
- **Server:** the config starts `pnpm dev` on `PLAYWRIGHT_PORT` (default 3000). `PLAYWRIGHT_BASE_URL` points the run at a server that is already up and starts none.
- **Data:** the live production Supabase, read through the anon key (`.env` locally, CI secrets in `ci.yml`). Read-only. Content changes daily, so specs match by shape, not by literal titles or counts (README §8). Admin specs mock Supabase with `page.route` and reach no database.
- **CI:** one worker, one retry, `forbidOnly`.

### Projects

| Project | Runs | Depends on | Viewport |
| --- | --- | --- | --- |
| `gate` | `gate.setup.ts` | — | — (requests only) |
| `prewarm` | `prewarm.setup.ts` | — | 1280×800 |
| `desktop` | every spec except `test\d+-mobile*` and the setup files | `gate`, `prewarm` | 1280×800 |
| `mobile` | `test\d+-mobile*` | `gate`, `prewarm` | 375×812, touch |

### The no-data gate (`gate.setup.ts`, E2E-01)

| Test | Asserts |
| --- | --- |
| `/ renders data` | `GET /` is 200 and the server HTML's H1 carries an event count above 0 |
| `/exhibitions renders data` | `GET /exhibitions` is 200 and the H1 carries an "N ongoing" count above 0 |

A dev server with no `NEXT_PUBLIC_SUPABASE_*` renders the same empty state as an empty database, so both fail the gate. When the gate fails, `desktop` and `mobile` do not run and the run fails. Behind the gate, a step treats missing cards as a failure. A `test.skip` that remains means a data shape the live data lacks today (no exhibition closing this week, no headliner on sale), not an empty database.

`e2e/gate.ts` holds the waits the specs share: `openPage` (`goto`, then the H1 is visible and the page is hydrated) and `refetched` (run a `goto` or a filter change on the home page, then wait for its Supabase read to land).

### Mock dates

`?mockDate=YYYY-MM-DDTHH:mm:ss` sets the SGT clock the home page renders with (dev builds only). The server HTML and the H1 still use the real clock.

| mockDate | Day (SGT) | Used by |
| --- | --- | --- |
| `2026-04-24T08:00:00` | Fri 8am | test1 |
| `2026-04-24T14:00:00` | Fri 2pm | test3, test4-mobile |
| `2026-04-24T20:00:00` | Fri 8pm | test2 |
| `2026-04-25T14:00:00`, `2026-04-26T14:00:00` | Sat, Sun 2pm | test3 weekend |
| `2026-05-01T10:00:00` | Fri 10am | test8 home rail |
| `2026-07-08T14:00:00` | Wed 2pm | test12, test12-mobile |

Only the active date pill carries the `· {count}` suffix ("Today · 39"). The specs tell the active pill apart by that suffix.

---

## test1-morning-audit (desktop, Fri 8am)

Test `full morning audit`.

| Step | Asserts |
| --- | --- |
| `nav bar present` | Main navigation with logo link, inline search input, feedback link |
| `hero H1 + inline stat tail` | H1 "Things to do in Singapore … today" with an "N events" stat on the H1's last line, right of centre |
| `date pills (weekday set, Today active)` | Today active, Tomorrow / This Weekend / This Week / Past Events present, no Next Week |
| `category tabs (All active, includes overflow)` | All, Music & Nightlife, Arts & Culture, Others reachable (row or More menu), All selected |
| `no Ended badges in the morning` | No "Ended" anywhere |
| `exhibitions section header` | Exhibitions rail shows "N ongoing" |
| `nav logo left-aligns with hero H1` | Left edges within 2px |
| `event cards + section collapse/expand (top + bottom)` | Cards render. A section shows "View all N" and a bottom "Show N more" pill. Expanding shows "Show less" and "Collapse …". Collapsing from the bottom restores "View all" |
| `no horizontal page scroll` | `scrollWidth ≤ clientWidth` |
| `sticky filter clamps after scroll` | After a 500px scroll the Today pill sits under the nav (56–100px from the top) |
| `scroll-to-top button shows / acts / hides` | Opacity 0 at the top, 1 at 800px, click returns to the top and it hides again |

## test2-evening-audit (desktop, Fri 8pm)

Test `evening audit — ended sections, closed exhibitions`.

| Step | Asserts |
| --- | --- |
| `hero header + weekday pill set` | H1 with "N events". This Week present, no Next Week |
| `exhibitions evening status` | Rail shows "N ongoing" and at least one "Closed" pill |
| `Tomorrow page has no Ended badges` | `?date=tomorrow` shows a time section and no "Ended" |
| `sticky filter + scroll-to-top still work in the evening` | After an 800px scroll the Today pill sits under the nav and the scroll-to-top button is at opacity 1 |

## test3-filters-search-modal (desktop)

| Test | Step | Asserts |
| --- | --- | --- |
| `filter interactions, search` (Fri 2pm) | `filter interactions and URL sync` | Tomorrow → `date=tomorrow`, `mockDate` kept, Tomorrow active. This Weekend → `date=weekend`, day sections exactly Tomorrow and Sunday, 26 Apr. This Week → `date=week`, day sections exactly Today, Tomorrow and Sunday, 26 Apr. Past Events → `date=past`, Past active. Arts tab → `category=arts`, tab selected. This Weekend keeps both params. Clicking Today and All clears `date` and `category`, keeps `mockDate` |
| | `search, category AND, empty state` | Typing lands `?search=music`. Typing across the debounce keeps the whole value. Search keeps the Music tab selected. A no-match term shows "No matches for …" and "Clear search" |
| `weekend (Sat/Sun) — Next Week pill replaces This Week` | `Saturday → Next Week pill + date range` | Next Week present, no This Week. Clicking it sets `date=next-week`, and the day sections are exactly the seven days 27 Apr – 3 May |
| | `Sunday → Next Week pill (no This Week)` | Next Week present, no This Week |

## test4-mobile (mobile, Fri 2pm)

Test `mobile layout, dropdowns, sticky, section toggle, scroll-to-top`.

| Step | Asserts |
| --- | --- |
| `hero stat sits on H1 last-line baseline` | Stat within 10px of the H1's last line |
| `mobile <select> dropdowns replace desktop pills` | Category filter group hidden. Date and category selects start at today / all. Changing them sets `date=tomorrow`, `category=music` |
| `sticky filter clamps under nav after scroll` | After a 1000px scroll the date select sits under the nav (56–100px) |
| `section bottom toggle (collapse from end of section)` | "View all N" present. Bottom "Show N more" expands, "Collapse …" collapses, "View all" returns |
| `scroll-to-top on mobile` | Opacity 0 at the top, 1 at 800px, click returns to the top and it hides |

## test4-mobile-exhibitions (mobile, `/exhibitions`)

| Test | Step | Asserts |
| --- | --- | --- |
| `sticky strip + chip touch targets + Last chance scroll` | `sticky strip clamps under nav after scroll` | After an 800px scroll the filter pill sits under the nav, trigger visible |
| | `mobile filter pill + visit-date trigger ≥ 32×32` | Both controls meet the 32px touch floor |
| | `Last chance rail is horizontally scrollable` | When the rail exists, it holds an element whose computed `overflow-x` scrolls. When that overflows, setting `scrollLeft` scrolls it |
| `popover layout, z-index` | `fixed-bottom sheet metrics` | Sheet is bottom-anchored, full width, at most 85vh |
| | `z-index: dialog covers bottom of viewport` | The point 20px above the bottom edge hits the dialog |
| `backdrop dismiss, preset Apply commits, draft stays local` | `backdrop tap dismisses (URL clean)` | Tapping the backdrop closes the sheet, URL unchanged |
| | `Today + Apply commits to URL` | `from=` and `to=` in the URL, sheet closed, trigger label is a date |
| | `preset draft does not leak to URL until Apply` | No `from`/`to` before Apply, both after |

## test5-ssg-routes (desktop)

One test per route, `<path> loads with correct filters`: `/events/today/music`, `/events/tomorrow/arts`, `/events/weekend/food`, `/events/week/sports`, `/events/next-week/family`, `/events/today/workshops`, `/events/today/others`. Each is 200, the H1 names the date, nav and footer render, and the pressed category filter matches the route.

## test6-about-contact (desktop)

| Test | Asserts |
| --- | --- |
| `about renders mission + sources + links to contact` | H1, mission copy, Eventbrite / SISTIC / National Gallery named, the `/contact` link navigates |
| `contact form submission + category dropdown options` | Steps `dropdown contains takedown / data-source option` and `happy-path submit + confirmation`: submit disabled until email, message and category are set, then the stubbed `/api/contact` answers and a thank-you shows |
| `footer links to About, Contact and FAQ` | Footer on `/` links to `/about`, `/contact`, `/faq` |

## test7-faq (desktop)

| Test | Asserts |
| --- | --- |
| `FAQ renders sections + takedown link → /contact?category=data-source` | Steps `renders heading + sections + details` (visitor, publisher, partner sections, at least 9 `details`) and `takedown link deep-links with category preselected` |
| `/faq#takedown opens the takedown answer and shows it` | The answer the link names is open, and its question is in the viewport, below the sticky nav (#507) |
| `contact ?category= preselects valid value, falls back to general for bogus` | Steps `?category=partnership → preselected` and `?category=bogus → general` |

## test8-exhibitions (desktop)

| Test | Steps | Asserts |
| --- | --- | --- |
| `rail renders, links, equal heights, lifecycle ranking` (home, Fri 10am) | `See-all link → /exhibitions`, `end-card overflow + new copy`, `equal card heights`, `lifecycle ranking — future before urgent`, `rail on cf-image, rest of home on the default loader` | Skips if the home page has no exhibitions rail. See-all and end card link to `/exhibitions`. Cards within 2px of one height. "Opens …" before "Last …". Rail images ask for `r=cf-image`, other home images carry no `r` |
| `hero, structure, last-chance style, paths back to home` | `hero matches home pattern`, `Nav + Footer present`, `card images ask the proxy for Cloudflare Images (r=cf-image)`, `Last chance rail style`, `nav logo → /`, `hero back link → /` | H1 with a "Singapore" span and an "N ongoing" count. Nav, footer, © line. Every card image has `r=cf-image`. Logo and back link lead to `/` |
| `sticks below nav on scroll + has glassmorphism backdrop` | `sticks at top-14 after scroll`, `backdrop-filter contains blur` | The All chip's sticky container sits at 56px ±2 after scrolling and has a blur backdrop |
| `toggle, zero-hide, applies to last chance, type sections stay` | `single-select toggle (All ↔ other)`, `zero-count chips are hidden`, `filter applies to Last chance + type sections`, `type sections survive an active filter` | `aria-pressed` moves and `?filter=` follows, re-click clears. No chip at count 0. Under Free, "N matching" equals the chip count and every Last chance title is in the filtered sections. Type sections stay under a filter |
| `empty filter state shows 'No exhibitions match this filter.'` | — | A 1900 visit window shows the copy |
| `pure-future visit hides Last chance and Recently ended` | — | A 2099 visit window renders neither rail |
| `close-by future visit keeps Last chance visible when fixture has urgent events` | — | Skips only when the unfiltered page has no Last chance rail. Otherwise `?to=` today + 7 (SGT) still shows it |
| `nav search filters in place instead of bouncing home` | `search stays on /exhibitions`, `clearing restores the unfiltered page` | `?search=` lands on `/exhibitions` with the no-match copy. Clear search removes the param and the copy |

## test9-exhibitions-popover (desktop, `/exhibitions` visit-date popover)

| Test | Steps |
| --- | --- |
| `scaffold, anchor, scroll-anchor, preset on calendar, restart` | `scaffold present + Apply initially disabled`, `anchored to trigger button`, `re-anchors on scroll`, `preset selects on the calendar + enables Apply`, `tapping an earlier day restarts the range`, `month nav and days clamp at today+30` |
| `Apply commits, Cancel/Outside/Escape discard` | `Apply commits draft → URL`, `Cancel discards (URL clean)`, `Outside click discards (URL clean)`, `Escape discards (URL clean)` |
| `Clear commits null + reopen resets draft` | `Clear immediately commits {null, null}`, `reopen resets draft to committed value` |

Each test skips when `/exhibitions` renders no visit-date trigger.

## test10-i18n (desktop)

| Test | Asserts |
| --- | --- |
| `/exhibitions renders English switcher; click → /zh/exhibitions; cookie set` | Steps `Exhibitions self-link hidden`, `clicking nav switcher → /zh/exhibitions`, `/zh/exhibitions switcher shows EN`. The click sets `sg-locale=zh` |
| `visiting /exhibitions after sg-locale=zh cookie stays on /exhibitions` | With the cookie set for the run's base URL, no redirect to `/zh` |
| `/zh/admin/login redirects to /admin/login` | Admin has no locale prefix |
| `footer 中 button routes /exhibitions → /zh/exhibitions` | The footer switcher works like the nav one |
| `switching locale from /exhibitions?from=... lands on /zh/exhibitions with the query intact` | Query string survives the switch |
| `/ has hreflang en and zh-Hans alternate links` | Both `<link rel="alternate">` tags |
| `/zh/exhibitions footer 关于 → /zh/about` | Internal links keep `/zh` |
| `/zh/concerts Chinese copy, prefixed links, self-hiding nav link` | Steps `hero + back link in Chinese`, `演唱会 nav link hidden on /zh/concerts`, `filter labels in Chinese (or localized empty state)` |
| `演唱会 nav link from /zh/exhibitions keeps the /zh prefix` | The Concerts link targets `/zh/concerts` |

## test10-mobile-i18n (mobile)

| Test | Asserts |
| --- | --- |
| `中 switcher visible on /exhibitions; click → /zh/exhibitions; cookie set` | Switcher reachable in the mobile nav, sets `sg-locale=zh` |
| `EN switcher visible on /zh/exhibitions mobile nav` | The reverse switcher |

## test10-link-headers (desktop, requests)

| Test | Asserts |
| --- | --- |
| `homepage advertises sitemap + llms.txt via Link headers` | `Link` header on `/` |
| `pages.dev hosts are noindexed; the canonical host is not` | `X-Robots-Tag` by host |
| `robots.txt declares Content-Signal preferences` | `Content-Signal` line in `/robots.txt` |

## test11-markdown-negotiation (desktop, requests)

`homepage returns markdown when Accept: text/markdown is set`, `homepage returns HTML when Accept: text/markdown is absent`, `/about, /faq, /contact, /privacy each have a markdown twin`, `/exhibitions returns markdown listing`, `/events/today/music returns category-filtered markdown`, `Accept: text/markdown on an unsupported path falls through to HTML`, `multi-value Accept header still triggers markdown when text/markdown is listed`.

## test12-home-date-range (desktop, Wed 2pm)

| Test | Step | Asserts |
| --- | --- | --- |
| `scaffold, preset Apply commits URL, pill click clears range` | `trigger lives in the sticky filter strip` | The "Filter by dates" trigger shares a row with the active Today pill |
| | `popover scaffold: calendar, no presets, Apply disabled` | Heading, no preset buttons, no date inputs, July 2026, Apply disabled |
| | `past days disabled + month nav clamps to the window` | 7 Jul disabled, 8 Jul enabled, nav stops at August, 7 Aug enabled, 8 Aug disabled |
| | `tap start + tap end + Apply → ?from=&to=` | `from=2026-07-11`, `to=2026-07-12`, popover closed |
| | `pills deselect while range is active` | Today, Tomorrow, This Weekend show bare labels. Trigger shows 11 Jul and 12 Jul |
| | `event grid groups by day under a range` | A "Saturday, 11 Jul" or "Sunday, 12 Jul" heading, no Afternoon Plans |
| | `pill click clears the range from the URL` | Tomorrow → `date=tomorrow`, no `from`/`to`, Tomorrow active, trigger reads "Pick dates" |
| `URL preload applies the range, Clear commits null` | `range restored from URL on load` | Trigger shows 11 Jul, Today inactive, both days pressed, Apply disabled |
| | `Clear removes from/to and restores Today` | Params gone, Today active |

## test12-mobile-home-date-range (mobile, Wed 2pm)

| Test | Steps | Asserts |
| --- | --- | --- |
| `filter-row trigger, sheet Apply commits, select sentinel round-trip` | `trigger sits in the filter row (≥32px touch target)`, `opens as a bottom sheet`, `tap start + tap end + Apply → ?from=&to=`, `date select flips to the Custom dates sentinel`, `selecting a preset clears the range` | Trigger on the selects' row, at least 32px. Sheet bottom-anchored, full width. No presets or date inputs. Apply sets `from`/`to`. Date select reads "Custom dates". Choosing Tomorrow drops the range and the sentinel |
| `range restored from URL shows sentinel and active trigger` | — | Date select at `custom-range`, trigger shows 11 Jul and 12 Jul |

## test13-concerts (desktop)

| Test | Steps |
| --- | --- |
| `hero, chrome, self-hiding nav link, card grid, JSON-LD` | `hero + orange city span`, `back-to-today link → /`, `Nav + Footer present`, `Concerts nav link hidden on /concerts`, `intro copy + card grid`, `grid cards stay inside their cell`, `server HTML already carries the headliners`, `card srcsets offer only 256w/512w at one quality`, `card images ask the proxy for Cloudflare Images (r=cf-image)`, `Sports Hub section leads, with its own heading`, `headliners lead the list, not buried by a null release`, `StaticEventsForCrawlers heading in DOM`, `BreadcrumbList + CollectionPage JSON-LD`, `events emit MusicEvent when a performer is known` (each ItemList entry is a MusicEvent exactly when it names a performer, and at least one does) |
| `All chip, single-select, URL sync, deep link, matching count` | `All chip present + pressed by default`, `chip click → aria-pressed + ?filter= in URL`, `deep link ?filter=has-tickets restores the chip`, `unknown ?filter= value degrades to All` |
| `counts narrow with the term, and a no-match search keeps the filter bar` | `a matching search shrinks All · N without leaving the page`, `a no-match search keeps the filter bar and shows Layer 2` |
| `no presets, 180-day reach, two-tap range commits to URL` | `presets are absent, calendar is not`, `calendar reaches ~5 months out, then stops`, `two-tap range + Apply commits ?from=&to=` |
| `malformed ?from=/?to= are ignored, not fatal` | one step per query (`?from=abc`, `?to=abc`, `?from=2026-13-01`): no error page, H1 renders, trigger reads "Any date" |
| `cap, links, equal heights, headliner quota` (home concert rail) | `rail is server-rendered, not popped in after load`, `header + see-all → /concerts`, `headliners are present and lead the rail`, `at most 8 event cards`, `end card copy + href when overflowing`, `card content stays inside its slot`, `adjacent cards do not overlap`, `equal card heights` |

Every test here except the rail test opens `/concerts` through `openConcerts`, which fails when the page lists no concert: the no-data gate reads `/` and `/exhibitions` only. The rail test fails when the home page has no concert rail. Three steps still return early on a data shape: the two that need a "Just on sale" or "Tickets available" chip, and `end card copy + href when overflowing` when every concert fits the rail.

## test13-mobile-concerts (mobile)

| Test | Steps |
| --- | --- |
| `pill replaces the chip strip, meets touch floor, carries All + counts` | `pill present, chip strip not rendered`, `visible pill ≥ 32×32`, `transparent overlay covers the pill`, `options start with All · N, rest carry counts`, `pill label shows the unfiltered total by default` |
| `selection commits ?filter=, updates label, clears back to All` | `select a filter → ?filter= + pill label + matching line`, `select All → param cleared`, `deep link renders the filter as selected` |
| `filter bar stays sticky; home concert rail scrolls on touch` | `filter bar clamps to viewport top after scroll`, `home concert rail is horizontally scrollable` |

## test14-prerender-hydration (desktop)

| Test | Asserts |
| --- | --- |
| `<route> hydrates without a mismatch two days after render`, for `/`, `/events/today`, `/exhibitions`, `/concerts`, `/zh` | With the browser clock 2 days 5 hours ahead, React commits settle and no hydration error is reported |
| `<route> hydrates without a mismatch, then applies the URL`, for five filtered URLs on `/`, `/concerts`, `/exhibitions` | Served the query-less HTML, the page hydrates cleanly and then shows the URL's filter |
| `<route> refreshes the events in one round, with the URL's filters`, for `/?category=tech`, `/?search=jazz`, `/?category=tech&search=jazz` | One events round, carrying every filter in the URL |
| `/concerts hydrates without a mismatch when the script runs while React waits` | With `error.tsx`'s script and React's next task held so that the script runs while React waits at the layout's `<div>`, no hydration error is reported (#296) |

## test15-admin-rule-sandbox (desktop, Supabase mocked)

| Test | Asserts |
| --- | --- |
| `Test Rule: no token read, no beacon, busy loop cut off, normal rule runs` | Steps `a normal rule returns its result`, `a body cannot read the session token`, `a busy loop times out`, `the sendBeacon payload sends nothing`, `the page still runs a normal rule afterwards` |
| `Run preview: a stored rule cannot read the session token` | Same isolation on `/admin/rules` |

## prewarm.setup.ts

`prewarm routes` opens every route a spec visits first, so Turbopack's first compile is paid outside any test's timeout. It asserts nothing, by design.

---

## Refactor cases, tier 1 (#141)

Specs added for step T6 of the refactor plan. Each case is specified under its ID in `docs/test-plans/e2e-completion-plan.md` §5. The home and `/concerts` cases answer the browser's Supabase reads from `apps/web/e2e/fixtures/events.ts`.

| Spec | Project | Cases |
|------|---------|-------|
| `test16-home-states` | desktop | E2E-02 empty state and recovery chips, E2E-03 fetch error and Retry, E2E-04 loading overlay, E2E-05 search, E2E-11 headline count, E2E-12 Load More |
| `test16-mobile-home-states` | mobile | E2E-02, E2E-03, E2E-11 with the `<select>` filters |
| `test17-home-sections` | desktop | E2E-08 time sections and card anatomy, E2E-09 multi-day grouping, E2E-10 card labels under `?mockDate=` |
| `test17-mobile-home-sections` | mobile | E2E-08 |
| `test18-event-card` | desktop | E2E-13 report modal (a click on the backdrop closes it, #351; a middle click opens no tab, #291; on a sold-out card it covers the viewport undimmed, #290), E2E-15 calendar and share, E2E-16 save, E2E-17 card links |
| `test18-mobile-event-card` | mobile | E2E-14 "More actions" sheet (the page behind it does not scroll, #410; on a sold-out card it and the report modal cover the viewport undimmed, #290), E2E-15 and E2E-16 from the sheet |

---

## Refactor cases, tier 1, part 2 (#141)

Specs added for step T6 of the refactor plan. Each case is specified under its ID in `docs/test-plans/e2e-completion-plan.md` §5.

| Spec | Project | Cases |
|------|---------|-------|
| `test19-search` | desktop | E2E-06 search from `/about` and `/zh/about` lands on that locale's home page |
| `test19-mobile-search` | mobile | E2E-07 search overlay: focus, `?search=`, Escape keeps the search |
| `test20-picker-keyboard` | desktop | E2E-18 picker Tab trap, Enter commit, Escape, focus return (`/`, `/exhibitions`), E2E-19 draft after a value cleared while closed |
| `test21-mobile-exhibitions-filter` | mobile | E2E-21 `/exhibitions` filter `<select>` |
| `test21-zh-exhibitions` | desktop | E2E-22 `/zh/exhibitions` free badge in Chinese |
| `test22-markdown-routes` | desktop | E2E-23 markdown route table and `?from=`/`?to=` parsing (requests only) |
| `test23-admin-api-guard` | desktop | E2E-24 the six `/admin/api/*` routes answer 401 with no token (requests only) |
| `test24-feedback-form` | desktop | E2E-27 attachment size check, submit gate, multipart body (`/api/feedback` stubbed) |
| `test25-hydration-routes`, `test25-mobile-hydration-routes` | desktop, mobile | E2E-26 test14's two hydration checks on more routes, probe in `e2e/fixtures/hydration.ts` |
| `prod-smoke.prod.ts` | prod | E2E-25 production-build smoke. Only with `E2E_PROD=1` against a served `build:cf`; the command is in the file |

---

## Tier 2 cases (E2E-28 to E2E-44)

User-visible flows that had no E2E test, from `docs/test-plans/e2e-completion-plan.md` §5. Data: L live behind the no-data gate, F fixed rows through `page.route` (`e2e/tier2-fixtures.ts`), S stubbed API, R requests only, G no particular data. A `test.fail()` test asserts what the plan asks for and the code does not do yet. Remove its annotation in the commit that fixes the cause it names.

| Spec | Project | Cases | Data | What it asserts |
|------|---------|-------|------|-----------------|
| `test30-event-cells` | desktop | E2E-28, E2E-29 | L, R | Related links name every sibling cell and land with the matching tab and pill. Browse all and the home nav links reach their pages. BreadcrumbList, EventList JSON-LD and the crawler list are in the raw server HTML of a cell and a date page. `/zh/events/weekend/food` has a Chinese hero, the Food tab and the same Related cells. `test.fail()`: cell links keep `/zh` |
| `test31-zh-locale` | desktop | E2E-30, E2E-35 | L | Switching to 中 on `/?date=weekend&category=music` keeps the query, pill and tab, in Chinese, and a pill click stays on `/zh`. Five `/zh` content pages have their Chinese h1 and `<html lang>` zh. The FAQ takedown link preselects the takedown option. `test.fail()`: it lands on `/zh/contact` |
| `test31-mobile-zh-locale` | mobile | E2E-30 | G | The same switch through the `<select>` filters |
| `test32-not-found-redirects` | desktop | E2E-31, E2E-32 | R, G | Unknown pages (an `/admin` one too) answer 404 with the 404 heading, show the nav and offer a link home. Unknown cells show the site's not-found page, a link home and `noindex`. `/zh` unknown pages and cells show the Chinese copy and link home to `/zh`. Legacy `/events`, `/events/this-weekend/music?utm_source=x`, `/events/this-week` 308 to the real routes with the query kept. `test.fail()`: unknown cells answer 404 |
| `test33-cookie-notice` | desktop | E2E-33, E2E-34 | G | The notice shows on a first visit with a Privacy link and stays dismissed after "Got it" and a reload. The `/privacy` reset confirms in a status line and the notice is back after a reload |
| `test33-mobile-cookie-notice` | mobile | E2E-34 | G | The notice does not cover the filter selects, and stays dismissed |
| `test34-contact-failures` | desktop | E2E-36 | S | A 500 and then a 429 from `/api/contact` show an error line, keep every field and re-enable Send. `test.fail()`: the error line is a sentence, not the key `contact.form.errorBody` |
| `test35-machine-endpoints` | desktop | E2E-37, E2E-39 | R, L | The sitemap lists both homes and the 40 cells per locale. `llms.txt`, `data-sources.txt` and `feed.xml` answer with their type, and the feed has items. Canonical and hreflang on `/exhibitions`, `/concerts`, `/events/today/music`, `/zh/about` |
| `test36-mobile-grid` | mobile | E2E-38 | F | Home cards stack in one column, each wider than 85% of the viewport |
| `test37-admin-pages` | desktop | E2E-40, E2E-41, E2E-42 | F, S | A signed-out `/admin/review` goes to the login form. A rejected login shows GoTrue's message. Behind test15's mocked session: a review save answered while the next editor is typed in (#672), one that fails after its editor was closed and a last page left empty (#682), review paging, rules toggle and delete with Cancel and Confirm (the posted row ids), the runs day pager, the runs load-error alert, the scrapers table, logout |
| `test38-exhibition-status` | desktop | E2E-43, E2E-44 | L, F | `/exhibitions` shows "Recently ended (N)" and expanding lists the cards. On the home rail one exhibition reads Open now at 10:00 and Closed at 20:00, with no pill on the weekend view |

## Tier 3 cases (E2E-45 to E2E-48)

| Spec | Project | Cases | Data | What it asserts |
|------|---------|-------|------|-----------------|
| `test40-request-surfaces` | desktop | E2E-45, E2E-46 | R | `/` sets `sg-consent-default=granted` for SG and no country, `denied` for DE and GB, site-wide for a week. The picture `/about` names in `og:image` has an address on sgtoday.sg and is a 1200x630 PNG. The manifest lists `/icon`, `/icon1`, `/icon2`, `/apple-icon`, and each serves a PNG of its stated size |
| `test41-category-menu-keyboard` | desktop (700px) | E2E-47 | G | Enter opens the category "More" menu, Tab reaches an item, Enter selects it: the URL gets the category, the tab is selected, the menu closes. `test.fail()`: ArrowDown moves focus into the menu |
| `test42-clock-edges` | desktop | E2E-48 | G, F | Friday 23:59 offers This Week and Saturday 00:01 Next Week. One Asian Civilisations Museum exhibition reads Opening soon at 09:59, Open now at 10:00, Closed at Thursday 20:00, Closing soon at Friday 20:00 and Closed at 21:00; on Monday 14:00 a Science Centre one reads Closed beside it. At midnight the three time sections show with none Ended, at 23:59 only After Dark is live, and Early Birds and Afternoon Plans read Ended from 12:00 and 18:00, not a minute before. The week view labels 1 Jan 2027 Tomorrow at 31 Dec 23:59 and Today at 00:00. Not covered: which events a view lists at an edge (23:59 against 00:01, 1 Jan under Today and Tomorrow), a PostgREST window a browser fixture cannot move |
