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
| free events singapore | 8K | Medium | `/events/today/free` |
| singapore events this weekend | 12K | High | `/events/weekend` |
| family events singapore | 3K | Low | `/events/today/family` |
| free things to do in singapore this weekend | 6K | Medium | `/events/weekend/free` |
| workshops singapore | 2K | Low | `/events/week/workshops` |
| concerts singapore today | 1.5K | Medium | `/events/today/music` |
| singapore events tomorrow | 5K | Medium | `/events/tomorrow` |
| art exhibitions singapore | 2K | Low | `/events/today/arts` |
| food events singapore this week | 1K | Low | `/events/week/food` |
| sports events singapore | 1.5K | Low | `/events/today/sports` |
| singapore events next week | 3K | Low | `/events/next-week` |

### Long-Tail Opportunities (Low Competition)

- "what to do in singapore when it rains"
- "cheap date ideas singapore"
- "things to do in singapore at night"
- "free things to do in singapore with kids"
- Area-specific: "events near clementi", "jurong east things to do"

### Technical SEO Actions

- ✅ **SSR migration** — Homepage is now a Server Component; initial events fetched server-side, then hydrated client-side. Invisible-to-Google CSR eliminated.
- ✅ **Event Schema (JSON-LD)** — `WebsiteJsonLd` and `EventListJsonLd` components on all SSR pages; Google Rich Results eligible.
- ✅ **Dynamic sitemap** — `app/sitemap.ts` generates 46 URLs (homepage + 5 date pages + 40 date×category pages) with `changeFrequency` and `priority`.
- ✅ **robots.ts** — `app/robots.ts` allows all crawlers and points to sitemap.
- ✅ **OG / Twitter metadata** — Full `openGraph` + `twitter` metadata in `layout.tsx` with `metadataBase: new URL("https://sgtoday.sg")`.
- ✅ **next/font migration** — Fonts now loaded via `next/font/google` (zero CLS) instead of external `<link>` tag.
- ✅ **Meta title template** — Per-page `title` and `description` with month/year freshness signals.
- ✅ **Landing pages (45 SSG pages)** — Dynamic routes via `generateStaticParams()`:
  - `/events/[date]` — 5 date-only pages (today, tomorrow, weekend, week, next-week)
  - `/events/[date]/[category]` — 40 date×category combinations (5 dates × 8 categories)
  - All pre-rendered at build time with SEO metadata, JSON-LD, and sitemap entries
  - Each page has unique `<title>`, `<meta description>`, and Open Graph tags
  - Examples: `/events/weekend/free`, `/events/tomorrow/music`, `/events/next-week/workshops`
- ✅ **WhatsApp share button** — Share icon on event cards uses Web Share API with WhatsApp fallback.
- ✅ **Date accuracy: 99.3%** — Automated audit system verifies all 1,033 events against source websites. See `docs/audit/date-accuracy-report-2026-04-19.md`.
- ✅ **Recurring event system** — Workshops, tours, and performances display with correct per-day times via `event_occurrences` table. Unified text parser handles all sources.
- ✅ **Smart date filters** — "This Week" (weekdays) / "Next Week" (weekends) with date-grouped display. Weekend on Sunday only shows future events.

### Data Quality — Trust Signal & Competitive Advantage

SG Today's data accuracy is a core differentiator. Automated audits verify every event against source websites.

| Metric | Value | Details |
|--------|-------|---------|
| Verifiable accuracy | 99.3% | 1,023/1,030 events verified correct |
| Sources scraped | 14 active | SISTIC, NLB, Eventbrite, Meetup, OnePA, GBTB, NParks, VisitSG, SportHub, NatGallery, Esplanade, Sentosa, Mandai, ActiveSG |
| Recurring events | Supported | Workshops, tours, performances show correct per-day times |
| Update frequency | Every 6 hours | GitHub Actions cron + post-scrape validation |
| Test coverage | 98.2% statements | 1,370 tests across scraper, web, and supabase-client |

**Why this matters for marketing:**
- "We verify every event" is a trust signal competitors can't easily replicate
- Date accuracy prevents user frustration (showing up to wrong-date events)
- Recurring event display (per-day times) is unique — most competitors show a single date range

