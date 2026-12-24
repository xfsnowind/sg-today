# SG Today — Marketing & Growth Strategy

**Date:** 2026-04-04
**Product:** SG Today — "What's happening in Singapore today"
**Core Message:** All Singapore events, one place.

---

## Positioning

**For Singapore residents and visitors, SG Today is the event discovery platform that aggregates 14+ verified sources into one page — no event left behind.**

- **Category:** Event aggregation & discovery
- **Differentiator:** Comprehensive coverage (14 sources), dates checked against the source pages (94.6% right in the June 2026 audit), real-time updates (every 6 hours)
- **Proof:** Only platform combining Eventbrite + OnePA + NParks + GBTB + NLB + Meetup + SISTIC + university events simultaneously

---

## Competitive Landscape

| Competitor | Strength | Gap SG Today Fills |
|-----------|----------|-------------------|
| Fever | 200M monthly users, self-produced events (Candlelight) | No community/grassroots events coverage |
| Eventbrite | Strong ticketing ecosystem | Only paid-to-list events; misses free/community activities |
| TimeOut SG | Editorial brand authority | ~5 events/day editorial output; can't cover hundreds |
| Visit Singapore | Official government backing | Tourist-focused only, not local/expat-friendly |
| TripAdvisor/Viator | High domain authority for "things to do" | Static attraction lists, not real-time events |
| Telegram Channels (SG Free Events, SG Kiasu Deals) | Real-time notifications, active SG community | Text-only, no filtering, no event verification, chronological feed (hard to browse by date/category) |

**SG Today's moat:** The only platform aggregating Eventbrite + OnePA community centres + NParks + university events + Reddit + Meetup + Gardens by the Bay + National Gallery simultaneously.

---

## 1. SEO Strategy

### Target Keywords

| Keyword | Est. Monthly Search | Competition | Approach |
|---------|-------------------|-------------|----------|
| things to do in singapore today | 40K+ | Very High | Homepage SSR + schema markup |
| free events singapore | 8K | Medium | Homepage with free events visible |
| singapore events this weekend | 12K | High | `/events/weekend` |
| family events singapore | 3K | Low | `/events/today/family` |
| free things to do in singapore this weekend | 6K | Medium | `/events/weekend` |
| workshops singapore | 2K | Low | `/events/week/workshops` |
| concerts singapore today | 1.5K | Medium | `/events/today/music` |
| singapore events tomorrow | 5K | Medium | `/events/tomorrow` |
| art exhibitions singapore | 2K | Low | `/exhibitions` |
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
- ✅ **Dynamic sitemap** — `app/sitemap.ts` generates 41 URLs (homepage + 5 date pages + 35 date×category pages) with `changeFrequency` and `priority`.
- ✅ **robots.ts** — `app/robots.ts` allows all crawlers and points to sitemap.
- ✅ **OG / Twitter metadata** — Full `openGraph` + `twitter` metadata in `layout.tsx` with `metadataBase: new URL("https://sgtoday.sg")`.
- ✅ **next/font migration** — Fonts now loaded via `next/font/google` (zero CLS) instead of external `<link>` tag.
- ✅ **Meta title template** — Per-page `title` and `description` with month/year freshness signals.
- ✅ **Landing pages (35 SSG pages)** — Dynamic routes via `generateStaticParams()`:
  - `/events/[date]` — 5 date-only pages (today, tomorrow, weekend, week, next-week)
  - `/events/[date]/[category]` — 35 date×category combinations (5 dates × 7 categories)
  - All pre-rendered at build time with SEO metadata, JSON-LD, and sitemap entries
  - Each page has unique `<title>`, `<meta description>`, and Open Graph tags
  - Examples: `/events/tomorrow/music`, `/events/next-week/workshops`, `/events/weekend/family`
- ✅ **WhatsApp share button** — Share icon on event cards uses Web Share API with WhatsApp fallback.
- ✅ **Date accuracy: 99.3%** — Automated audit system verifies all 1,033 events against source websites. See `docs/audits/date-time/2026-04-19.md`.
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

The 35 SSG pages create a content matrix that scales automatically:

| Date | Music | Arts | Food | Sports | Family | Workshops | Others |
|------|-------|------|------|--------|--------|-----------|--------|
| **Today** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Tomorrow** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Weekend** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **This Week** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Next Week** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

Every page has unique metadata, e.g.:
- Title: "Family Events in Singapore This Weekend"
- Description: "Discover family events happening in Singapore this weekend — outdoor festivals, museum activities, kids workshops..."
- URL: `sgtoday.sg/events/weekend/family`

As events update daily, these pages stay fresh — a strong signal for Google.

---

## 2. Social Media Strategy

### Platform Priority

| Platform | Audience | Why | Priority |
|----------|----------|-----|----------|
| Xiaohongshu (小红书) | Chinese tourists, local Chinese, young professionals | Fastest-growing platform in SG; visual event discovery; high engagement for lifestyle content | **P1** |
| Reddit | Tech-savvy locals, expats | r/singapore is highly active; "building in public" resonates | **P1** |
| Instagram | Young locals, tourists | Visual-first; event discovery is highly visual | P2 |
| Facebook | 30-55yo locals, parent groups, expat community groups | Strongest channel for parent-targeted family events; Singapore Facebook groups (e.g. "Singapore Mums", "Expats in Singapore") still drive measurable referral traffic; share previews work well off the existing Open Graph stack | P2 |
| ~~Threads~~ | — | **Dropped 2026-10-01** — no longer generated or posted | — |

