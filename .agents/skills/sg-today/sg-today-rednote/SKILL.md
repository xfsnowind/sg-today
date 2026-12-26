---
name: sg-today-rednote
description: Generate one Xiaohongshu (RedNote) carousel for SG Today — selects events from Supabase, then the model designs every slide itself as HTML (one template thumbnail per event as the composition reference), renders it with `social:render-html` at 1080×1440, writes the Chinese caption, and runs an independent audit + fix loop. Use for "做一篇小红书", "rednote weekend essentials", "generate the rednote family post", or any single-theme RedNote post. For the whole week use /sg-today-weekly-batch. The P×S code-library pipeline is /sg-today-rednote-fixed.
model: claude-opus-5-5
effort: medium
---

# SG Today — Xiaohongshu carousel (direct design)

One post = a cover + one slide per event (1080×1440), a Chinese caption, `post.json`.
**The model designs every slide.** The contract — template choice, slide content,
where facts may come from, the render gate, the audit — is
`../_shared/direct-design.md`. Read it before Step 3; this file is the workflow.

Output: `apps/scraper/output/social/{date}/rednote/{theme}/` — `{date}` is the
PUBLISH date (the reader's "today"; every date filter and the future-events guard
measure against it).

## Themes

| User input | theme | window | category | value bias |
|---|---|---|---|---|
| `weekend essentials` (default) | `weekend-essentials` | weekend | all | free (+1) |
| `weekend` / `weekend guide` | `weekend-guide` | weekend | all | value |
| `week` / `week preview` | `week-preview` | week | all | balanced |
| `tech` | `tech` | week | tech | balanced |
| `family` | `family` | weekend-lookahead | family | balanced |
| `live music` / `concert` | `live-music` | next-week (+ ticket-news, `isTicketNews` in `live-music.ts`) | music | value |
| `friday night` / `tonight` / `周五晚` | `friday-night` | tonight — the publish day 17:00 to midnight | all | balanced (+2 night-out title lift, `nightOutBonus`) |
| `next week` | `next-week` | next-week | all | balanced |

Source of truth: `THEMES` in `apps/scraper/src/social/types.ts`. Free is at most a
soft +1 (0 where the bias is value), never a filter or a quota — ship whatever the ranking produces, and never headline
a price claim (免费 / 0元) the carousel does not deliver.

**weekend-essentials publishes on Saturday 09:00 on RedNote, once** (owner's call,
2026-10-18). Xiaohongshu's permanent account warning of 2026-10-18 named the 10-17
Saturday repeat — "仅对素材做少量修改就发布…核心内容并未改变" (17/17 of its event images
were Friday's). The owner kept the Saturday slot and dropped Friday 17:30, so the
publish date is the Saturday (`computePublishDates(anchor, "rednote")`); a 09:00 post
has "today" = Saturday, so write the caption for the reader waking up to it, and
`social:select` drops events timed between 00:00 and 10:00 that day (`slotCutoff` + 1h).
There is no RedNote repeat (`REPOSTS` pins it out). Never re-post a RedNote note with
a new cover over the same slides.

**Counts:** `eventTarget(theme, "rednote")` = 17 (tech 6, friday-night 12) — 17 events
+ cover = 18 images, Xiaohongshu's per-note cap. `eventFloor` = 12 (tech 6,
friday-night 8) is the only number
that makes a post invalid. A 14-slide post is valid; never pad (no duplicated event,
no event split across two slides).

## Audience (drives selection ties and the caption voice)

Chinese students (NUS/NTU/SMU…), short-term mainland visitors, and PRC new
immigrants incl. 陪读妈妈. Drawn to: CJK titles, K-pop / 华语 marquee concerts,
photogenic landmark events, Chinese cultural events, free / 薅羊毛 wins, parent-child
activities, trendy immersive pop-ups. Not drawn to: local civic / policing events,
pure English networking, hawker "discovery", local league sports — and **never**
learn-Mandarin / 华语练习 classes (`narrowCandidates` drops them). `audience: "cn"`
adds the +2 Chinese-friendly bonus automatically.

## Workflow

### Step 1 — Select

```bash
cd apps/scraper
pnpm social:select -- --date {date} --platform rednote --theme {theme}            # add --dry-run to preview
```

