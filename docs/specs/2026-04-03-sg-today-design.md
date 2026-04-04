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

### Phase 1 — MVP

- Event listing website (responsive web + mobile app)
- Image-forward overlay card grid (5 per row desktop, 2 mobile)
- 8 category tabs (scrollable pills): All, Music & Nightlife, Arts & Culture, Food & Drink, Sports & Fitness, Family & Kids, Free Events, Workshops & Classes
- Quick date buttons: Today / Tomorrow / This Weekend / This Week
- Full-text search
- Instant filtering (no page reloads)
- Infinite scroll (load more button)
- Urgency badges: "Selling Fast", "Almost Full", "Last X Tickets", "Ends Today", "Just Added"
- Editorial time-of-day sections: "Early Birds", "Afternoon Plans", "After Dark"
- Smart image handling: real images when available, branded gradient placeholders (category color + icon) when not
- All data sources (Tier 1-4, progressively built over ~8 weeks; site launches with Week 1-6, Week 7-8 follows)
- GA4 analytics with tracking abstraction layer (ready for PostHog swap)
- English UI (event content displayed as-is from source, including Chinese events)

### Phase 1.5

- Google Ads integration
- Calendar export (Google Calendar / ICS)

### Phase 2

- User accounts (required for custom tabs)
- Custom tab ordering
- Personalized "For You" tab
- Map view
- Push notifications ("Events near you today")
- Horizontal card layout (Plan B) as switchable list view
- Featured/promoted event placement (commercial)
- Chinese UI translation (i18n)
- More data sources (Tier 2-3 scrapers)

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

All sources included in Phase 1, built progressively over ~8 weeks:

**Week 1-2 — API-based (live with real data) ✅ DONE:**

- Eventbrite (Destination Search API + Media API for images) — 141 events
- Visit Singapore (page scraping, embedded JSON) — 34 events (STB TIH API discontinued July 2025)
- Reddit r/singapore, r/askSingapore (JSON API search) — 19 events
- Meetup (GraphQL gql2 API, paginated) — 94 events

**Week 3-4 — High-value scrapers:**

- SISTIC
- Esplanade
- NLB / GoLibrary
- NParks
- TimeOut Singapore
- e27
- Peatix

**Week 5-6 — Neighborhood sources:**

- OnePA / Community Clubs (Clementi CC, Serangoon CC, Jurong Green CC, etc.)
- ActiveSG
- University event boards (NUS, NTU, SMU, SUTD)
- Major malls (VivoCity, Jewel Changi, ION, NEX, Jurong Point, Causeway Point)

**Week 7-8 — Difficult sources (built after initial launch):**

- Klook (headless browser)
- Straits Times / CNA roundups
- Telegram SG event channels
- Facebook public Pages (where Graph API allows)

### Deduplication

- `UNIQUE(source, source_id)` constraint prevents duplicate events per source
- Cross-source deduplication (same event on Eventbrite + SISTIC) via fuzzy matching on title + date + venue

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

**Aesthetic:** Light theme with warm orange accents, image-forward, minimal chrome.
**Inspiration sources:** Eventbrite (urgency badges), SISTIC (ranking numbers), TimeOut (editorial sections), Visit Singapore (orange accent bars), Peatix (brand color in data).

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

**Desktop (960px+):**

```
[Sticky Nav: Logo | Search]
[Hero Headline: "What's on today" + subtitle]
[Date pills: Today | Tomorrow | This Weekend | This Week]
[Category tabs: scrollable pills]
[Section: "🌅 Early Birds" — 5-column card grid]
[Section: "☀️ Afternoon Plans" — 5-column card grid]
[Section: "🌙 After Dark" — 5-column card grid]
[Load more button]
[Footer]
```

**Tablet (640-960px):** 3-column grid
**Mobile (<640px):** 2-column grid, search bar moves below hero

### 6.3 Event Card Design — Overlay Style

Each card is a fixed-height (200px) image with all information overlaid:

- **Image fills entire card** (object-fit: cover)
- **Gradient overlay** from bottom (0.88 opacity) to top (0.08 opacity) for text readability
- **Top-left:** Urgency badge (if applicable)
- **Top-right:** Price badge ($25 / Free / Sold Out)
- **Bottom overlay (14px padding):**
  - Time in orange (`#FF6B35`, Outfit 700, 11px)
  - Title (Outfit 700, 15px, max 2 lines with ellipsis)
  - Venue (11px, 60% white opacity — overlay text stays white on dark image gradient regardless of page theme)
  - Category tags (9px pills)

**No-image fallback:** Branded gradient placeholder using category color palette + large category emoji icon (40px, 20% opacity) + diagonal line pattern (3% opacity).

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

| Event               | Parameters                           |
| ------------------- | ------------------------------------ |
| `tab_click`         | category, source_page                |
| `event_card_click`  | event_id, category, position, source |
| `date_pill_click`   | date_value                           |
| `search_query`      | query, results_count                 |
| `load_more_click`   | section, offset                      |
| `ticket_link_click` | event_id, ticket_url, source         |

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
7. Klook + CNA + Telegram (post-launch)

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

## 10. Future Considerations (Not in Scope)

- SEO optimization for "things to do in Singapore today" keywords
- RSS feed of daily events
- Email newsletter (daily digest)
- Telegram bot for event notifications
- Event organizer dashboard
- Revenue sharing with ticketing platforms (affiliate links)
- API for third-party integrations (hotels, travel apps)