### Event selection — shared scoring rules across platforms

These rules apply to **every** carousel theme on rednote and Instagram. Source of truth: `apps/scraper/src/social/types.ts` (`THEMES`) + `score.ts` (`scoreEvent`) and `select.ts` (`selectEvents`) beside it.

**Free is a soft signal, never a hard filter.** Across all themes (including `weekend-essentials`), free events are scored upward via `valueBias`, but a strong paid pick — marquee concert, signature-venue exhibition, photogenic festival — can still earn a slot if its photo + venue + audience-bonus stack outscores. The free-only "hard SQL filter" path (`categoryFilter="free"` excluding paid events at query time) is **deprecated for theme defaults** — kept in the code only as an optional override for future CLI flags.

This avoids two failure modes:

- **Free-only ghetto.** A "weekend free" guide that excludes every paid event ends up with 8 NLB workshops + library storytimes, all visually similar, and misses the one local-band gig or pop-up market that would have been the carousel's anchor.
- **Hard-filter brittleness.** When the only available free events all cluster into one topic (e.g. 5 of 8 are reading-circles under a campaign-style event), the cluster cap (`≤ 2 / topic`) has nothing else to fall back on. Softening free to a small `+1` score boost lets the cluster cap reach into paid events to fill the gap.

Per-theme bias weights (in `score.ts`):

| `valueBias` | Free event score | Paid event score | Used by themes |
|---|---|---|---|
| `free` | `+1` | base (no penalty) | `weekend-essentials` |
| `balanced` | `+1` (tie-breaker) | base | `week-preview`, `family`, `next-week` |
| `value` | `+0` | `+1` / `+2` / `+3` by price tier (≥$30 / ≥$80) | `weekend-guide` |

**Universal floors that override the bias.** Regardless of bias, every selected event must pass:

- Hi-res `image_url` available (no `null`, no placeholder).
- `is_sold_out=false` AND `status='active'`.
- Future-events-only + lead-time buffer (release datetime + 12h). See `legacy/_shared/social-post-self-audit.md` Pre-flight #4.
- Topic-cluster cap: no single primary-activity cluster (reading / language-learning / temple / craft / food-market / tour / concert) may take more than 2 of 8 slots.

The bias decides *how* to rank within those floors; the floors decide *who* is eligible.

**Free is a nice-to-have, never a target count.** `valueBias=free` (used by `weekend-essentials`) is a soft `+1` score boost — intentionally small. The carousel may still lean budget-friendly because free events get the nudge, but the output mix is whatever the score ranking produces. There is no requirement to hit a specific free/paid ratio, no requirement to include any paid event, and no requirement to include any free event. If the ranked top N for the date window happens to be all free, ship all free. If a signature-venue paid show outscores three of the free picks, ship the paid show in their place. The selector does not police the mix; the caption reflects whatever lands.

**Free is a medium-level signal — never hero copy.** Even when 9/12 or 9/9 of a carousel happens to be free, "free / 免费 / 0 元 / $0" must NOT occupy any of these hero positions:

- Cover slide title (`cover.png` title L1+L2 — e.g. ❌ `周末免费玩 / 12 件 0 元`, ❌ `Free This / Weekend SG`)
- Caption title (`## 标题` line in rednote, the hook in IG `## Caption` first line — e.g. ❌ `周末 12 件免费玩｜0 元也好玩`, ❌ `9 free things to do — every single one $0`)
- Caption opening hook (first non-heading paragraph of the body — e.g. ❌ `12 件活动，11 件免费 👇`)
- Closing CTA (e.g. ❌ `📌 0 元党看过来！`)
- Hashtag-cluster dominance (more than ~2 free-related tags out of 7-10 — ❌ `#SGFree #FreeInSG #SaveMoneyInSG` as a cluster)

Free IS appropriate in these medium-level positions (keep these):

- Per-event price line on each slide (e.g. ✅ `💰 免费` row at 36-40px, next to time/venue)
- Per-event price marker in the caption listing (e.g. ✅ `4️⃣ 青年书缘《第七天》... 💰 免费 · 17–25 岁`)
- 1-2 free-related hashtags in the wider discovery tag block (✅ `#新加坡免费` once, alongside `#新加坡周末` `#新加坡亲子` etc.)

The hero copy MUST reflect what the carousel *discovers* — multi-angle variety, marquee venues, cluster diversity ("演唱会 + 华文 + 自然 + 社区"), not a price-point claim. This protects against two failure modes: (a) price-claim hero copy reads as a budget-list and undersells the marquee pick (e.g. a "0 元周末" caption with G.E.M. at $168-$358 in slot 1 reads contradictory); (b) when next week's mix shifts to 50/50 paid/free, the price-claim template breaks and the post looks off-brand.

