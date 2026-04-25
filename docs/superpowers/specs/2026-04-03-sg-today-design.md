# SG Today — Design Spec

**Project:** SG Today — "What's happening in Singapore today"
**Author:** Hui Li + Claude
**Date:** 2026-04-03
**Status:** Approved

---

## 1. Overview

SG Today is an event discovery platform for Singapore, serving both tourists and locals. It aggregates events from 20+ data sources and presents them in a visual, image-forward interface with category filtering, date navigation, and full-text search.

**Working name:** SG Today
**Primary color:** `#FF6B35` (warm sunset orange)
**Language:** English (events displayed in original language from source)
**Target audience:** Tourists and locals in Singapore

---

## 2. Phasing

### Phase 1 — MVP (in progress)

- Event listing website (responsive, horizontal card layout — Plan B)
- 2-column horizontal card grid (image left, info right) on desktop, 1-column on mobile
- 8 category tabs (scrollable pills with fade indicator): All, Music & Nightlife, Arts & Culture, Food & Drink, Sports & Fitness, Family & Kids, Free Events, Workshops & Classes
- 5 date pills: Today / Tomorrow / This Weekend / This Week / Past Events
- Full-text search with debounce
- Instant filtering (no page reloads)
- Collapsible time-of-day sections (10 events default, "View all" to expand)
- Time-of-day section priority sorted by current SGT time (current/upcoming first, past last)
- Past event filtering: events with end_time passed move to "Past Events" tab (uses Supabase server time)
- Auto-expire: events without end_time expire 3 hours after start_time
- Smart image handling: real images when available, branded gradient placeholders when not
- Events without specific time show no time (not misleading "8:00 AM")
- 15 data sources (11 automated + 4 agent-browser scraped), ~1000 events
- GA4 analytics abstraction layer ready (needs measurement ID)
- English UI (event content displayed as-is from source)
- Data quality rules enforced (see `docs/data-quality-rules.md`)
- Package manager: pnpm + oxlint

**Phase 1 remaining:**
- GA4 measurement ID setup
- Cloudflare Pages deployment
- Expo mobile app (React Native)
- Additional data sources (Ce La Vi, Bandwagon, Peatix SG filter)

**Phase 1 — Completed since initial spec:**
- Self-healing date/time extraction system (DB rules + handler chain + DeepSeek fallback)
- Admin panel: review flagged events, manage rules, scraper run history with extraction reports
- Feedback page (`/feedback`) with email delivery via Resend
- SEO foundation: SSR homepage, 6 keyword-targeted landing pages, JSON-LD schema (WebSite + ItemList + Event + BreadcrumbList), `sitemap.ts`, `robots.ts`, OG/Twitter metadata, `next/font` migration
- WhatsApp share button on event cards (Web Share API)
- Scraper bulk upsert (O(2) DB calls per batch); GitHub Actions timeout 45 min
- Supabase RLS on `date_format_rules` table
- Recurring events pipeline: `event_occurrences` table, unified text parser, DeepSeek fallback
- Report event issue: flag button on cards → bottom-sheet modal → email to admin via Resend (`/api/report-event`)
- Sticky filter bar: date pills + category tabs stick below nav on scroll (glassmorphism)
- Mobile responsive filters: two compact dropdown selects (date + category) in single row on <640px
- Scroll-to-top button: floating orange button, appears on scroll, smooth scroll back to top
- Playwright E2E tests: 5 comprehensive specs (15 assertions) covering all page states and interactions

### Phase 1.5

- Google Ads integration
- ✅ Calendar export (Google Calendar deep link + ICS download on event cards)
- ✅ Affiliate URL tagging (Eventbrite `aff=sgtoday`, Klook `aid=sgtoday`, UTM params on all outbound links)
- ✅ BreadcrumbList JSON-LD on SSG pages
- ✅ Internal cross-links on SSG pages (same-date/same-category navigation)
- ✅ WhatsApp share UTM tracking (`utm_source=whatsapp_share`)
- ✅ GA4 conversion funnel events (`filter_change`, `report_event_submit`, `calendar_add`)

### Phase 2

- User accounts (required for custom tabs)
- Custom tab ordering
- Personalized "For You" tab
- Map view
- Push notifications ("Events near you today")
- View mode toggle (horizontal list vs overlay grid)
- Featured/promoted event placement (commercial)
- Chinese UI translation (i18n)

