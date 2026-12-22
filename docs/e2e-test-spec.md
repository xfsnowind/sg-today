# SG Today — E2E Test Specification

## Overview

Comprehensive end-to-end tests for the SG Today web app: home page (date-/category-filtered events), `/exhibitions` index page (chip filters, visit-date popover, sticky filter bar), plus secondary pages (FAQ, About, Contact). Each home-page test case maximizes coverage by verifying all features relevant to a given context (mockDate + viewport). Uses Playwright with `?mockDate=YYYY-MM-DDTHH:mm:ss` to control the SGT date/time. Exhibitions tests live in `test8-exhibitions.spec.ts` (home rail + page core, desktop), `test9-exhibitions-popover.spec.ts` (visit-date popover, desktop) and `test4-mobile-exhibitions.spec.ts` (mobile bottom sheet).

## Test Environment

- **Framework:** Playwright
- **Base URL:** `http://localhost:3000` by default (auto-started via `webServer` config). Override with `PLAYWRIGHT_BASE_URL` env var (skips the auto webserver) or `PLAYWRIGHT_PORT` (customises both base URL and managed webserver port). Useful when running E2E from a parallel git-worktree on an alternate port.
- **Viewports:**
  - Desktop: 1280x800
  - Mobile: 375x812 (iPhone 13/14, with touch emulation)

## Mock Date Reference

| Alias | mockDate param | Day & Time (SGT) | Purpose |
|-------|---------------|-------------------|---------|
| THU_MORNING | 2026-04-24T08:00:00 | Thu 8am | All sections upcoming, exhibitions open |
| THU_AFTERNOON | 2026-04-24T14:00:00 | Thu 2pm | Default daytime, filter interactions |
| THU_EVENING | 2026-04-24T20:00:00 | Thu 8pm | "Ended" badges, exhibitions closed |
| SAT_AFTERNOON | 2026-04-25T14:00:00 | Sat 2pm | Weekend pill behavior |
| SUN_AFTERNOON | 2026-04-26T14:00:00 | Sun 2pm | Weekend pill behavior |

---

## Test 1: Desktop — Weekday morning full page audit

**Context:** THU_MORNING, desktop viewport, default filters (today/all)
**URL:** `/?mockDate=2026-04-22T08:00:00`

This is the most comprehensive single test — verifies the entire page structure in a clean morning state where all sections are active.

### Nav bar
- SGtoday logo visible (link to `/`)
- Search bar visible as inline input (not icon-only)
- Feedback link visible

### Header
- h1 contains "What's on" and "today" with "(Thu, 24 Apr)" mock date suffix
- Subtitle text matches pattern "X events across Singapore" where X > 0