### SEO Content Velocity

The 45 SSG pages create a content matrix that scales automatically:

| Date | Music | Arts | Food | Sports | Family | Free | Workshops | Others |
|------|-------|------|------|--------|--------|------|-----------|--------|
| **Today** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Tomorrow** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Weekend** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **This Week** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Next Week** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

Every page has unique metadata, e.g.:
- Title: "Free Events in Singapore This Weekend"
- Description: "Discover free events happening in Singapore this weekend — outdoor festivals, museum open days, community events..."
- URL: `sgtoday.sg/events/weekend/free`

As events update daily, these pages stay fresh — a strong signal for Google.

---

## 2. Social Media Strategy

### Platform Priority

| Platform | Audience | Why | Priority |
|----------|----------|-----|----------|
| Xiaohongshu (小红书) | Chinese tourists, local Chinese, young professionals | Fastest-growing platform in SG; visual event discovery; high engagement for lifestyle content | **P1** |
| Reddit | Tech-savvy locals, expats | r/singapore is highly active; "building in public" resonates | **P1** |
| Instagram | Young locals, tourists | Visual-first; event discovery is highly visual | P2 |

### Xiaohongshu (小红书) Plan

**Account setup:**
- Register via phone number on the 小红书 app
- Web publishing: https://creator.xiaohongshu.com/publish/publish
- Profile name: SG Today 新加坡活动日历
- Bio: 新加坡活动一站式发现平台 🇸🇬 每日更新 | 免费活动 | 周末好去处 | sgtoday.sg

**Content pillars (笔记类型):**

| Pillar | Frequency | Format | Example Title |
|--------|-----------|--------|--------------|
| 🆓 免费活动攻略 | 2x/week | 图文 (6-9 images) | "新加坡本周5个免费活动！不花钱也能玩得开心 🎉" |
| 🌴 周末去哪玩 | Every Friday | 图文 carousel | "这个周末新加坡最值得去的8个活动 📅" |
| 👨‍👩‍👧 亲子活动推荐 | 1x/week | 图文 | "带娃去哪？新加坡本周亲子活动合集 👶" |
| 🎨 展览/演出种草 | 2x/week | 图文 + video | "新加坡国家美术馆新展太绝了！免费入场 🖼️" |
| 📍 隐藏好去处 | 1x/week | 图文 | "本地人才知道的新加坡小众活动 🤫" |
| 🎵 演唱会/音乐节 | As needed | 图文 | "BTS新加坡演唱会全攻略：时间+票价+交通 🎤" |

**Content schedule:**

| Day | Time (SGT) | Content |
|-----|-----------|---------|
| Monday | 12:00 PM | 本周活动预览 (This Week Preview) |
| Wednesday | 12:00 PM | 亲子/家庭活动 (Family Events) |
| Friday | 11:00 AM | 周末活动攻略 (Weekend Guide) — **best performing slot** |
| Saturday | 10:00 AM | 免费活动合集 (Free Events Roundup) |
| Sunday | 6:00 PM | 下周值得期待 (Next Week Preview) |

**Post format best practices:**
- **Cover image:** Bright, clean, with Chinese text overlay. Use Canva templates.
  - Size: 1080×1440px (3:4 ratio, best for 小红书 feed)
  - Include event photo + title text + emoji
  - Avoid pure text covers — low CTR
- **Body text:** 300-800 Chinese characters. Structure:
  - Hook line (emoji + question or exclamation)
  - Event details: 📍地点 | 🕐时间 | 💰费用 | 🔗链接
  - Personal tip or recommendation
  - CTA: "收藏这篇笔记，周末就靠它了！"
- **Images:** 6-9 per post. Mix event photos + infographics + screenshots from sgtoday.sg
- **Tags:** 15-20 tags per post (小红书 allows up to 20)

**Tag strategy (标签):**

