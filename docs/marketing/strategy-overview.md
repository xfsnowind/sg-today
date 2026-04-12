# SG Today — Marketing & Growth Strategy

**Date:** 2026-04-04
**Product:** SG Today — "What's happening in Singapore today"
**Core Message:** All Singapore events, one place.

---

## Competitive Landscape

| Competitor | Strength | Gap SG Today Fills |
|-----------|----------|-------------------|
| Fever | 200M monthly users, self-produced events (Candlelight) | No community/grassroots events coverage |
| Eventbrite | Strong ticketing ecosystem | Only paid-to-list events; misses free/community activities |
| TimeOut SG | Editorial brand authority | ~5 events/day editorial output; can't cover hundreds |
| Visit Singapore | Official government backing | Tourist-focused only, not local/expat-friendly |
| TripAdvisor/Viator | High domain authority for "things to do" | Static attraction lists, not real-time events |

**SG Today's moat:** The only platform aggregating Eventbrite + OnePA community centres + NParks + university events + Reddit + Meetup + Gardens by the Bay + National Gallery simultaneously.

---

## 1. SEO Strategy

### Target Keywords

| Keyword | Est. Monthly Search | Competition | Approach |
|---------|-------------------|-------------|----------|
| things to do in singapore today | 40K+ | Very High | Homepage SSR + schema markup |
| free events singapore | 8K | Medium | Dedicated landing page |
| singapore events this weekend | 12K | High | /events/weekend SSR page |
| family events singapore | 3K | Low | /events/today/family |
| free things to do in singapore this weekend | 6K | Medium | /events/weekend/free |
| workshops singapore | 2K | Low | /events/week/workshops |
| concerts singapore today | 1.5K | Medium | /events/today/music |

### Long-Tail Opportunities (Low Competition)

- "what to do in singapore when it rains"
- "cheap date ideas singapore"
- "things to do in singapore at night"
- "free things to do in singapore with kids"
- Area-specific: "events near clementi", "jurong east things to do"

### Technical SEO Actions

- ✅ **SSR migration** — Homepage is now a Server Component; initial events fetched server-side, then hydrated client-side. Invisible-to-Google CSR eliminated.
- ✅ **Event Schema (JSON-LD)** — `WebsiteJsonLd` and `EventListJsonLd` components on all SSR pages; Google Rich Results eligible.
- ✅ **Dynamic sitemap** — `app/sitemap.ts` generates 7 URLs (homepage + 6 landing pages) with `changeFrequency` and `priority`.
- ✅ **robots.ts** — `app/robots.ts` allows all crawlers and points to sitemap.
- ✅ **OG / Twitter metadata** — Full `openGraph` + `twitter` metadata in `layout.tsx` with `metadataBase: new URL("https://sgtoday.sg")`.
- ✅ **next/font migration** — Fonts now loaded via `next/font/google` (zero CLS) instead of external `<link>` tag.
- ✅ **Meta title template** — Per-page `title` and `description` with month/year freshness signals.
- ✅ **Landing pages (6 live)** — SSR pages targeting priority keywords:
  - `/events/weekend` — "singapore events this weekend"
  - `/events/weekend/free` — "free things to do in singapore this weekend"
  - `/events/free` — "free events singapore"
  - `/events/today/family` — "family events singapore"
  - `/events/today/music` — "concerts singapore today"
  - `/events/week/workshops` — "workshops singapore"
- ✅ **WhatsApp share button** — Share icon on event cards uses Web Share API with WhatsApp fallback.

---

## 2. Social Media Strategy

### Platform Priority

| Platform | Audience | Why | Priority |
|----------|----------|-----|----------|
| Telegram | Locals, expats | SG's most active channel ecosystem; deals/events channels have 10K-100K subs | P1 |
| Reddit | Tech-savvy locals, expats | r/singapore is highly active; "building in public" resonates | P1 |
| Instagram | Young locals, tourists | Visual-first; event discovery is highly visual | P2 |
| Xiaohongshu | Chinese tourists, local Chinese | Fastest-growing platform in SG for travel content | P3 |

### Telegram Plan

- Channel: @SGTodayEvents
- Daily 8AM "Today's Top 5" curated picks
- Friday "Weekend Preview" (10 events)
- Saturday "Free This Weekend"
- Phase 2: Bot with `/today` and `/free` commands
- Growth via cross-posting to @sgWhereTo, SG Weekend Plans groups

### Reddit Plan

- Launch "Show r/singapore" post — "I built a site that aggregates all events from 20+ sources"
- Ongoing: answer "things to do" questions with genuine, specific suggestions
- Never hard-sell; provide value first, link naturally

### Instagram Plan

- Account: @sgtoday.sg
- Pillars: "Today's Pick" stories, "Free This Weekend" reels, "This Week in SG" carousels, "Hidden Gem" posts
- Hashtags: #SGToday #SingaporeEvents #ThingsToDoSG #SGWeekend #SGFree
- UGC: encourage #SGToday tagging, repost user content

### Xiaohongshu Plan