Failure mode this rule prevents (real incident, 2026-05-23 post): cover title `周末免费玩 / 12 件 0 元` + caption hook `12 件活动，11 件免费 👇 省钱又出片` was shipped despite slot 1 being a $168-$358 G.E.M. concert. The hero framing fought the actual content. Discovery framing (`本周末新加坡 12 件好玩` / `9 ways to spend your weekend`) handles any mix without breaking.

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
| Tuesday | 12:00 PM | 科技活动 (Tech) |
| Wednesday | 12:00 PM | 亲子/家庭活动 (Family Events) |
| Thursday | 12:00 PM | 演出现场 (Live Music — concerts / parties / festivals) |
| Friday | 8:00 AM | 周五晚去哪 (Friday Night — what's on tonight, from 17:00) |
| Friday | 11:00 AM | 周末活动攻略 (Weekend Guide) — **best performing slot** |
| Saturday | 9:00 AM | 周末必看 (Weekend Essentials) — RedNote only, since 2026-10-18 (was Fri 17:30) |
| Sunday | 6:00 PM | 下周值得期待 (Next Week Preview) |

> Saturday 09:00 is RedNote's weekend-essentials slot since 2026-10-18 (owner's call,
> after Xiaohongshu's permanent account warning named the Saturday repeat of the Friday
> post). It is the theme's only RedNote post; Instagram keeps Fri 17:30 + a Sat repeat.

> **`tech` ships shorter than the other themes on purpose.** It is the only theme
> filtered to a single narrow category, and the measured pool runs ~5–14 usable
> events per week against 12 for the "all"-category themes. Its slide floor is 6
> (`eventFloor` in `apps/scraper/src/social/types.ts`); padding it out with generic
> digital-skills workshops would cost more than the shorter post does.

> **`friday-night` sells one evening, so it ships shorter too** (added 2026-10-09).
> The `weekend` window starts on Saturday for a Friday release, so before it no
> post covered Friday night — the after-work slot. Its window is the publish day
> 17:00 to midnight across every category; target 12 RN / 10 IG, floor 8 / 6
> (`eventTarget` / `eventFloor`). A +2 night-out title bonus (party / live / gig /
> concert / comedy / drinks / bar / jazz / dj / night …, whole words only) lifts the
> actual nights out above evening library talks. It goes out at 08:00 so readers
> can plan the evening; weekend-essentials follows at 17:30.

> **`live-music` has no category of its own.** It filters on `music` and leans on a
> +2 keyword bonus (festival / concert / party / live / gig / tour / night) in
> `scoreEvent` to lift real gigs above community-band listings, with
> `valueBias: "value"` so ticketed marquee shows outrank generic free ones.
> Because the `music` category deliberately covers shows generally, the theme
> additionally drops SISTIC events whose detail-API `primary_genre` is in
> `NON_MUSIC_SISTIC_GENRES` (`apps/scraper/src/social/live-music.ts`, applied by
> `liveMusicPool` in `social:select` / `social:phase-a`) — e.g. a dinosaur show
> filed as "Family Entertainment".

> **The table above is Xiaohongshu's.** Instagram publishes on the same days at
> **different times** — Mon 08:00, Tue 08:00, Wed 08:00, Thu 08:00, Fri 08:00
> (friday-night), Fri 17:30 (weekend-essentials), Sun 17:30 SGT. Two sets on purpose: the audiences differ, and Friday 11:00 AM is
> RedNote's measured best-performing slot, so it is not something to overwrite for
> consistency's sake. The Instagram times are the source of truth in
> `workers/ig-publisher/src/slots.ts`, which the auto-publisher reads directly —
> keep them in sync there, not here.

**Post format best practices:**
- **Cover image:** Bright, clean, with Chinese text overlay. Designed by the model as HTML in `/sg-today-rednote` (no Canva).
  - Size: 1080×1440px (3:4 ratio, best for 小红书 feed)
  - Include event photo + title text + emoji
  - Avoid pure text covers — low CTR
- **Body text:** up to 1000 Chinese characters (the actual rednote platform limit; aim for 400-800 for readability — never exceed 1000 or the platform truncates). Structure:
  - Hook line (emoji + question or exclamation)
  - Event details: 📍地点 | 🕐时间 | 💰费用 | 🔗链接
  - Personal tip or recommendation
  - CTA: "收藏这篇笔记，周末就靠它了！"
- **Images:** 6-9 per post. Mix event photos + infographics + screenshots from sgtoday.sg
- **Tags:** up to 10 tags per post. Never use `#SGToday` — Chinese-language tag, 0 search volume in 小红书's index; spend the slot on a `#新加坡{vertical}` tag instead. Brand presence comes from the watermark on images + bio link, not tags.

**Tag strategy (标签):**

| Category | Tags |
|----------|------|
| Core | #新加坡 #新加坡生活 #新加坡旅游 #新加坡攻略 |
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
1. Fri evening–Sun: `/sg-today-weekly-batch` generates the coming week's 7 themes (RN carousel + IG reel + FB captions), each in its own publish-date directory
2. Human review of every slide, reel and caption
3. `/sg-today-social-publish` arms each RedNote post with XHS's own 定时发布 at its slot (creator center: https://creator.xiaohongshu.com/publish/publish); `/sg-today-ig-schedule` queues the IG reels for auto-posting; FB is posted by hand
4. After publishing: share to WeChat moments for initial engagement boost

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
- **Cross-post:** Same themes as 小红书, in English — reel-first (1080×1920 `reel/` frames + `reel-{date}.mp4`); no 1080×1080 carousel

### Facebook Plan