| Category | Tags |
|----------|------|
| Core | #新加坡 #新加坡生活 #新加坡旅游 #新加坡攻略 #SGToday |
| Events | #新加坡活动 #新加坡周末 #新加坡展览 #新加坡演唱会 |
| Free | #免费活动 #新加坡免费 #薅羊毛新加坡 #省钱攻略 |
| Family | #新加坡亲子 #新加坡遛娃 #亲子活动 #新加坡带娃 |
| Lifestyle | #周末去哪玩 #新加坡探店 #新加坡打卡 #小众景点 |
| Seasonal | #新加坡周末好去处 #今天做什么 #下雨天去哪 |

**Growth tactics:**
- **SEO within 小红书:** Use high-search keywords in title (first 20 chars are critical for search ranking)
- **Engagement bait:** Ask questions in the post — "你最想去哪个？评论区告诉我！"
- **Cross-platform:** Add sgtoday.sg watermark on images; mention "更多活动在 sgtoday.sg"
- **KOC collaborations:** Partner with 1K-10K followers accounts (SGD 50-300/post) for authentic reviews
  - Target: SG lifestyle bloggers, expat mom accounts, student accounts
  - Format: they attend a free event → post about it → tag @SGToday
- **Comment engagement:** Reply to every comment within 2 hours (algorithm boost)
- **Collection boards (收藏夹):** Create themed boards: "免费活动", "亲子好去处", "展览推荐"

**Metrics to track:**
- Impressions per post (目标: >1K average)
- Engagement rate (目标: >5% — 小红书 average is 3-8%)
- Profile visits from posts
- Website clicks from bio link
- Followers growth rate (目标: +200/month first 3 months)

**Publishing workflow:**
1. Monday AM: batch-create 5 posts for the week using sgtoday.sg event data
2. Use Canva to design cover images (keep templates consistent)
3. Schedule via 小红书 creator center web (draft → review → publish)
4. URL: https://creator.xiaohongshu.com/publish/publish
5. After publishing: share to WeChat moments for initial engagement boost

### Reddit Plan

- **Launch post:** "Show r/singapore" — "I built a site that aggregates all Singapore events from 14 sources into one page"
  - Include screenshot of the homepage
  - Mention the tech stack briefly (Next.js, Supabase, TypeScript)
  - Highlight: "We verify every event date — 99.1% accuracy"
  - Ask for feedback: "What sources are we missing? See wrong info? Flag it with one tap"
- **Ongoing engagement:**
  - Monitor r/singapore for "things to do", "what to do this weekend", "events" posts
  - Reply with genuine, specific suggestions + link to relevant sgtoday.sg page
  - Never hard-sell; provide value first, link naturally
  - Post monthly "Free Events This Month" roundup as a text post (not link post)
- **Subreddits to engage:** r/singapore, r/singaporefi (free events), r/SGExams (student events), r/askSingapore

### Instagram Plan

- **Account:** @sgtoday.sg
- **Pillars:** "Today's Pick" stories, "Free This Weekend" reels, "This Week in SG" carousels, "Hidden Gem" posts
- **Hashtags:** #SGToday #SingaporeEvents #ThingsToDoSG #SGWeekend #SGFree
- **UGC:** encourage #SGToday tagging, repost user content
- **Cross-post:** Repurpose 小红书 content for Instagram (translate to English, adjust format to 1080×1080 or 9:16 reels)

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
- Collection points: website banner, mobile scroll trigger, footer, social media bio links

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

| Platform | Commission | Avg. Ticket | Est. Revenue per 100 clicks |
|----------|-----------|-------------|---------------------------|
| Eventbrite | 5-10% | SGD 30-80 | SGD 15-80 |
| Klook | up to 5% | SGD 20-60 | SGD 10-30 |
| SISTIC | TBD (apply) | SGD 30-150 | SGD 15-75 |
| Trip.com | 3-5% | SGD 40-100 | SGD 12-50 |

- **Implementation:** Tag `ticket_url` and `source_url` with affiliate tracking params in the scraper pipeline before Supabase upsert
- **Tracking:** Use UTM parameters per source to measure conversion by event type
- **Priority:** Start with Eventbrite (easiest signup), then Klook (tourist events)

---

## 7. Priority Roadmap