- Chinese-language content targeting tourist + local Chinese segments
- High-performing content types: free activities, family events, weekend guides
- KOC collaborations (1K-10K followers, SGD 50-300/post) for authentic promotion
- Keywords: 新加坡周末, 新加坡亲子活动, 新加坡免费景点

---

## 3. Partnership Strategy

### Singapore Tourism Board (STB)

- STB has a Joint Promotion program (https://www.stb.gov.sg/partnerships/joint-promotion)
- SECB offers event listing on Visit Singapore calendar and street banner advertising
- STB recently signed 7 MoUs for tourism partnerships
- **Pitch:** SG Today helps STB achieve "one-stop event discovery" for tourists — mutual benefit

### Hotels & Hostels

- QR code stands at front desks (Chinatown, Little India, Bugis hostels)
- Cost: ~$40 for 20 printed A5 stands
- Value prop: reduces "what should I do today?" questions from guests

### Community Centres (OnePA)

- We already scrape their events — leverage this as proof of value
- Offer QR code posters for CC notice boards in exchange for promotion
- Ask about unlisted events/classes

---

## 4. Content Marketing

### Weekly Newsletter — "SG This Week"

- Platform: Buttondown (free tier to start)
- Every Monday 8AM SGT
- Format: 1 highlight + free events + category sections + CTA to website
- Collection points: website banner, mobile scroll trigger, footer, Telegram pinned message

### Content Series

| Series | Target Audience | Frequency |
|--------|----------------|-----------|
| "Free This Weekend" | Students, budget-conscious | Weekly (Friday) |
| "Family Fun Guide" | Parents | Weekly (Wednesday) |
| "Tourist Quick Guide" | Visitors | Daily |
| "Date Night Picks" | Couples | Weekly (Thursday) |

---

## 5. Growth Hacking

### Calendar Export (Viral Loop)

- Google Calendar / ICS export per event
- When users add events to shared calendars, friends/family see them → free distribution

### "Share Plan" Feature (Future)

- User selects multiple events → generates shareable "weekend plan" link
- Friends open link → see curated plan → convert to new users
- Pinterest-style growth flywheel

### Embeddable Widget (Future)

- Venues/bloggers embed `<sg-today venue="esplanade" />` on their sites
- Every embed = free traffic back to SG Today

### WhatsApp Share Optimization

- Ensure Open Graph tags are perfect (image + title + time in preview)
- Add share button to every event card using Web Share API
- Critical for Singapore — WhatsApp is the dominant messaging app

---

## 6. Monetization Path

| Model | Description | When |
|-------|-------------|------|
| Affiliate links | Append tracking tags to Eventbrite/Klook ticket URLs | Now (apply immediately) |
| Google Ads | Display ads on event pages | After stable traffic |
| Featured placement | Event organizers pay for promoted card position | Monthly active users > 10K |
| B2B API | Hotels/travel apps consume SG Today event data | Phase 3 |

### Affiliate Details

- **Eventbrite:** https://www.eventbrite.com/platform/affiliate — 5-10% commission
- **Klook:** https://affiliate.klook.com — up to 5% per booking
- Implementation: tag URLs in scraper pipeline before Supabase upsert

---

## 7. Priority Roadmap

| Priority | Action | Type | Expected Impact |
|----------|--------|------|----------------|
| **P0** | Homepage SSR + SEO foundation (schema, sitemap, robots.txt) | Technical | Unlocks all organic search traffic |
| **P0** | Long-tail SEO landing pages (/events/weekend/free etc.) | Technical | Low-competition search keywords |
| **P1** | Open Graph tags + WhatsApp share optimization | Technical | 3-5x share conversion improvement |
| **P1** | Telegram channel launch | Marketing | Fastest path to initial audience |
| **P1** | Reddit "Show r/singapore" launch post | Marketing | One-time burst + ongoing engagement |
| **P2** | Instagram account + content rhythm | Marketing | Brand building |
| **P2** | Newsletter setup | Marketing | User retention channel |
| **P2** | Affiliate link integration | Technical | Early revenue |
| **P3** | Xiaohongshu content | Marketing | Chinese tourist/local segment |
| **P3** | Hotel QR code partnerships | Marketing | Tourist acquisition |
| **P4** | STB partnership application | Marketing | High uncertainty, high upside |

---

## Sources

- STB Joint Promotion: https://www.stb.gov.sg/partnerships/joint-promotion
- SECB Event Services: https://www.visitsingapore.com/mice/en/why-singapore/about-secb/
- Fever Business Model: https://canvasbusinessmodel.com/blogs/how-it-works/fever-how-it-works
- SG Telegram Channels: https://thesmartlocal.com/read/telegram-channels-bots/
- Xiaohongshu KOL Marketing: https://hashmeta.com/xiaohongshu-marketing/
- SG Influencer Stats: https://www.goviralglobal.com/post/singapore-influencer-marketing-kol-statistics-2025
- Event SEO Guide: https://www.eventcube.io/blog/simple-seo-guide-for-effective-event-marketing