Same selection as a weekly Phase A job (`selectPost`: `queryEvents` at 3× target →
`narrowCandidates`: cancelled / networking / online / learn-language / sales-pitch /
non-SG filters, activity collapse, ≤ 2 per cluster with backfill toward the TARGET →
`price_fact` + `venue_zh`), hi-res images already resolved by `resolveBestImage`.
live-music first drops SISTIC events whose `primary_genre` is not music, and stand-up,
courses and conferences by title (`src/social/live-music.ts`); report every
`⚠ genre unreadable, kept` line. Every theme drops full / sold-out / taken-down events
and those whose sales or sign-up end less than an hour after the post goes out
(`src/social/availability.ts`); report every `⚠ availability unreadable, kept` line.
`dateRange` is computed from the picks (`dateRangeOf`), not the candidate pool.
Writes `/tmp/rednote-{theme}.json` and a placeholder `post.json` (the cross-post
dedup key), both carrying the **variety plan** (`src/social/variety.ts`): the cover,
the slide-template pool, and the `title_style` / `body_style` / `hook_style` this post
uses — rotated least-recently-used against the platform's posts within ±14 days.
`⚠ UNDER FLOOR` → tell the user; never pad.

### Step 2 — Prep

```bash
pnpm social:prep -- output/social/{date}/rednote/{theme}
```

Downloads every photo to `raw/event-{n}.jpg`, writes `_persist.json` (Phase A events
+ `n`, `photo {w,h}`, `image_file`), refuses past events. A `✗` line is an event
without a usable photo: design it type-led, or swap it for the next candidate — say
which in the report. Any `✗` makes prep exit 1, but `_persist.json` is still
written — expected; handle each `✗` and carry on.

### Step 3 — Choose templates and order

Look at the photos (one `montage` contact sheet of `raw/` is cheaper than 17 reads)
and the template sheets, then write `selection.json` per `direct-design.md` §1:
one template per event **from `_persist.json` `variety.template_pool`, each at most
once** (`off_pool` reason otherwise), the cover template, and the carousel order —
chronological (§2). Pass each chunk's designer the templates still free in the pool.

### Step 4 — Design and render the slides

Split the event slides into chunks of 4–5 and dispatch one
**`sg-today-slide-designer`** agent per chunk, in a single message so they run
concurrently. Each brief: the post directory, platform `rednote`, the `_persist.json`
numbers it owns with their chosen templates and carousel positions (`NN / TOTAL`),
the kicker (e.g. `周末精选`), and the names already used on the cover/caption so they
stay identical. Designers sharing the post dir render with `--only <their slides>`.
While they work, design `slides/cover.html` yourself and render it with `--only cover`.

After every designer has returned, run ONE full render (no `--only`) before the
audit — `_render.json` is overwritten by each run with only that run's slides.

```bash
pnpm social:render-html -- output/social/{date}/rednote/{theme}     # all slides; errors exit 1
```

### Step 5 — Caption (`caption.md`)

Budgets are hard, write TO them (`../_shared/caption-limits.md`; `social:caption-lint`
is the backstop): `## 标题` first line **≤ 20 chars**; `## 正文` **600–800 chars**
including the tag line; **≤ 10 tags, never `#SGToday`**. The title keeps the theme's
`rednoteTitleHint` (`THEMES`) — never a frame drawn from the picks
(`direct-design.md` §3).

**Variety is a gate** (`social:variety-lint`, `src/social/variety.ts`) — Xiaohongshu's
2026-10-18 warning was "封面、标题、正文都像套用同一模板". Every RN title that week
was `{主题词}｜N场`, 32/69 bodies said 按时间排好👇 over a 1️⃣ list, and the tags were
one fixed set. Write each caption from the plan in `_persist.json` `variety`:

- **Title — `title_style`** (`TITLE_STYLES`): count-lead `17场周末必看，今天就出门` ·
  question `周末去哪？周末必看这些` · headliner `BIGBANG开唱｜周末必看` · angle
  `周末必看：11场免费` · date-lead `10/24-25周末必看好去处` · hint-bar `周末必看｜17场`.
  The count need not be in the title. The lint fails a title whose shape repeats a
  post 2 days either side, or that drops the theme words.
- **Body — `body_style`** (`BODY_STYLES`), always in carousel order: by-day
  (【周六】【周日】 headers, `· 14:00 活动 · 地点`) · by-period (上午 / 下午 / 晚上,
  `▪️`) · highlights-first (2–3 short paragraphs on the best 3, then `· 时间 活动` for
  all) · timeline (`周六 09:00｜活动 · 地点`) · numbered (`1️⃣ 2️⃣ …`). Only `numbered`
  uses keycap emoji, and the lint checks the body matches the style. One line per
  event ≈ 30 chars at 17 events; keep the venue — on RN it is often the hook; drop
  bilingual title duplication. Plain text only (no markdown).
- **Hook — `hook_style`** (`HOOK_STYLES`: scene / data / suspense / exclamation /
  question), then a personal tip only this week's events could give.