### Phase 3

- User-submitted events
- Paid tiers for event organizers to publish

---

## 3. Tech Stack

| Layer                | Technology          | Notes                                                             |
| -------------------- | ------------------- | ----------------------------------------------------------------- |
| **Web frontend**     | Next.js             | SSR/SSG, Cloudflare Pages                                         |
| **Mobile app**       | Expo + React Native | iOS + Android, EAS for builds/deploys                             |
| **Backend / DB**     | Supabase            | PostgreSQL + PostGIS + Auth + REST API + Realtime                 |
| **Deployment (web)** | Cloudflare Pages    | Unlimited free bandwidth, SG edge node                            |
| **Scraper worker**   | Node.js             | Separate service on Railway/Render (~$5/mo), cron every 15-30 min |
| **Analytics**        | GA4                 | Via abstraction layer; future migration to self-hosted PostHog    |
| **Monorepo**         | Turborepo           | Shared packages: types, API client, analytics                     |

### Future migration paths

- **Supabase** → self-hosted Supabase (Docker Compose) when costs exceed ~$100/mo
- **GA4** → self-hosted PostHog when needing deeper product analytics
- **Cloudflare** → AWS/other if Next.js compatibility becomes a blocker

---

## 4. Data Sources

~1,000 events from 11 automated + 4 agent-browser scraped sources.

**Automated scrapers (11 sources) ✅ DONE:**

| Source | Events | Method | Time Source |
|--------|--------|--------|-------------|
| SISTIC | ~308 | CMS JSON API + detail API time enrichment | `event_date_notes` (not `publish_end_date_time`) |
| NLB | ~272 | REST API (`/main/api/Event/EventFilter`) | `eventDate.startDateTime` (real times) |
| Eventbrite | ~140 | Destination Search API + Media API | `start_date` + `start_time` fields |
| Meetup | ~93 | GraphQL gql2 API (5 pages) | `dateTime` (ISO with timezone) |
| NParks | ~45 | POST HTML fragment + time from `event-card-particular` | `HH:MMAM` after `<br/>` in card |
| OnePA | ~42 | JSON API (6 keywords) | `sessionTime` field |
| Visit Singapore | ~34 | Page embedded JSON | Date only (no time — long-running events) |
| GBTB | ~24 | AEM JSON API, time from `info` HTML field | `gbb-hours` span (e.g. "9.00am - 9.00pm") |
| Sports Hub | ~22 | Drupal HTML, card regex `event-card col` | Date from `event-card__time` div |
| Esplanade | ~11 | HTML anchor scan | Date only (midnight UTC fallback) |
| National Gallery | ~9 | AEM JSON API | Date string only (midnight UTC fallback) |

**Agent-browser scraped (4 sources, manual trigger):**

| Source | Events | Method |
|--------|--------|--------|
| Zouk | ~12 | JSON-LD from events page, individual URLs |
| ActiveSG | ~7 | HubSpot API (`/_hcms/api/evnetsCalendarData`) from page context |
| Mandai Wildlife | ~7 | `data-props` JSON attribute |
| Sentosa | ~5 | `__JSS_STATE__` JSON (API returns 500, fallback to SSR) |

**Not yet accessible:**

- e27 (Cloudflare blocks, API needs CF cookies)
- Marquee Singapore (SSL certificate broken)
- Resident Advisor (403 blocked)
- Marina Bay Sands entertainment (Akamai WAF — events covered via SISTIC)
- Ce La Vi, Atlas Bar, 1-Altitude, Jigger & Pony (Instagram-only)

**Disabled:**