**Since 2026-10-17 Facebook means group posts, not the Page.** Organic Page reach was nil; a useful weekend list inside the right group is read as help. Meta closed group posting to apps, so since 2026-11-03 (owner's call) each post goes up through the owner's logged-in Chrome on our own schedule: `/sg-today-fb-groups` writes it (text + list card + up to 3 event photos), `social:fb-publish -- --arm` arms the reviewed week, and a launchd job posts one due post per 10-minute run as the Sgtoday Page. The group registry and its rules are `apps/scraper/src/social/fb-groups.ts`.

- **Groups (joined 2026-10-17 as the Page "Sgtoday", chosen from 240 searched / 28 inspected):** All About Singapore - Events (expats, hand-reviewed, 10-day repost gap), Singapore children's activities (parents; no links, no hashtags, English only), Sengkang & Punggol Neighbours, Group Punggol Sengkang Hougang Kovan (bilingual until 2026-10-30), Great Activities For Kids in Singapore. Large expat groups (Expats In Singapore, Singapore Expats Group, Indians In Singapore) and Mummies in Sengkang/Hougang/Punggol ban promotion — do not post there.
- **Groups joined 2026-11-02 (all public, rules read that day):** Fun for kids in Singapore - by Kidlander.com (dropped 2026-12-01), Kids & Family Events in SG, Singapore Kid's Activities (dropped 2026-12-01), Weekend Activities for Kids Singapore (held as pending until 2026-12-01, when the Page showed Joined with no questions left), SG Parents (With Primary School Children), Our Tampines Hub SG (east area), Punggol Coast Neighborhood (voted no commercial posts, so no link), Singapore Events (event posts only, one per 24h). Private groups are not joined (owner, 2026-11-02). Woodlands Residents / I ❤ Woodlands was a candidate, but the Page's Join click did not register on 2026-11-03, so it is out (owner rule, 2026-12-01). New groups are found and registered with `/sg-today-fb-group-scout`.
- **Theme groups joined 2026-11-30 (all public, rules read that day, groups 14–17):** until then every group was expats, kids or one estate; these carry the weekly themes. From the All About Singapore network (the admins of #1): Arts & Culture, Fitness Sports & Recreation, Eat & Drink. Every post there waits in a hand-review queue with no fixed time, a repost needs 10+ days and a rewrite (an event about once a month), and an ignored warning bans the profile from every network group, #1 included, so each post fits the group's name. Outside it: Singapore Party & Nightlife Guide (admin approval). Each theme post links to its category's weekend page (`/events/weekend/arts|sports|food|music`), and a theme group with fewer than 4 real picks skips the week.
- **Dropped 2026-12-01 (owner):** a group the Page cannot post in yet is dropped, not waited on, and never proposed again — `DROPPED_FB_GROUPS` in `fb-groups.ts`. Singapore Kid's Activities (#8: the participant review never cleared; none of its posts since 6 Nov was published), All About Singapore - Nightlife, Live Music Singapore and Support Singapore Music! (the Join click did not register), and Arts SG (a participant question, and rules that ration posts per event). Also dropped that day because the post cannot bring anyone to the site: Singapore children's activities (#2: rules ban links; the Page had no composer there) and Punggol Coast (#12: voted no commercial posts), plus Group Punggol Sengkang Hougang Kovan (#4: its About page now reads "Buy and sell"), and Kidlander (#6: its admins published 1 of the Page's last ~4 posts and left the rest pending past their weekend). Weekend Activities for Kids Singapore (#9) was dropped the same day as pending, then found Joined with no questions left, and restored. **The posts exist to bring readers to sgtoday.sg, not to promote events** (owner, 2026-12-01).
- **Dropped 2026-12-10 (owner):** Singapore Party & Nightlife Guide (#17). Its admins declined both posts the Page made (3 and 10 Dec), with no feedback. The publisher recorded both as "pending approval"; only the group's Your content → Declined tab showed the decline. The same check found All About Fitness (#15) and Eat & Drink (#16) still holding their 3–4 Dec posts as pending a week later, while #1, #13 and #14 approved theirs.
- **Frequency check, 2026-12-01 (rules of all groups re-read):** only #13 (one post per 24h), #9 (48h approval) and the All About network (10-day gap) state a frequency, and a weekly post meets them. What the rules do not show: Kidlander (#6) published 1 of its last ~4 posts and leaves the rest pending past their weekend, and #1 was once re-armed to 9.5 days after its previous post (11–20 Nov), under the 10-day rule; since 2026-12-01 `social:fb-publish -- --arm` refuses a post inside its group's gap, counted from when the last post actually went up.
- **Week lists from Mon 7 Dec (owner, 2026-12-01):** the Wed–Sat schedule came from the content (every post was the coming weekend's list), not from any group's rule. Since the posts are for site traffic, the four groups that post at once and have no repost gap — Singapore Events (#13) and SG Parents (#10) on Monday, Sengkang & Punggol (#3) and Our Tampines Hub (#11) on Tuesday — post the whole week's list (Mon–Sun, `_pool-week.txt`) linking to `/events/week` or `/events/week/family`. The All About network (#1, #14–16), #9 and #17 keep the weekend list Wed–Fri (hand review with no fixed wait, 10-day gap, admin approval); #15 moved Thu → Fri. Posts per day: Mon 2 / Tue 2 / Wed 3 / Thu 3 / Fri 2 after #6 was dropped (was Wed 4 / Thu 6 / Fri 3). A week list catches up until 12pm the next day. The week's FB posts are now written and armed by Sunday night. `scope`, `WEEK_LISTS_FROM` in `fb-groups.ts`.
- **Theme searches, 2026-11-30 (40 terms, 162 groups, 42 About pages):** tech has no usable group (DataScience SG has 1 post a month and allows ads only on Mondays with an `<AD>` tag; Front End Developers Singapore has none). Big food groups ban self-promotion or charge for it (Can Eat! SG 220K, Singapore Foodies $250 a week). ExpatSG (64.8K, All About) takes only posts with no narrower group, so events go to #1. "Art Exhibitions" (34K) and other art groups are Indian or Malaysian. Singapore Hiking is Indonesian trekking ads and Runners in Singapore is spam. Second tier: SG Music Concerts & Shows (21K, ~1,000 posts a month, mostly reels spam), The Expat Club Singapore (12.6K, service providers once a month), Singapore Startups / Singapore Startup! (tech, low activity). Singapore free travel plans (89K) charges for promotion: ask the admins first.
- **One post per group per week, each different, always in English** (owner, 2026-11-03: not everyone in a group reads Chinese): audience-specific picks, the group's rules, a different lead where groups share members (Facebook flags near-identical posts), and no light reword of last week's post. Neighbourhood groups get only venues in their area.
- **Format:** the list is in the post text (one link at the end, or none where banned) plus a 1080×1350 list card. Every item is fact-checked on the organiser page before it is written.
- **UTM:** `?utm_source=facebook&utm_medium=group&utm_campaign={group}&utm_content={yyyy-mm-wN}`, one campaign per group.
- **Metrics:** GA4 sessions by `facebook / group` split by campaign and week, plus reactions and comments per post. After three weeks, replace a group with no clicks and no reactions (second-tier candidates: Singapore Parenting Group (ask the admins first), The Expat Club Singapore, SG Music Concerts & Shows; Woodlands Residents is out — its Join click did not register either).
- **Western and central estates:** no suitable residents' group was found (two rounds, 65 search terms, ~700 groups on 2026-11-02: Clementi, Jurong, Bukit Batok, Bishan, Ang Mo Kio, Toa Payoh, Queenstown and Bukit Merah return rental, buy/sell or BTO groups, near-empty groups, or Johor / overseas namesakes). Those estates talk on Telegram and WhatsApp, so area lists cover the Northeast and the east.

### Threads Plan

Dropped on 2026-10-01 — the weekly batch no longer writes Threads captions and nothing is posted there. Older `threads/` caption folders are kept as history.

### Automated Content Generation (Weekly Hotspot Analysis)

Leverage scraped event data to generate weekly social media content: each post's selection ranks the window's events to surface trending categories, popular venues, and notable highlights.

**Pipeline:** see `docs/deployment-and-ops.md` §3 (skills, selection, direct-design rendering, gates, audit, output).

**Example hotspot outputs:**

| Week Pattern | Instagram Post | 小红书 Post |
|-------------|----------------|-------------|
| 8 free events this weekend | "🆓 8 Free Things To Do This Weekend in SG" | "新加坡这周末8个免费活动！省钱又好玩 🎉" |
| BTS concert week | "BTS Singapore Dec 17-22: Everything You Need to Know" | "BTS新加坡演唱会全攻略🎤 时间票价交通一篇搞定" |
| 3 new art exhibitions | "3 New Art Exhibitions Opening This Week" | "本周新开3个艺术展！免费入场的也有 🖼️" |
| Garden events surge | "Gardens by the Bay Has 5 Events This Week" | "滨海湾花园本周5个活动 有免费的！🌿" |

**Scheduling:** generated Fri–Sun via `/sg-today-weekly-batch` → human review → `/sg-today-social-publish` (XHS 定时发布) and `/sg-today-ig-schedule` (Instagram Graph API worker); FB by hand

---

## 3. Partnership Strategy

### Singapore Tourism Board (STB)

- STB has a Joint Promotion program (https://www.stb.gov.sg/partnerships/joint-promotion)
- SECB offers event listing on Visit Singapore calendar and street banner advertising
- STB recently signed 7 MoUs for tourism partnerships
- **Pitch:** SG Today helps STB achieve "one-stop event discovery" for tourists — mutual benefit
- **Specific asks:**
  - Feature on VisitSingapore.com "Plan Your Trip" section as recommended tool
  - Cross-promotion: STB shares SG Today link in email newsletters (100K+ subscribers)
  - Data partnership: access to STB's curated major events calendar for early coverage
- **What we offer STB:**
  - Real-time event data API covering 14 sources (more comprehensive than their manual curation)
  - Bilingual coverage (English + Chinese via 小红书) reaching both tourist segments
  - Embeddable widget for VisitSingapore.com event pages

### Hotels & Hostels

- **Phase 1 (low cost):** QR code stands at front desks
  - Target: 30 properties in Chinatown, Little India, Bugis, Clarke Quay, Sentosa
  - Cost: ~$60 for 30 printed A5 acrylic stands
  - Value prop: reduces "what should I do today?" questions from guests
  - QR code links to `sgtoday.sg/?utm_source=hotel&utm_medium=qr&utm_campaign={hotel_name}`
- **Phase 2 (partnership):** In-room tablet/TV integration
  - Provide a lightweight web view (`sgtoday.sg/embed?filter=today`) for hotel room tablets
  - Revenue share: hotels get affiliate commission on ticket purchases made through their QR codes
- **Phase 3 (premium):** Concierge API
  - Hotels integrate SG Today API into their concierge apps/chatbots
  - Pricing: free tier (100 req/day), paid ($50/month for unlimited + priority support)

### Community Centres (OnePA)

- We already scrape their 46 events — leverage this as proof of value
- **Pitch deck contents:**
  - Screenshot showing their events beautifully displayed on sgtoday.sg
  - Monthly view counts for OnePA events on our platform
  - Offer: QR code posters for all 108 CC notice boards in exchange for featured placement
- **Deeper integration:** Ask if they have unlisted events/classes (non-public workshops, senior activities) that we could exclusively feature
- **Contact:** OnePA Digital Services team via https://www.onepa.gov.sg/contact-us

### Venue Partnerships (New)

- **Target venues:** Esplanade, ArtScience Museum, National Gallery, Gardens by the Bay, Singapore Zoo/Mandai
- **Offer:** Free "Powered by SG Today" event widget for their websites showing upcoming events
- **Ask:** Logo placement on their "Partners" page, cross-promotion in event emails
- **Revenue angle:** Affiliate links for their ticketed events (SISTIC/Klook integration)

### University & Student Partnerships (New)

- **NUS, NTU, SMU, SUTD** — student unions and clubs have event calendars not aggregated anywhere
- **Offer:** Free event listing for student organizations; dedicated `/events/student` landing page
- **Distribution:** Poster in student lounges, share in university Telegram groups
- **Value:** Students are a high-engagement demographic (free events, workshops, social activities)

---

## 4. Content Marketing

### Weekly Newsletter — "SG This Week"

- **Platform:** Buttondown (free tier to start, migrate to Resend when >1K subscribers)
- **Schedule:** Every Monday 8AM SGT
- **Format:**
  - Subject line: "🇸🇬 SG This Week: {highlight event} + {N} free events"
  - Section 1: Editor's Pick (1 standout event with image + personal recommendation)
  - Section 2: Free Events This Week (top 5 with date/venue/link)
  - Section 3: By Category (Music, Arts, Food, Family — 2-3 events each)
  - Section 4: New This Week (events added in last 7 days)
  - Footer: "Found wrong info? Report it with one tap on sgtoday.sg" + social links
- **Personalization (Phase 2):** Segment by interests (selected during signup). Categories: Free Events, Family, Music, Arts, Food
- **Collection points:**
  - Website: sticky bottom banner on mobile (appears after 30s), inline CTA after event grid
  - Social: bio links on Instagram and 小红书; pinned Telegram message
  - Email signature: "Discover SG events → sgtoday.sg/newsletter"
- **Automation:** Use Supabase edge function to generate newsletter content from event data every Monday 6AM, send via Resend API
- **Growth target:** 200 subscribers in 3 months, 1K in 6 months

### Content Series

| Series | Target Audience | Frequency | Distribution | Format |
|--------|----------------|-----------|-------------|--------|
| "Free This Weekend" | Students, budget-conscious | Weekly (Friday) | Newsletter, Instagram, 小红书, Reddit | 5-8 events with images, map |
| "Family Fun Guide" | Parents | Weekly (Wednesday) | Newsletter, 小红书, Instagram | Age-appropriate groupings (toddler/kids/teens) |
| "Tourist Quick Guide" | Visitors | Daily | Instagram stories, hotel QR | Top 5 today + weather-appropriate suggestions |
| "Date Night Picks" | Couples | Weekly (Thursday) | Instagram, Newsletter | Price-range grouped (budget/mid/splurge) |
| "Hidden Gems" | Locals, expats | Biweekly | Reddit, 小红书, Newsletter | Off-the-beaten-path events with insider tips |
| "Week in Review" | All | Weekly (Sunday) | Newsletter, social | Most-viewed events, trending categories, new additions |

### Blog / SEO Content (New)

Long-form evergreen content for organic search traffic:

| Article | Target Keyword | Est. Words | Update Frequency |
|---------|---------------|-----------|-----------------|
| "Complete Guide to Free Events in Singapore" | free events singapore | 2,500 | Monthly |
| "Singapore Weekend Activities: 50+ Ideas" | weekend activities singapore | 3,000 | Monthly |
| "Best Family Activities in Singapore 2026" | family activities singapore | 2,000 | Quarterly |
| "Singapore Night Markets & Food Events Guide" | singapore food events | 1,500 | Monthly |
| "Art Exhibitions in Singapore: What's On Now" | art exhibitions singapore | 1,500 | Weekly (auto-updated from event data) — landing page is the dedicated `/exhibitions` index (type-grouped, last-chance rail, visit-date picker) rather than the category filter |

- **Implementation:** Static MDX pages under `/blog/[slug]` with `generateStaticParams()`
- **Auto-update:** Articles referencing current events are regenerated weekly using event data + Claude API

---

## 5. Growth Hacking

### Calendar Export (Viral Loop)

- Google Calendar / ICS export per event
- When users add events to shared calendars, friends/family see them → free distribution
- **Implementation:** Add "Add to Calendar" button on event cards (next to share + report buttons)
- **Format:** `.ics` file download with event title, start/end time, venue, description, and `sgtoday.sg` link
- **Google Calendar deep link:** `https://calendar.google.com/calendar/render?action=TEMPLATE&text={title}&dates={start}/{end}&location={venue}&details={url}`
- **Viral mechanic:** Shared Google calendars show the event to all calendar members; the event description includes "Discovered on sgtoday.sg" as attribution

### "Share Plan" Feature (Future)

- User selects multiple events → generates shareable "weekend plan" link
- Friends open link → see curated plan → convert to new users
- Pinterest-style growth flywheel
- **Implementation:** `/plan/[id]` page with SSR + OG image showing event thumbnails
- **Sharing:** WhatsApp preview shows "Weekend Plan: 4 events in Singapore" with composite image

### Embeddable Widget (Future)

- Venues/bloggers embed `<sg-today venue="esplanade" />` on their sites
- Every embed = free traffic back to SG Today
- **Technical:** Iframe or Web Component that loads a mini event list filtered by venue/category
- **Customization:** Brand color matching, max events, date range, category filter
- **Tracking:** Each embed includes `utm_source=embed&utm_medium={domain}` for attribution

### WhatsApp Share Optimization

- Ensure Open Graph tags are perfect (image + title + time in preview)
- Add share button to every event card using Web Share API
- Critical for Singapore — WhatsApp is the dominant messaging app
- **WhatsApp Channel (New):** Create an official WhatsApp Channel for broadcast-style updates
  - Daily 8AM: "Today in SG: {N} events, {M} free" with link
  - Friday 6PM: "Weekend Preview: Top 10 Events" with carousel-style message

### Referral Program (Future)

- Users share a unique referral link → referred user signs up for newsletter → referrer gets "priority access" to weekly picks 1 day early
- **Implementation:** Referral code in URL query param, tracked in Supabase `user_referrals` table
- **Gamification:** Monthly leaderboard of top referrers; winner gets featured "Curator of the Month" badge

### SEO Backlink Strategy (New)

- **Guest posts:** Write "What's On in Singapore" columns for expat blogs (ExpatLiving, TheHoneyCombers, SmartLocal)
- **Resource pages:** Get listed on "Singapore Travel Resources" roundup pages
- **Data citations:** Provide event statistics to journalists covering Singapore tourism ("According to sgtoday.sg, there are X free events per week in Singapore")
- **Wikipedia:** Add sgtoday.sg as an external link on relevant Singapore culture/events Wikipedia pages (if meets notability guidelines)

---

## 6. Monetization Path

| Model | Description | When | Est. Monthly Revenue |
|-------|-------------|------|---------------------|
| Affiliate links | Klook links on attraction events (Mandai, Gardens by the Bay, Sentosa); SISTIC by direct partnership | Now — needs a real Klook affiliate ID first | Low at current traffic (see §6.1) |
| Google Ads | Display ads on event pages (AdSense or direct) | After 10K monthly visitors | SGD 200-1,000 |
| Featured placement | Event organizers pay for promoted card position | Monthly active users > 10K | SGD 500-2,000 |
| Newsletter sponsorship | Sponsored section in weekly email | After 1K subscribers | SGD 200-500 |
| B2B API | Hotels/travel apps consume SG Today event data | Phase 3 | SGD 500-2,000 |

### 6.1 Traffic baseline (2026-10-05)

The thresholds above are measured against **human** visitors, and the three tools we have disagree by ~20×:

| Source | Number | What it counts |
|--------|--------|----------------|
| GA4 | 1.1K active users / 28 days (~30-80/day) | Browsers that ran the gtag JS. Closest to humans; under-counts ad-blockers and non-consenting EEA users by an estimated 20-40% |
| Cloudflare zone analytics | 22.5K "unique visitors" / 30 days | Distinct IPs at the edge — includes Googlebot, AI crawlers (the site serves `llms.txt` + markdown twins, so it is crawled hard), monitors and scanners. Its Visitors tab (edge-counted, not the beacon) shows 22.5K pageviews / 21.1K visits, a 1.07 pages-per-visit ratio typical of single-hit bots, with the US (11.5K) ahead of Singapore (5.5K) |
| Cloudflare Web Analytics (RUM beacon, bots excluded, EU excluded) | 2.98K visits / 5.91K pageviews / 30 days (~100 visits/day, ~2 pages per visit) | Browsers that ran the beacon. Confirms the human scale: ~86% of the 21K edge "visits" were bots. Cookieless, so it has no unique-user count. Top pages: `/`, `/events/today`, `/events/weekend`, `/concerts`, `/events/today/family` |
| AITDK (browser-extension panel) | 3.54K visits (Aug 2026) | Extrapolated from a tiny panel; not usable at this traffic level |

Working estimate: **~1.1-1.5K real visitors per month**, roughly 1/8 of the AdSense threshold. The two JS-based tools agree (GA4 ~1.1K users, RUM ~3K visits); the edge numbers do not measure people. RUM lives under Analytics & Logs → Web Analytics, not the zone Visitors tab. RUM also reports LCP P75 at 2,380 ms — just under the 2.5 s "good" line, with `/` the worst page — so any ad script must not land in the critical path. GA4 currently has **0 key events** — `event_card_click` fires (`apps/web/components/event-card.tsx`) but is not marked as a key event, so outbound-click volume (the ceiling on any affiliate revenue) is not being recorded as a conversion.

### 6.2 Affiliate status — audited 2026-10-05

`tagAffiliateUrl()` (`apps/scraper/src/lib/store/affiliate.ts`, since `f4cc008f`) runs at upsert, but **it earns no commission today**. Audit of all 16,200 active rows:

| Outbound host | Rows | Params written | Commission? |
|---------------|------|----------------|-------------|
| onepa.gov.sg | 8,762 | UTM only | No (government) |
| nlb.libcal.com | 2,426 | UTM only | No |
| meetup.com | 2,409 | UTM only | No |
| sistic.com.sg | 883 | UTM only | No — no public programme |
| eventbrite.sg | 182 | `aff=sgtoday` on 180 + UTM | No — see below |
| klook.com | 0 | — | The `klook` branch never fires |
| others (nparks, esplanade, gbtb, sentosa, mandai, …) | ~1,500 | UTM only | No (official box offices) |

Why each one pays nothing:

- **Eventbrite.** `aff=` is the **organizer's** sales-attribution code, not a publisher commission ID. Eventbrite has no sitewide ticket-affiliate programme: a commission exists only when an organizer enables "Affiliate Programs" on a specific event and invites the affiliate. The earlier plan here (Impact Radius publisher ID, `eventbrite.pxf.io` links) was wrong for ticket sales. **Keep `aff=sgtoday` anyway** — it makes "sgtoday" appear in organizers' own Eventbrite sales reports, which is evidence for organizer and B2B pitches. Eventbrite is also only ~1% of active events.
- **Klook.** No source emits klook.com URLs, so `if (source === "klook")` is dead code, and `sgtoday` is not a Klook-issued ID anyway.
- **SISTIC.** No public affiliate programme was found; the `partner@sistic.com.sg` contact is unverified. Still the highest-value target (883 rows, SGD 30-150 tickets) — approach as a direct partnership.
- **UTM** is applied to all 16,200 rows and works as intended.

### 6.3 What would actually earn

| Platform | Programme | Commission | Cookie | Applies to |
|----------|-----------|-----------|--------|------------|
| Klook | Klook Affiliate (direct, or via Involve Asia / Travelpayouts) | ~5.5% on Singapore attractions | 30 days | Mandai (32 rows), Gardens by the Bay (90), Sentosa (64) — tickets for these are sold on Klook |
| SISTIC | Direct partnership, terms TBD | TBD | TBD | 883 rows |
| Trip.com | Trip.com Affiliate | 3-5% | 14 days | Not yet mapped to any events |

Implementation plan for Klook (an ADD, not a modification): once a real affiliate ID exists, add a separate "Buy on Klook" link on matching attraction cards, keeping the official `source_url` as the primary link. Remove the dead `klook` branch in the same change. This does not touch Eventbrite's ToS §3.2 direct-link requirement, which governs Eventbrite events only.

**Revenue tracking:** mark `event_card_click` as a GA4 key event first; reconcile monthly against the Klook dashboard once live. At ~1.2K monthly visitors, expect single- to low-double-digit SGD per month — the point of shipping it now is to prove the conversion path, not the revenue.

---

## 7. Priority Roadmap

| Priority | Action | Type | Status | Expected Impact |
|----------|--------|------|--------|----------------|
| **P0** | Homepage SSR + SEO foundation | Technical | ✅ Done | Unlocks all organic search traffic |
| **P0** | 35 SSG landing pages (date × category) | Technical | ✅ Done | Low-competition search keywords |
| **P0** | Event schema JSON-LD + sitemap | Technical | ✅ Done | Rich results in Google |
| **P0** | Recurring events + date accuracy | Technical | ✅ Done (99.3%) | Trust signal, correct display |
| **P1** | Open Graph + WhatsApp share | Technical | ✅ Done | 3-5x share conversion |
| **P1** | Xiaohongshu (小红书) account launch | Marketing | 🔲 Next | Chinese tourist/local segment, high engagement |
| **P1** | Reddit "Show r/singapore" post | Marketing | 🔲 Next | One-time burst + ongoing engagement |
| **P1** | Google Search Console setup + monitoring | Technical | 🔲 Next | Track indexing + rankings |
| **P2** | Instagram account + content rhythm | Marketing | 🔲 Planned | Brand building |
| **P2** | Facebook group posts (13 groups, weekly) | Marketing | 🟡 Trial since 2026-10-19 | Reaches family persona; one post per group via `/sg-today-fb-groups` |
| **P2** | Newsletter setup (Buttondown) | Marketing | 🔲 Planned | User retention channel |
| ~~**P3**~~ | ~~Threads companion account~~ | Marketing | ❌ Dropped 2026-10-01 | — |
| **P2** | Affiliate links — Klook on attraction events; SISTIC partnership (Eventbrite `aff=` earns nothing, see §6.2) | Technical | 🔲 Planned | Early revenue |
| **P2** | Cloudflare Web Analytics beacon + GA4 key events | Technical | 🟡 GA4 live, 0 key events; CF RUM beacon live (EU excluded), agrees with GA4 | Track real visitors + conversions |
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
| Facebook referral sessions | 100/month | 500/month | GA4 (`source=facebook`) |
| Newsletter subscribers | 200 | 1K | Buttondown |
| Core Web Vitals | All green | All green | PageSpeed Insights |

### Search Console KPIs

| Metric | Current | Target |
|--------|---------|--------|
| Indexed pages | ~41 (SSG) | 41+ (all indexed) |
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