| Priority | Action | Type | Status | Expected Impact |
|----------|--------|------|--------|----------------|
| **P0** | Homepage SSR + SEO foundation | Technical | ✅ Done | Unlocks all organic search traffic |
| **P0** | 45 SSG landing pages (date × category) | Technical | ✅ Done | Low-competition search keywords |
| **P0** | Event schema JSON-LD + sitemap | Technical | ✅ Done | Rich results in Google |
| **P0** | Recurring events + date accuracy | Technical | ✅ Done (99.3%) | Trust signal, correct display |
| **P1** | Open Graph + WhatsApp share | Technical | ✅ Done | 3-5x share conversion |
| **P1** | Xiaohongshu (小红书) account launch | Marketing | 🔲 Next | Chinese tourist/local segment, high engagement |
| **P1** | Reddit "Show r/singapore" post | Marketing | 🔲 Next | One-time burst + ongoing engagement |
| **P1** | Google Search Console setup + monitoring | Technical | 🔲 Next | Track indexing + rankings |
| **P2** | Instagram account + content rhythm | Marketing | 🔲 Planned | Brand building |
| **P2** | Newsletter setup (Buttondown) | Marketing | 🔲 Planned | User retention channel |
| **P2** | Affiliate link integration (Eventbrite) | Technical | 🔲 Planned | Early revenue |
| **P2** | Cloudflare analytics / GA4 setup | Technical | 🔲 Planned | Track traffic + conversions |
| **P3** | Xiaohongshu content | Marketing | 🔲 Future | Chinese tourist/local segment |
| **P3** | Hotel QR code partnerships | Marketing | 🔲 Future | Tourist acquisition |
| **P4** | STB partnership application | Marketing | 🔲 Future | High uncertainty, high upside |
| **P4** | Calendar export (Google/ICS) | Technical | 🔲 Future | Viral loop via shared calendars |

---

## 8. Analytics & KPIs

### Key Metrics to Track

| Metric | Target (3 months) | Target (6 months) | Tool |
|--------|-------------------|-------------------|------|
| Monthly active users | 5K | 20K | GA4 |
| Organic search traffic | 2K/month | 10K/month | Google Search Console |
| Event page views | 50K/month | 200K/month | GA4 |
| Avg. session duration | > 2 min | > 3 min | GA4 |
| Bounce rate | < 50% | < 40% | GA4 |
| Xiaohongshu followers | 500 | 2K | 小红书 creator analytics |
| Newsletter subscribers | 200 | 1K | Buttondown |
| Core Web Vitals | All green | All green | PageSpeed Insights |

### Search Console KPIs

| Metric | Current | Target |
|--------|---------|--------|
| Indexed pages | ~46 (SSG) | 46+ (all indexed) |
| Avg. position for "events singapore" | Not ranking | Top 20 |
| Avg. position for "free events singapore" | Not ranking | Top 10 |
| Click-through rate | — | > 3% |
| Impressions/week | — | > 5K |

### Data Quality KPIs (automated audit)

| Metric | Current | Target |
|--------|---------|--------|
| Date/time accuracy | 99.3% | > 99.5% |
| Sources with 100% accuracy | 6/10 | 8/10 |
| Unverifiable events | 3 | < 5 |
| Scraper uptime | — | > 99% |

### Reporting Cadence

- **Weekly:** GA4 traffic dashboard, Search Console performance
- **Monthly:** Full audit report, content performance review, social media metrics
- **Quarterly:** Strategy review, keyword ranking changes, competitive analysis

---

## Sources

- STB Joint Promotion: https://www.stb.gov.sg/partnerships/joint-promotion
- SECB Event Services: https://www.visitsingapore.com/mice/en/why-singapore/about-secb/
- Fever Business Model: https://canvasbusinessmodel.com/blogs/how-it-works/fever-how-it-works
- Xiaohongshu Creator Center: https://creator.xiaohongshu.com/
- Xiaohongshu KOL Marketing: https://hashmeta.com/xiaohongshu-marketing/
- SG Influencer Stats: https://www.goviralglobal.com/post/singapore-influencer-marketing-kol-statistics-2025
- Event SEO Guide: https://www.eventcube.io/blog/simple-seo-guide-for-effective-event-marketing