- Reddit (low content quality — generic posts, not events)
- STB TIH API (shut down July 2025, replaced by Visit Singapore scraper)
- Peatix (API doesn't filter by SG)

**Evaluated and rejected:**

- Klook (1,030 SG listings, but ~96% are permanent attraction tickets — zoo, theme parks, restaurant vouchers — not time-specific events. API: `klook.com/v2/usrcsrv/search/country/15/activities`. Kept as affiliate partner only.)

### Data Quality

- Data quality rules documented in `docs/data-quality-rules.md`
- Upsert protection: never overwrite existing `image_url` with null
- Time validation: no scrape timestamps allowed (midnight UTC for unknown times)
- Link validation: all URLs must be individual event pages (not generic listings)
- Eventbrite URLs use universal `eventbrite.sg/e/{id}` format

### Deduplication

- `UNIQUE(source, source_id)` constraint prevents duplicate events per source
- Cross-source deduplication (e.g. GBTB + Visit SG Sakura) — future improvement

---

## 5. Data Model

### events

| Column      | Type               | Notes                                     |
| ----------- | ------------------ | ----------------------------------------- |
| id          | uuid PK            |                                           |
| title       | text               | Original language from source             |
| description | text               |                                           |
| language    | text DEFAULT 'en'  | 'en', 'zh', 'ms', etc.                    |
| start_time  | timestamptz        |                                           |
| end_time    | timestamptz        |                                           |
| venue_id    | uuid FK → venues   |                                           |
| category    | text[]             | Array: ["music", "free"] — multi-category |
| price_min   | decimal            | null = not listed                         |
| price_max   | decimal            |                                           |
| currency    | text DEFAULT 'SGD' |                                           |
| is_free     | boolean            |                                           |
| is_sold_out | boolean            |                                           |
| ticket_url  | text               |                                           |
| image_url   | text               |                                           |
| source      | text               | 'eventbrite', 'sistic', etc.              |
| source_id   | text               | Original ID from source                   |
| source_url  | text               | Link back to original                     |
| status      | text               | 'active', 'cancelled', 'postponed'        |
| created_at  | timestamptz        |                                           |
| updated_at  | timestamptz        |                                           |

Constraints: `UNIQUE(source, source_id)`

### venues

| Column   | Type             | Notes                                   |
| -------- | ---------------- | --------------------------------------- |
| id       | uuid PK          |                                         |
| name     | text             |                                         |
| address  | text             |                                         |
| area     | text             | 'clementi', 'jurong_east', etc.         |
| location | geography(Point) | PostGIS — for Phase 2 "near me" queries |
| website  | text             |                                         |

### categories

| Column     | Type    | Notes                         |
| ---------- | ------- | ----------------------------- |
| id         | text PK | 'music', 'arts', 'food', etc. |
| label      | text    | 'Music & Nightlife'           |
| icon       | text    | Emoji or icon name            |
| sort_order | int     |                               |
| is_active  | boolean |                               |

### scraper_runs

| Column         | Type        | Notes                          |
| -------------- | ----------- | ------------------------------ |
| id             | uuid PK     |                                |
| source         | text        |                                |
| started_at     | timestamptz |                                |
| finished_at    | timestamptz |                                |
| events_found   | int         |                                |
| events_created | int         |                                |
| events_updated | int         |                                |
| status         | text        | 'success', 'failed', 'partial' |
| error_message  | text        |                                |

### Category definitions

| ID        | Label               |
| --------- | ------------------- |
| all       | All                 |
| music     | Music & Nightlife   |
| arts      | Arts & Culture      |
| food      | Food & Drink        |
| sports    | Sports & Fitness    |
| family    | Family & Kids       |
| free      | Free Events         |
| workshops | Workshops & Classes |

---

## 6. UI Design

### 6.1 Design Direction

**Aesthetic:** Light theme, editorial calm with warm orange accents. Horizontal card layout (Plan B) with generous whitespace.
**Inspiration sources:** Airbnb search results (horizontal cards), Eventbrite (urgency badges), TimeOut (editorial sections), Peatix (brand color in data).

**Key design tokens:**
| Token | Value |
|-------|-------|
| Primary orange | `#FF6B35` |
| Orange light | `#FF8F4A` |
| Background | `#FFFFFF` |
| Surface / raised | `#F5F5F7` |
| Card background | `#FFFFFF` |
| Card shadow | `0 1px 3px rgba(0,0,0,0.08)` |
| Text primary | `#1a1a1a` |
| Text secondary | `#6b7280` |
| Text muted | `#9ca3af` |
| Border | `rgba(0,0,0,0.08)` |
| Display font | Outfit (700-900) |
| Body font | DM Sans (400-600) |
| Card border-radius | 12px |
| Grid gap | 14px |

### 6.2 Page Layout

**Desktop (>=640px):**

```
[Sticky Nav: Logo | Search (inline input) | Feedback]              ← sticky top-0 z-50
[Hero Headline: "What's on today" + event count]                    ← scrolls away
[Sticky Filter Bar]                                                 ← sticky top-14 z-40, glassmorphism
  [Date pills: Today | Tomorrow | This Weekend | This Week | Past]  ← flex-wrap
  [Category tabs: All | Music | Arts | Food | ... | Others]         ← flex-wrap
[Exhibitions & Attractions — horizontal scroll]
[Section: Current time-of-day — 2-column horizontal card list]
[Section: Next time-of-day — 2-column horizontal card list]
[Section: Past time-of-day — 2-column horizontal card list]
[Load more button]
[Footer]
[Scroll-to-top button]                                              ← fixed bottom-right, appears on scroll
```

**Mobile (<640px):**

```
[Sticky Nav: Logo | Search (icon) | Feedback]                      ← sticky top-0 z-50
[Hero Headline: "What's on today" + event count]                    ← scrolls away
[Sticky Filter Bar]                                                 ← sticky top-14 z-40, glassmorphism
  [Date dropdown (orange) | Category dropdown (dark)]               ← single row, two <select> elements
[Exhibitions & Attractions — horizontal scroll]
[Section: Current time-of-day — 1-column card list]
[Section: Next time-of-day — 1-column card list]
[Load more button]
[Footer]
[Scroll-to-top button]                                              ← fixed bottom-right, appears on scroll
```

**Sticky filter bar:** Both date and category filters stick below the nav (top: 56px) with glassmorphism background (`bg-white/90 backdrop-blur-md`). On desktop, filters render as pill/tab buttons with flex-wrap. On mobile, filters collapse into two compact `<select>` dropdowns side by side — date dropdown with orange gradient, category dropdown with dark background.

**Scroll-to-top button:** Orange circular button at bottom-right (fixed position). Hidden at top (opacity-0, pointer-events-none). Fades in with slide-up animation when scrollY > 500px. Smooth-scrolls to top on click.

**Time-of-day section priority:** Sections are sorted by current SGT time — current/upcoming periods appear first, past periods move to the bottom. Example: at 3pm, order is Afternoon Plans → After Dark → Early Birds.

### 6.3 Event Card Design — Horizontal List Style (Plan B)

Each card is a horizontal row with image left, info right:

- **Image (left):** 220x150px on desktop, 160x115px on mobile. Rounded corners (12px). Gradient placeholder for events without images.
- **Badges on image:** Free (emerald), New (violet), Sold Out (red) — top-left of image.
- **Info (right):**
  - Time in orange (`#FF6B35`, Outfit 600, 14px) with orange left-border accent. Events without specific time show date ("4 Apr") instead.
  - Title (Outfit 700, 17px, max 2 lines) — hover changes to orange.
  - Venue (13px, muted color, truncated)
  - Category tags (11px pills, surface background)
- **Price badge:** Top-right of info area. Free=emerald, paid=amber, sold out=red strikethrough.

**No-image fallback:** Soft pastel gradient per category + emoji icon (30px, 20% opacity).

Gradient palettes per category (light mode — soft pastels):

- Music: light purple → light blue (`#f0e8ff` → `#e8f0ff`)
- Food: light gold → light orange (`#fff5e0` → `#fff0e0`)
- Sports: light teal → light blue (`#e0fff5` → `#e0f5ff`)
- Arts: light blue → light purple (`#e0f0ff` → `#ece0ff`)
- Workshop: light orange → light gold (`#fff0e0` → `#fff5e0`)

### 6.4 Urgency Badges

| Badge             | Color  | When to show           |
| ----------------- | ------ | ---------------------- |
| 🔥 Selling Fast   | Orange | >70% capacity sold     |
| 🔥 Almost Full    | Orange | >90% capacity sold     |
| 🎟 Last X Tickets | Red    | <50 tickets remaining  |
| ⏰ Ends Today     | Gold   | Event ends today       |
| New               | Purple | Added in last 24 hours |
| Sold Out          | Red    | No tickets available   |
| Free              | Teal   | is_free = true         |

### 6.5 Time-of-Day Sections

| Section         | Icon | Time Range         |
| --------------- | ---- | ------------------ |
| Early Birds     | 🌅   | Before 12:00 PM    |
| Afternoon Plans | ☀️   | 12:00 PM – 5:59 PM |
| After Dark      | 🌙   | 6:00 PM onwards    |

**Priority sorting:** Sections are dynamically sorted based on current Singapore time (SGT). Current/upcoming time periods appear first, past periods move to the bottom. Events without specific time default to the "Early Birds" section.

**Collapsible:** Each section shows 10 events by default (5 rows × 2 columns). "View all X →" link expands to show all.

**Time display:** Events with specific time show "7:30 pm". Events without time (midnight UTC) show date "4 Apr" instead.

### 6.6 Sold Out Events

- Card opacity: 0.5 (0.65 on hover)
- No hover lift animation
- Time and title text color: muted gray
- "Sold Out" badge top-left, price badge shows strikethrough

---

## 7. Analytics

### GA4 Implementation

- Track via abstraction layer (`trackEvent(name, params)`) that wraps GA4, ready for PostHog
- Set data retention to 14 months immediately

### Events to track

| Event                  | Parameters                                                    |
| ---------------------- | ------------------------------------------------------------- |
| `tab_click`            | category, source_page                                         |
| `event_card_click`     | event_title, event_source, event_category, is_free, link_url  |
| `date_pill_click`      | date_value                                                    |
| `search_query`         | query, results_count                                          |
| `load_more_click`      | section, offset                                               |
| `ticket_link_click`    | event_id, ticket_url, source                                  |
| `share_event`          | event_title, event_source, event_category, method             |
| `filter_change`        | filter_type, old_value, new_value                             |
| `report_event_submit`  | event_title, event_source, issue_types                        |
| `calendar_add`         | event_title, calendar_type (google \| ics)                    |
| `affiliate_link_click` | event_title, source, link_url, affiliate_program              |

---

## 8. Build Approach

**Solo developer, web-first:**

1. Ship Next.js website first with Tier 1 data sources (weeks 1-2)
2. Progressively add scraper sources (weeks 3-6, launch site; weeks 7-8 follow)
3. Add Expo mobile app after web is stable
4. Monorepo setup from day one (Turborepo) for shared packages

**Scraper worker build order:**

1. Eventbrite + STB APIs (site goes live)
2. Reddit + Meetup APIs
3. SISTIC + Esplanade + NLB scrapers
4. NParks + TimeOut + e27 + Peatix scrapers
5. OnePA + ActiveSG + university scrapers
6. Mall event pages — **site launches live here**
7. CNA + Telegram (post-launch) — Klook evaluated and rejected as data source (attractions, not events; kept as affiliate only)

---

## 9. Reference Sites Analyzed

| Site              | Key takeaway adopted                                         |
| ----------------- | ------------------------------------------------------------ |
| hvaskjerioslo.net | Detailed event data (price, sold-out, ticket link)           |
| visitoslo.com     | Multi-category URL filtering, quick date shortcuts           |
| visitbergen.com   | Category landing pages, day-grouped events                   |
| Eventbrite        | Urgency badges, editorial section curation                   |
| SISTIC            | Ranking numbers, colored section backgrounds                 |
| TimeOut Singapore | Typography hierarchy, size contrast for emphasis             |
| Esplanade         | Cinematic photography, "FEATURED" editorial label            |
| Visit Singapore   | Orange accent bars, split-panel layout, parallax cards       |
| Peatix            | Brand color in functional data (dates in green → our orange) |
| Meetup            | Position-based hierarchy, community photography              |

---

## 10. Monetization (Phase 1.5)

### Affiliate URL Tagging

Applied in the scraper pipeline (`apps/scraper/src/lib/affiliate.ts`) before Supabase upsert:

- **Eventbrite:** `?aff=sgtoday` (built-in affiliate param)
- **Klook:** `?aid=sgtoday`
- **All sources:** UTM params `utm_source=sgtoday&utm_medium=event_card&utm_campaign={source}`

Integrated into `upsertEvents()` — tags `source_url` and `ticket_url` automatically for all events.

### SEO Enhancements

- **BreadcrumbList JSON-LD** on all 36 SSG pages (Home → Date → Category)
- **Internal cross-links** at bottom of SSG pages (same-date other-categories + same-category other-dates)

---

## 11. Future Considerations (Not in Scope)

- RSS feed of daily events
- Email newsletter (daily digest)
- Telegram bot for event notifications
- Event organizer dashboard
- API for third-party integrations (hotels, travel apps)