- **Burned phrases fail the lint:** `排好` (按时间排好 / 帮你排好 / 一周排好; only `安排好` passes),
  `收藏起来照着走`, `先别刷手机`, `挑一个就出门`. The opening clause and the closing
  line must not repeat any RN post within 7 days — reword the 收藏 CTA every time.
- **No URL anywhere** — no `sgtoday.sg`, no `www.`, no `https://`, no bare
  `domain.tld`, in the title, body or CTA. caption-lint fails the line. Xiaohongshu
  restricted a note for 网址/站外 links on 2026-10-22.
- **Tags** — ≤ 6 shared with any RN post 2 days either side. **Every tag must be a
  measured 话题 in `RN_TOPICS` (`apps/scraper/src/social/rednote-topics.ts`) with
  ≥ 10万 浏览** — caption-lint fails an unmeasured tag (it may not exist and gets
  minted as an empty new topic) and one under the floor, naming the replacement.
  Owner's rule, 2026-11-20: the recommender does not surface low-traffic or new
  topics; this palette used to carry `#新加坡本周` (868 浏览) and `#新加坡周五` (4.7万).
  Pick from the theme's own group first, then the general ones (the file holds the
  ids and counts). General: `#新加坡 #狮城 #新加坡生活 #新加坡旅游 #新加坡攻略
  #新加坡活动 #新加坡本地 #新加坡周末 #周末去哪玩 #新加坡周末好去处 #新加坡周末去哪
  #今天做什么 #下雨天去哪 #新加坡打卡 #小众景点 #新加坡探店 #新加坡留学生
  #新加坡新移民`. Free: `#免费活动 #新加坡免费 #薅羊毛新加坡 #省钱攻略`. Family:
  `#新加坡亲子 #新加坡亲子游 #新加坡遛娃 #亲子活动 #新加坡带娃 #新加坡陪读
  #新加坡图书馆`. Music / shows: `#新加坡演唱会 #新加坡音乐 #新加坡livehouse
  #新加坡音乐会 #新加坡脱口秀 #新加坡话剧 #露天电影`. Tech: `#新加坡科技 #新加坡AI
  #新加坡程序员 #新加坡创业 #新加坡工作坊`. Night: `#新加坡夜生活 #新加坡下班去哪里
  #新加坡酒吧`. Culture: `#新加坡展览 #新加坡博物馆 #新加坡艺术 #新加坡植物园
  #滨海湾花园`. An act's own name (`#齐秦`, `#BABYMONSTER`) is fine only once
  measured — add it to `RN_TOPICS` first.
- Every fact in the caption follows the same sourcing as the slides.

Heading contract (the publish skill parses it): exactly `## 标题` and `## 正文`.
Facebook is group posts, written by `/sg-today-fb-groups`, not from here.

### Step 6 — `post.json`

`PostOutput` in `src/social/types.ts`: `platform`, `theme`, `generated_at`,
`date_range` (= `_persist.json` `dateRange`), `title`, `text`, `tags`, `hook_style`,
`title_style`, `body_style` (the styles the caption actually used — normally the
plan's; `social:variety-lint` reads them),
`highlight_event`, `cover: "cover.jpg"`, `images` (event slides in chronological
carousel order — the publish skill uploads `[cover, ...images]`), `events[]` in the same order,
each with **`source_url` (mandatory — the dedup key)**, `title`, `image_file`,
`template` (the slug from `selection.json`).

### Step 7 — Gates, independent audit, modify

```bash
pnpm social:caption-lint -- {date}
pnpm social:image-lint   -- {date}
pnpm social:variety-lint -- {date}
```

Fix what they name. Then dispatch one **`sg-today-slide-auditor`** for the post
(brief: the post directory, `rednote`, the caption path). Route its MUST-FIX list per
`direct-design.md` §6 — a slide back to the designer that made it (`SendMessage`), a
data defect to the shared module with a test. Re-render with `--only`, re-audit only
the changed slides, repeat until PASS. Do not report done with an unresolved FAIL.

### Step 8 — Report

Slide count and output path; per slide `template` + one line; the `_facts.json` rows
and what the auditor verified; audit rounds; the caption (for copy-paste); any floor
or photo limitation. Then add passed `translation` facts to `VENUE_ZH` with a test,
keyed by the WHOLE English venue name so the longest match wins over its tokens.

## Does not

Publish, sync to R2, or schedule (`/sg-today-social-publish`, `/sg-today-social-sync`);
call `pnpm generate:social`; use `social:render-ps` or the P×S library (that is
`/sg-today-rednote-fixed`); generate AI images.