### Date pills (weekday set)
- 5 pills visible: Today, Tomorrow, This Weekend, **This Week**, Past Events
- "This Week" present (NOT "Next Week" — it's a weekday)
- "Today" pill has orange gradient background (active state)
- All other pills have gray surface background (inactive state)

### Category tabs
- 8 tabs visible: All, Music & Nightlife, Arts & Culture, Food & Drink, Sports & Fitness, Family & Kids, Workshops & Classes, Others
- Each tab has emoji icon + label text
- "All" tab has dark background (active state)
- All other tabs have gray surface background (inactive state)

### Time-of-day sections
- Events grouped by time: Early Birds (0-12), Afternoon Plans (12-18), After Dark (18+)
- Each section header has: emoji icon + section name + event count
- **No "Ended" badge** on any section (8am — all sections upcoming)
- Sections appear in chronological order

### Exhibitions & Attractions
- Section header "Exhibitions & Attractions" visible (if exhibition events exist)
- Horizontal scrollable card row, max 8 cards (`RAIL_MAX`); when totalCount > 8 a `+N more` end card links to `/exhibitions`
- Header shows count: "{N} ongoing" + "See all N →" link to `/exhibitions`
- Cards ranked by event lifecycle: future (Opens soon) → urgent (Last chance ≤7d) → new (just opened) → limited → daily; within bucket sorted by date proximity
- Exhibition cards have: image, title, venue, time line (e.g. "🔥 Last 3 days · ends Mon" / "✨ New · opened today" / "Until 30 Aug · 121d left"), and a status pill (Open now / Closing soon / Opening soon / Closed) when `dateFilter==="today"`
- Free events get a "Free" pill on the image
- Closed venues: reduced opacity (60%)

### Event card structure
- At least 1 event card visible
- Card anatomy: image (or gradient placeholder), time badge (orange left border), title (max 2 lines), venue with pin icon, category tags (up to 3)
- Free events: no price badge shown (price area empty)
- Paid events: price shown as "$X" or "$X – $Y" (amber badge)
- If any events without image: gradient placeholder with category emoji

### Section collapse/expand
- If any section has >10 events: only 10 shown initially
- "View all X" link visible at bottom
- Click → expands to show all events
- "Show less" link appears → click collapses back to 10

### Sticky header
- Scroll down 500px
- Nav bar remains fixed at top (top: 0)
- Filter section (date pills + category tabs) sticks below nav (top: ~56px)
- Filter section has glassmorphism background (backdrop-blur, translucent white)
- Date pills are in flex-wrap layout on desktop
- Category tabs are in flex-wrap layout on desktop

### Scroll-to-top button
- At page top: button with `aria-label="Scroll to top"` exists but is invisible (opacity-0, pointer-events-none)
- After scrolling 500px+: button becomes visible (opacity-100)
- Click button → page scrolls to top (scrollY ≈ 0)
- Button becomes invisible again

---

## Test 2: Desktop — Thursday evening full audit

**Context:** THU_EVENING, desktop viewport, default filters (today/all)
**URL:** `/?mockDate=2026-04-22T20:00:00`

Comprehensive evening audit — verifies all time-sensitive states that differ from the morning view: ended sections, section reordering, closed exhibitions, and After Dark as the primary active section.

### Header & subtitle
- h1 contains "What's on" and "today" with "(Thu, 24 Apr)" mock date suffix
- Subtitle shows event count: "X events across Singapore" (X > 0)
- Date pills: Today (active), Tomorrow, This Weekend, This Week, Past Events (weekday set, same as morning)

### "Ended" badge behavior
- Early Birds section (if has events): "Ended" text visible, section at reduced opacity (opacity-60)
- Afternoon Plans section (if has events): "Ended" text visible, section at reduced opacity
- After Dark section: **no** "Ended" badge (8pm is within 18-24 range), full opacity, active
- Active sections (After Dark) appear **before** ended sections in DOM order

### After Dark as primary section
- After Dark section is the first visible section (not pushed below ended ones)
- Section has events with valid cards: title, time badge, venue, category tags
- Event times are in the evening range (18:00+)
- Section collapse/expand works if >10 events

### Exhibitions evening status
- Exhibitions section header shows "{N} ongoing" + "See all N →" link (count is total all-day events, not filtered by venue open hours)
  - On Fridays at 8pm, some venues have extended hours (ACM/Peranakan to 9pm, Gardens by the Bay to 9pm, Esplanade to 10pm) so not all card status pills may be "Closed"
- At least some exhibition cards should show "Closed" status pill in muted color (default venues close at 6pm)
- Closed cards at reduced opacity (60%)

### Sold-out event cards (if any)
- Sold-out cards have "Sold Out" badge on image
- Card at 70% opacity with grayscale filter
- Sold-out events sorted to bottom of their section

### Tomorrow has no "Ended"
- Navigate to `/?date=tomorrow&mockDate=2026-04-22T20:00:00`
- Verify: **no** "Ended" badge on any section (the SECTION badge only applies to the "today" filter; the separate per-CARD "Ended" badge only appears while a search is active — see `web-architecture.md` §3)
- Time sections are all active (full opacity)
- All sections in chronological order (Early Birds → Afternoon → After Dark)

### Sticky header at evening
- Scroll down 500px
- Sticky filter bar visible with date pills and category tabs
- Click "After Dark" section — verify it's interactable while sticky header is present
- Scroll-to-top button visible after scrolling

---

## Test 3: Desktop — Filters, search, multi-day, report modal

**Context:** THU_AFTERNOON, desktop viewport
**URL:** `/?mockDate=2026-04-22T14:00:00`

The biggest test — covers all interactive features in a single Thursday afternoon desktop session: filter switching with URL sync, multi-day grouping verification, search behavior, pagination, and report modal lifecycle.

### Date pill switching — Tomorrow
- Click "Tomorrow" pill:
  - URL updates to contain `date=tomorrow` (and `mockDate` preserved)
  - h1 updates to "What's on tomorrow"
  - "Tomorrow" pill becomes active (orange), "Today" becomes inactive (gray)

### Date pill switching — Weekend (+ multi-day grouping)
- Click "This Weekend" pill:
  - URL contains `date=weekend`
  - h1 shows "this weekend"
  - Events switch to **multi-day grouping** (NOT time-of-day sections)
  - Date group headers visible for Saturday and Sunday
  - Each header has: day-of-week icon + day name + full date + event count
  - Saturday icon: party/celebration emoji; Sunday icon: sun emoji
  - No time-of-day sections (Early Birds/Afternoon/After Dark) within date groups
  - **No earlier-date sections:** weekday headers (Monday–Friday) must NOT appear — weekend view only shows Saturday/Sunday
  - Exhibitions & Attractions section should **NOT** appear

### Date pill switching — Week (+ multi-day grouping)
- Click "This Week" pill:
  - URL contains `date=week`
  - Multi-day grouping with day-of-week headers
  - **No earlier-date sections:** past days within the week must NOT appear. On Thursday, Monday/Tuesday/Wednesday sections must be absent (all their events have ended and are filtered out by `isEventOver()`)
  - Thursday (today's date): pin icon + "Today" label
  - Thursday: arrow icon + "Tomorrow" label
  - Friday: party emoji
  - Saturday: celebration emoji; Sunday: sun emoji
  - Only dates from today (Thursday) onward should have section headers
  - Exhibitions & Attractions section should **NOT** appear

### Date pill switching — Past
- Click "Past Events" pill:
  - URL contains `date=past`
  - h1 shows "Past events" (with "events" in muted color, different from other headings)

### Category switching
- Click "Today" to return to today view
- Click "Arts & Culture" tab:
  - URL contains `category=arts`
  - Tab becomes active (dark bg, white text)
  - "All" tab becomes inactive
  - Event cards show arts-related category tags

### Combined filter (category + multi-day)
- Click "This Weekend" pill (with "Arts & Culture" still active):
  - URL contains both `date=weekend` and `category=arts`
  - Events are multi-day grouped AND filtered to arts category
  - Both "This Weekend" pill (orange) and "Arts & Culture" tab (dark) visually active

### Reset to defaults
- Click "Today" pill then "All" tab:
  - URL becomes clean: only `mockDate` param remains (no `date=` or `category=`)
  - Both "Today" (orange) and "All" (dark) are active

### Weekend day-of-week — "Next Week" pill
- Navigate to `/?mockDate=2026-04-25T14:00:00` (Saturday)
- Date pills show: Today, Tomorrow, This Weekend, **Next Week**, Past Events
- "Next Week" present (NOT "This Week" — it's a weekend day)
- h1 contains "(Sat, 25 Apr)"
- Click "Next Week" pill:
  - URL contains `date=next-week`
  - Multi-day grouping with headers only for next week's dates (Mon Apr 27 – Sun May 3)
  - **No current-week sections:** Saturday Apr 25 and Sunday Apr 26 headers must NOT appear — next-week view only shows the following Monday–Sunday
  - Section headers should include "Monday", "Tuesday", etc. for next week
- Navigate to `/?mockDate=2026-04-26T14:00:00` (Sunday)
- Same pill set with "Next Week"
- h1 contains "(Sun, 26 Apr)"
- Navigate back to `/?mockDate=2026-04-24T14:00:00` (Thursday) for remaining tests

### Loading overlay
- During any filter switch: loading overlay appears
  - Spinner + "Loading events..." text
  - Content behind at reduced opacity (40%)
  - Overlay dismisses when data loads

### Search flow
- Click "Today" + "All" to reset filters first
- Search input in nav bar is visible and focusable
- Click search bar (or press `/` keyboard shortcut)
- Type a search term (e.g., "music")
- Wait 400ms (300ms debounce + buffer)
- Events update: count in subtitle changes
- Category filter is bypassed — results come from all categories

### Search overrides category
- Clear search, select "Music & Nightlife" category
- Then search for "workshop"
- Results should include workshop events even though music tab appears selected
- Clear search text → events revert to music-only filtered results

### Empty results
- Search for "xyznonexistent12345678"
- Wait for debounce
- "No events found" text visible (centered)
- No time sections visible
- No exhibitions section visible
- Subtitle shows "Discover events across Singapore" (0 events fallback text)

### Pagination (load more)
- Clear search, click "All" category
- Click "This Week" pill (week filter has many events)
- If total events > 200: "Load More" button visible below event list
- Click Load More → more events appended below existing ones
- Event count increases
- If all events loaded: "Load More" button disappears

### Report modal — open
- Click "Today" + "All" to reset filters
- Hover over the first event card
- Report/flag icon becomes visible
- Click the report icon
- Bottom-sheet modal slides up from bottom

### Report modal — content & submit
- Event title shown in modal header
- 7 issue type chips visible: Wrong date, Wrong time, Wrong venue, Wrong price, Event cancelled, Already sold out, Other issue
- Each chip has emoji icon + label text
- Details textarea (optional) visible
- Click "Wrong date" chip → selected state (visually highlighted)
- Click "Wrong time" chip → also selected (multi-select works)
- Type "Event moved to next week" in details textarea
- Click Submit
- Button shows loading state (disabled + spinner)
- Success state appears: green checkmark icon + "Thanks for reporting!" text
- "Done" button visible

### Report modal — close (3 methods)
- Click "Done" → modal closes
- Reopen modal, press Escape → modal closes
- Reopen modal, click backdrop (area outside modal) → modal closes
- After each close: modal is no longer in DOM or is hidden

### Calendar button — Add to Calendar interaction
- Hover over first event card → calendar button appears (aria-label "Add to Calendar")
- Click calendar button → dropdown/popover shows "Google Calendar" and "Download .ics"
- Verify "Google Calendar" option links to `calendar.google.com` URL
- Verify "Download .ics" option triggers a download

---

## Test 4: Mobile — Full mobile experience

**Context:** THU_AFTERNOON, mobile viewport (375x812, touch)
**URL:** `/?mockDate=2026-04-22T14:00:00`

Tests everything unique to the mobile layout in one flow.

### Mobile filter dropdowns
- Two `<select>` dropdowns visible side by side in a single row (NOT pill strips)
- Date dropdown: orange gradient background, shows "Today" as current value
- Category dropdown: dark background, shows "All" with icon as current value
- Desktop pill components (DatePills, CategoryTabs) are **hidden** on mobile
- Change date dropdown to "Tomorrow" → events refresh, h1 updates
- Change category dropdown to "music" → events filter to music

### Sticky filter bar
- Scroll down 400px past the h1 header
- Nav bar stays at top (sticky)
- Filter dropdown row sticks below nav (~56px from top)
- Sticky bar has glassmorphism (backdrop-blur, translucent white background)
- h1 has scrolled away and is no longer visible

### Single-column event grid
- Event cards render in 1-column layout (not 2-column)
- Cards span full width

### Mobile search
- Search appears as icon button in nav (not inline input)
- Tap search icon → overlay slides in
- Overlay has full-width input with backdrop blur
- Type query → events filter after debounce
- Press Escape → overlay closes

### Scroll-to-top on mobile
- Scroll down 800px
- Scroll-to-top button element exists with `opacity-100` class (visible)
- Tap button → page scrolls to top

---

## Test 5: SSG routes load correctly

**Context:** Desktop viewport, no mockDate

Verifies that the pre-generated static pages at `/events/[date]/[category]` load with correct content.

### Route list
Test each route returns a valid page (HTTP 200, has h1, has event content or empty state):
- `/events/today/music` → h1 contains "today", Music tab active
- `/events/tomorrow/arts` → h1 contains "tomorrow", Arts tab active
- `/events/weekend/food` → h1 contains "this weekend", Food tab active
- `/events/week/sports` → h1 contains "this week", Sports tab active
- `/events/next-week/family` → h1 contains "next week", Family tab active
- `/events/today/workshops` → h1 contains "today", Workshops tab active
- `/events/today/others` → h1 contains "today", Others tab active

### Route consistency
- Each page has proper nav bar, footer, and filter components
- Active date pill matches the route's date param
- Active category tab matches the route's category param

### BreadcrumbList JSON-LD
- Each SSG page contains a `<script type="application/ld+json">` with `@type: "BreadcrumbList"`
- Breadcrumb items: Home → Date → Category (3 levels for date+category pages)

### Related links section
- Each SSG page has a "Related Events" nav section at the bottom
- Contains links to other categories for the same date
- Contains links to other dates for the same category
- Links use correct `/events/[date]/[category]` paths

---

## Test Summary

| # | Test Name | mockDate | Viewport | Key Coverage |
|---|-----------|----------|----------|-------------|
| 1 | Weekday morning full audit | Thu 8am | Desktop | Nav, header, weekday pills, categories, time sections (no Ended), exhibitions open, event cards, collapse/expand, sticky, scroll-to-top |
| 2 | Evening full audit | Thu 8pm | Desktop | Header, Ended badges, section reordering, After Dark primary, exhibitions all closed, sold-out cards, tomorrow no Ended, sticky, scroll-to-top |
| 3 | Filters, search, multi-day, modal | Thu 2pm + Sat/Sun | Desktop | All date/category switches, URL sync, weekend/week grouping, Sat/Sun "Next Week" pill, search, empty state, pagination, loading overlay, report modal, calendar button |
| 4 | Mobile full experience | Thu 2pm | Mobile | Dropdown filters, sticky, single-column grid, mobile search overlay, scroll-to-top |
| 5 | SSG route parity | — | Desktop | 7 static routes load with correct active filters |
| 6 | About / Contact | — | Desktop | Static page render + contact form happy path |
| 7 | FAQ | — | Desktop | FAQ accordion, anchor links, deep-linked answers |
| 8 | Exhibitions home rail + page | Fri 10am | Desktop | Home rail render / overflow end card / equal heights / lifecycle ranking; `/exhibitions` hero + Nav + Footer; sticky filter; chip filter applies to type sections AND Last chance; visit-window-driven Last chance / Recently ended visibility; "Back to all events" link; nav search filters in place on /exhibitions (?search= stays on the page — no home redirect) |
| 9 | Exhibitions visit-date popover | — | Desktop | Portal anchored to trigger + scroll-resize follow; inline range calendar (no native inputs, in-bounds future days derived from the real SGT clock); bounds `[today, today+30d]` — yesterday disabled, prev-month nav disabled on open, nav + days clamp at today+30; Apply commits / Cancel-Escape-outside-click discard / Clear immediate-commit; preset chips (Today / Weekend / Next 7 / Next 30) reflect onto the calendar; earlier tap restarts the range (from > to unrepresentable); reopen resets draft |
| 4b | Exhibitions mobile bottom sheet | — | Mobile | Sticky filter strip; popover renders as `fixed bottom-0` full-width sheet with drag handle + backdrop; backdrop tap dismisses; z-index above page content; preset+Apply commits to URL; horizontal Last chance rail scrolls; touch targets ≥32×32 |
| 12 | Home date-range picker | Wed 2pm | Desktop | Shared `<DateRangePicker>` trigger rendered inside the pill row (DatePills `trailing` slot — dashed custom pill idle, active-preset gradient when applied); popover has NO preset shortcuts (pill row is the fast path) and NO native date inputs — inline Monday-start range calendar (tap start → tap end, hover previews the band); out-of-window days disabled and month nav clamped to `[today, today+30d]`; tap-tap range + Apply commits `?from=&to=`; discrete pills deselect while range active; event grid day-grouped under a range; pill click clears range from URL; URL preload restores range; Clear restores Today |
| 12m | Home mobile date-range sheet | Wed 2pm | Mobile | Trigger joins the two `<select>` pills (≥32px touch target); bottom sheet (no preset shortcuts, inline range calendar) tap-tap range + Apply commits `?from=&to=`; date `<select>` flips to "Custom dates" sentinel while range active; selecting a real preset clears the range; URL preload restores sentinel + active trigger label |

---

## Tier 2 cases (E2E-28 to E2E-44)

User-visible flows that had no E2E test, from `docs/test-plans/e2e-completion-plan.md` §5. Data: L live behind the no-data gate, F fixed rows through `page.route` (`e2e/tier2-fixtures.ts`), S stubbed API, R requests only, G no particular data. A `test.fail()` test asserts what the plan asks for and the code does not do yet. Remove its annotation in the commit that fixes the cause it names.

| Spec | Project | Cases | Data | What it asserts |
|------|---------|-------|------|-----------------|
| `test30-event-cells` | desktop | E2E-28, E2E-29 | L, R | Related links name every sibling cell and land with the matching tab and pill. Browse all and the home nav links reach their pages. BreadcrumbList, EventList JSON-LD and the crawler list are in the raw server HTML of a cell and a date page. `/zh/events/weekend/food` has a Chinese hero, the Food tab and the same Related cells. `test.fail()`: cell links keep `/zh` |
| `test31-zh-locale` | desktop | E2E-30, E2E-35 | L | Switching to 中 on `/?date=weekend&category=music` keeps the query, pill and tab, in Chinese, and a pill click stays on `/zh`. Five `/zh` content pages have their Chinese h1 and `<html lang>` zh. The FAQ takedown link preselects the takedown option. `test.fail()`: it lands on `/zh/contact` |
| `test31-mobile-zh-locale` | mobile | E2E-30 | G | The same switch through the `<select>` filters |
| `test32-not-found-redirects` | desktop | E2E-31, E2E-32 | R, G | Unknown pages answer 404 with the 404 heading. Unknown cells show the site's not-found page, a link home and `noindex`. Legacy `/events`, `/events/this-weekend/music?utm_source=x`, `/events/this-week` 308 to the real routes with the query kept. `test.fail()`, one per cause: unknown pages offer a link home; unknown cells answer 404; `/zh` unknown cells are Chinese; `/zh` unknown pages are Chinese (needs the first and third causes fixed) |
| `test33-cookie-notice` | desktop | E2E-33, E2E-34 | G | The notice shows on a first visit with a Privacy link and stays dismissed after "Got it" and a reload. The `/privacy` reset confirms in a status line and the notice is back after a reload |
| `test33-mobile-cookie-notice` | mobile | E2E-34 | G | The notice does not cover the filter selects, and stays dismissed |
| `test34-contact-failures` | desktop | E2E-36 | S | A 500 and then a 429 from `/api/contact` show an error line, keep every field and re-enable Send. `test.fail()`: the error line is a sentence, not the key `contact.form.errorBody` |
| `test35-machine-endpoints` | desktop | E2E-37, E2E-39 | R, L | The sitemap lists both homes and the 40 cells per locale. `llms.txt`, `data-sources.txt` and `feed.xml` answer with their type, and the feed has items. Canonical and hreflang on `/exhibitions`, `/concerts`, `/events/today/music`, `/zh/about` |
| `test36-mobile-grid` | mobile | E2E-38 | F | Home cards stack in one column, each wider than 85% of the viewport |
| `test37-admin-pages` | desktop | E2E-40, E2E-41, E2E-42 | F, S | A signed-out `/admin/review` goes to the login form. A rejected login shows GoTrue's message. Behind test15's mocked session: review paging, rules toggle and delete with Cancel and Confirm (the posted row ids), the runs day pager, the runs load-error alert, the scrapers table, logout |
| `test38-exhibition-status` | desktop | E2E-43, E2E-44 | L, F | `/exhibitions` shows "Recently ended (N)" and expanding lists the cards. On the home rail one exhibition reads Open now at 10:00 and Closed at 20:00, with no pill on the weekend view |

## Tier 3 cases (E2E-45 to E2E-48)

| Spec | Project | Cases | Data | What it asserts |
|------|---------|-------|------|-----------------|
| `test40-request-surfaces` | desktop | E2E-45, E2E-46 | R | `/` sets `sg-consent-default=granted` for SG and no country, `denied` for DE and GB, site-wide for a week. The OG and Twitter images are 1200x630 PNGs. The manifest lists `/icon`, `/icon1`, `/icon2`, `/apple-icon`, and each serves a PNG of its stated size |
| `test41-category-menu-keyboard` | desktop (700px) | E2E-47 | G | Enter opens the category "More" menu, Tab reaches an item, Enter selects it: the URL gets the category, the tab is selected, the menu closes. `test.fail()`: ArrowDown moves focus into the menu |
| `test42-clock-edges` | desktop | E2E-48 | G, F | Friday 23:59 offers This Week and Saturday 00:01 Next Week. One Asian Civilisations Museum exhibition reads Opening soon at 09:59, Open now at 10:00, Closed at Thursday 20:00, Closing soon at Friday 20:00 and Closed at 21:00; on Monday 14:00 a Science Centre one reads Closed beside it. At midnight the three time sections show with none Ended, at 23:59 only After Dark is live, and Early Birds and Afternoon Plans read Ended from 12:00 and 18:00, not a minute before. The week view labels 1 Jan 2027 Tomorrow at 31 Dec 23:59 and Today at 00:00. Not covered: which events a view lists at an edge (23:59 against 00:01, 1 Jan under Today and Tomorrow), a PostgREST window a browser fixture cannot move |
