---
name: sg-today-weekly-batch
description: Batch-generate SG Today social posts for the upcoming week. INSTAGRAM IS PAUSED (owner, 2026-11-28) — the batch makes the seven RedNote posts only (`social:phase-a -- --platform rednote`; no reels, no Saturday repeat, no IG audits); Facebook is /sg-today-fb-groups. Full shape when IG runs: seven cadence themes (next-week Sun → week-preview Mon → tech Tue → family Wed → live-music Thu → friday-night Fri 08:00 → weekend-essentials Fri 17:30, on RedNote Sat 09:00) × two platforms (Xiaohongshu carousel, Instagram reel; Facebook is group posts, written by /sg-today-fb-groups), plus a Saturday 09:00 repeat of weekend-essentials on Instagram only (new cover + caption, same event slides; RedNote dropped 2026-10-18). Phase A selects all 14 RN/IG posts serially (cross-post dedup) and assigns each a variety plan (cover, slide-template pool, RN title/body/hook styles), Phase B dispatches one Opus designer per post that designs every slide itself as HTML from one template thumbnail per event and renders it with `social:render-html`, Phase C hands Facebook to /sg-today-fb-groups, Phase D runs the lints and one independent Sonnet auditor per post, looping fixes back to the designer until every post passes, and Phase E scaffolds and designs the Saturday repeat. Each theme lands in its own publish-date directory. Run Friday evening to Sunday. Use for "generate next week's posts", "weekly batch", "下周的全部帖子", "all seven themes", "rednote + IG". Stops at drafts ready for review — never syncs, schedules or publishes. The P×S code-library batch is /sg-today-weekly-batch-fixed.
model: claude-opus-5-5
effort: medium
---

# SG Today — Weekly batch (direct design)

## ⏸ Instagram is paused (owner, 2026-11-28)

Only **RedNote** (this skill) and **Facebook groups** (`/sg-today-fb-groups`) are
generated. Until the owner says Instagram is back, every step below runs for
RedNote alone:

- Step 0 / Phase A: `pnpm --filter @sg-today/scraper social:phase-a -- --dry-run --platform rednote`, then
  `pnpm --filter @sg-today/scraper social:phase-a -- --platform rednote` — **7 jobs**, 7 target directories
  (`{date}/rednote/{theme}/`, weekend-essentials on the Saturday).
- Phase B: 7 `sg-today-slide-designer` agents, RedNote briefs only. No
  `social:reel`, no `reel/`, no Instagram caption.
- Phase D: lints per publish date as usual; one auditor per RedNote post.
- **Phase E is skipped entirely** — the Saturday repeat is Instagram-only.
- Report / next steps: `/sg-today-social-sync` for the RedNote dates,
  `/sg-today-social-publish` per post, `/sg-today-fb-groups`. Never
  `/sg-today-ig-schedule` (also paused).

Where the text below says `instagram`, a reel, `social:reel`, 14 / 15 posts or
the IG Saturday repeat, skip it. To resume: the owner says so → delete this
section and the PAUSED notes in `/sg-today-instagram` and
`/sg-today-ig-schedule`, and run the next batch without `--platform`.

7 themes × 2 platforms = 14 `caption.md` + 7 RedNote carousels + 7 Instagram reels,
plus the **Saturday repeat** of weekend-essentials (Phase E): 1 more `caption.md` and
1 Instagram reel, from the Saturday publish-date folder. **RedNote has no repeat**: since
2026-10-18 it publishes weekend-essentials once, on Saturday 09:00, from
`{saturday}/rednote/weekend-essentials/` (Phase E says why).
Slides are designed by the model per `../_shared/direct-design.md`; this file is the
orchestration. Everything about selection, dates and dedup is unchanged from the
`-fixed` batch and lives in committed, tested code — call it, never re-derive it.

## When, and which dates

`pnpm --filter @sg-today/scraper social:phase-a -- --dry-run` prints the batch's Sunday anchor and every publish
date (`resolveBatchAnchor` / `computePublishDates` in `src/social/phase-a.ts`).

| Run on (SGT) | Covers |
|---|---|
| Friday / Saturday | the coming Sun → the Fri after (RedNote: the Sat) |
| Sunday up to 14:30 | today → Fri / Sat (today's `next-week` still makes 17:30) |
| Sunday after 14:30 | Mon → Fri / Sat — `next-week` is skipped; say so |
| Monday–Thursday | **refused** — relay the warning and stop; `--date <a Sunday>` only if the user asks |

Each theme writes to ITS OWN publish date:
`apps/scraper/output/social/{publish_date}/{rednote|instagram}/{theme}/`.
Never bundle the week under one folder — the publish skill walks dates. On Instagram,
Friday is the one date that holds two themes — `friday-night` (08:00) and
`weekend-essentials` (17:30) — and the Instagram Saturday repeat lives in
`{saturday}/instagram/weekend-essentials/`. On RedNote, weekend-essentials publishes on
the **Saturday** (09:00): `computePublishDates(anchor, "rednote")`
(`PLATFORM_DAY_OFFSET` in `src/social/phase-a.ts`), so `{friday}/rednote/` holds only
`friday-night` and `{saturday}/rednote/weekend-essentials/` is an ordinary post.
Phase A drops candidates timed between Saturday 00:00 and 10:00 for it
(`slotCutoff` + a 1h lead in `dropStartedBeforeSlot` — all-day listings at midnight stay)
and backfills. The dry run prints the Instagram repeat as a `repost` line.

## Step 0 — Plan

1. `pnpm --filter @sg-today/scraper social:phase-a -- --dry-run --platform rednote` → anchor + dates (+ any skip / refusal). (Drop `--platform` only when Instagram is back.)
2. `--themes a,b` if the user named a subset (cadence order is kept; `weekend-guide`
   is not a batch theme — point to the single-theme skills).
3. If any target `caption.md` exists, list them and ask: skip existing / overwrite /
   cancel (default cancel). Never regenerate a post that is already scheduled.
4. Echo the 15 target directories before starting (14 for the seven themes + the
   Instagram Saturday-repeat folder).

## Phase A — Select (main thread, serial)

```bash
pnpm --filter @sg-today/scraper social:phase-a -- --platform rednote   # Instagram paused; [--themes a,b] [--date <Sunday>] [--force]
```

Fourteen jobs, strictly serial, so each placeholder `post.json` is on disk before the
next theme's `queryEvents` — that is what makes the −5 cross-post dedup penalty
(`loadRecentSelectedUrls`, publish date + 6 prior days, per platform) fire. It writes
`/tmp/{platform}-{theme}.json` (events with `price_fact`, `venue_zh`, enriched
`image_url`) and a `cover_template` per post, de-collided in feed order. Targets
17 RN / 14 IG (tech 6, friday-night 12 / 10); floors 12 / 9 (tech 6, friday-night
8 / 6). friday-night's window is the Friday's 17:00 to midnight (`tonight` in
`computeDateWindow`) — one evening, hence the lower numbers. live-music first drops SISTIC events
whose `primary_genre` is not music, and stand-up, courses and conferences by title (`live-music.ts`) — surface every `⚠ genre
unreadable, kept`. Every theme then drops full / sold-out / taken-down / cancelled / online events from
the source page, and events whose sales or sign-up end less than an hour after the post goes out (`availability.ts`; family also drops NLB programmes whose audience has no child tier) — surface every `⚠ availability unreadable, kept`. Each post's `dateRange` is computed from its picks (`dateRangeOf`).
Surface every `⚠ UNDER FLOOR`; never pad. Read the `cover:` lines — if a proxy is
plainly wrong, edit `cover_template` (and `variety.cover_template`) in that `/tmp` file
to another cover the adjacent days and the theme's last edition do not have, and say why.

**Variety plan.** Each job also prints a `variety:` line and writes `variety` into the
`/tmp` file and the placeholder `post.json` (`planVariety`, `src/social/variety.ts`):
the cover, a slide-template pool (event count + 5, least-recently-used across the
platform's posts within ±14 days, so the 30 thumbnails rotate), and on RedNote a
`title_style`, `body_style` and `hook_style`. The next job reads the placeholders off
disk and rotates away from them — one more reason Phase A is serial. Why: Xiaohongshu's
permanent warning of 2026-10-18, "封面、标题、正文都像套用同一模板"; parallel designers
cannot see each other and converged on one set.

Then prep all fourteen (cheap, main thread):

```bash
pnpm --filter @sg-today/scraper social:prep -- output/social/{publish_date}/{platform}/{theme}     # per post
```

A `✗` (no usable photo) goes into that post's brief.

## Phase B — Design (14 parallel `sg-today-slide-designer` agents)

One **`sg-today-slide-designer`** per post, all in a single message. The agent
definition pins **`claude-opus-5-5` at effort `medium`** — the owner's choice
(2026-09-30) for design quality. The `-fixed` batch ran Sonnet because an Opus fan-out
hit the account session limit on 2026-07-12; if that happens, dispatch rednote first
and instagram as a second wave, and resume a stopped designer with `SendMessage`
rather than restarting it.

Kickers: next-week `下周预告` / `Next Week` · week-preview `本周看点` / `This Week` ·
tech `科技周` / `Tech Week` · family `亲子周末` / `Family` · live-music `现场音乐` /
`Live Music` · friday-night `周五晚` / `Friday Night` · weekend-essentials `周末精选` /
`Weekend Picks`.

Brief per post (adapt):

```
You are the designer for {platform}/{theme}, publish date {publish_date}.
Post directory: apps/scraper/output/social/{publish_date}/{platform}/{theme}/
_persist.json is AUTHORITATIVE (Phase A + prep done): design EVERY event in it; do
not re-query, re-rank, add or drop events. {prep ✗ lines, if any}
Contract: .agents/skills/sg-today/_shared/direct-design.md (read it first).

1. selection.json — one template per event FROM _persist.json variety.template_pool,
   each at most once (a template outside it needs an "off_pool" reason) + cover
   {cover_template} (the variety plan's — rotated; do not swap it for one an adjacent
   day has), carousel order chronological.
2. Slides — {rednote: slides/cover.html + slides/event-{n}.html, 1080×1440, Chinese |
   instagram: slides/00-cover.html + slides/NN.html by play position, 1080×1920,
   English}. Kicker: {kicker}. Render with
   `pnpm --filter @sg-today/scraper social:render-html -- output/social/{publish_date}/{platform}/{theme}`
   (relative to `apps/scraper`); fix every error;
   read back every slide; iterate; finish with one full render (no --only).
      Headline: keeps {rednoteTitleHint|instagramTitleHint} — never reframe from the picks;
   {rednote: its structure is variety.title_style ({title_style}), not always "｜N场"}.
3. {instagram only: `pnpm --filter @sg-today/scraper social:reel -- --date {publish_date}
   --platform instagram --theme {theme}`; an AUDIO MISSING exit is a failure.}
4. caption.md — {rednote: /sg-today-rednote Step 5, written from the variety plan:
   title_style {title_style}, body_style {body_style}, hook_style {hook_style}; no
   排好 / 收藏起来照着走; tags ≤ 6 shared with the neighbouring days' posts |
   instagram: /sg-today-instagram Step 6, Instagram section ONLY — no Facebook
   caption; hook_style {hook_style}}.
   Theme voice: {tech: practitioners, concrete about what you build or learn; a
   6-slide post is correct | live-music: going-out audience, lead with who plays and
   the room, price is a feature | friday-night: after-work audience planning tonight
   at 8 a.m.; lead with the start time and what you would actually do there, "tonight"
   is correct here (it never is on the Saturday repeat); a 12 / 10-slide post is the
   target, not a short one | otherwise: the platform persona}.
5. post.json — overwrite the placeholder (/sg-today-rednote Step 6 /
   /sg-today-instagram Step 7); images[] chronological; source_url on every event,
   `template` per event; `hook_style` as the caption used it: one string, a key of the
   plan{rednote: , and `title_style` and `body_style` beside it, a string each}.
Return ≤ 250 words: per slide template + one line, _facts.json rows, caption title +
tags, anything unresolved.
```

## Phase C — Facebook: hand off to `/sg-today-fb-groups`

Since 2026-10-17 Facebook means **group posts**, not a Page post per theme: one post
per joined group for the coming week or weekend, each in that group's audience,
area and rules, in English, with its own 1080×1350 list card and UTM link
(`src/social/fb-groups.ts`). That is a different unit from this batch — one week
× every joined group, not seven themes — so it is its own skill. Write no
`facebook/{theme}/caption.md`; older ones (the Page + Group captions that reused
the Instagram reel) are history. Tell the user to run `/sg-today-fb-groups` right
after the batch: the first group slot is Monday morning (four groups get the whole
week's list on Monday or Tuesday, the others the weekend's list from Wednesday), so
the week must be written, gated and armed by Sunday night.
Threads was dropped on 2026-10-01: write no `threads/` captions.

## Phase D — Gates, independent audit, modify

Per publish date (Sun … Fri, and the Saturday of RedNote's weekend-essentials):

```bash
pnpm --filter @sg-today/scraper social:caption-lint -- {publish_date}
pnpm --filter @sg-today/scraper social:image-lint   -- {publish_date}
pnpm --filter @sg-today/scraper social:variety-lint -- {publish_date}
```

Fix what they name first (canvas, dead bands, reel size + aac, counts vs `post.json`,
`source_url`, floors, caption lengths, template-pool / cover / title-shape /
burned-phrase / tag-overlap repeats are computable — no auditor should spend a look
on them). Then one **`sg-today-slide-auditor`** per RN/IG post, all in one message.
The agent definition pins **`claude-sonnet-5-5` at effort `medium`** — the owner's
choice (2026-10-01): a side-by-side run on 2026-10-01 live-music found Sonnet audits
as sharp as Opus (rhythm, misread dates, wrong roles, overprinted type) while Opus
stays the designer
(brief: post directory, platform, the caption path). Its rubric is `direct-design.md` §6; weight **rhythm** heavily — at a
17-wide target the cluster cap is often relaxed, and four storytimes in a row reads
broken even when every count passes.

**Modify loop.** Sort findings by blast radius before dispatching anything:

| Finding | Fixed by |
|---|---|
| One slide in one post | that post's designer, via `SendMessage` (keeps its context); it re-renders with `--only` (IG: and re-runs `social:reel`) |
| The same defect in ≥ 3 posts, or a gate rule | the main thread, once — `html-gates.ts` / `social-render-html.ts` + a test — then re-render the affected posts |
| A data fact (venue name, image URL, non-SG venue) | `event-facts.ts` / `image-enricher.ts` + a test, then re-run Phase A / prep for those posts |
| A wrong price | the SOURCE price handler (e.g. `src/lib/handlers/sistic-price.ts`) + a test; it lands on the next scrape, then re-run Phase A / prep — never hand-edit `price_fact` |
| Selection-level (duplicate event, off-persona lead) | Phase A logic, or surface as a known limitation — never silently shipped |
| Content off-theme | a Phase A filter like `live-music.ts`; never retitle |
| Source page shows registration closed / sold out | should not happen for NLB / Eventbrite / Meetup / Luma / NParks / SISTIC (`availability.ts` filters them in Phase A) — if one slips through, ADD the rule there + a test. Drop it AND backfill the slot (owner's call, 2026-10-02: don't ship under target just because the floor is met): rank the theme's remaining candidates with the same `selectPost` (`src/social/phase-a-io.ts`, a larger `max`), skip any URL already used on that platform this week, append to `_persist.json` with the next free `n`, and send the designer the additions |

Re-audit only the posts whose pixels changed. Do not go on with an unresolved FAIL.

## Phase E — Saturday repeat of weekend-essentials (Instagram only)

Owner's call (2026-10-03): the Friday weekend-essentials post goes out **again on
Saturday 09:00 SGT** on Instagram, as its own post. Same event slides, **new cover and
new caption**. No Facebook repeat. Selection is NOT re-run. Config: `REPOSTS` in
`src/social/repost.ts`; the IG worker's `REPEAT_SLOTS` must agree (a test pins it).

**No RedNote repeat** (owner's call, 2026-10-18). Xiaohongshu's permanent account
warning (账号审核详情, 2026-10-18) named the 10-17 repeat: "仅对素材做少量修改就发布
…核心内容并未改变" — a new cover and caption over Friday's 17 event images is exactly
that. The owner kept RedNote's Saturday slot and dropped its Friday 17:30 one, so
RedNote weekend-essentials is selected and designed in Phases A–D for the Saturday like
any other theme — there is nothing to repeat. `REPOSTS` and `repost.test.ts` pin
RedNote out; `social:repost` no longer scaffolds a RedNote folder. Where the text below still says `{rednote|instagram}` or
`slides/cover.html`, only the Instagram half applies.

Start only after weekend-essentials has passed Phase D on Instagram:

```bash
pnpm --filter @sg-today/scraper social:repost -- --date {friday} --theme weekend-essentials
```

It scaffolds `{saturday}/{rednote|instagram}/weekend-essentials/` WITHOUT copying any
image (owner, 2026-10-03): it copies only `_persist.json` / `_facts.json` /
`selection.json` and writes a pending `post.json` (same `events`, `repost_of`,
`_repost_pending: true`, title / text / tags cleared) whose `images` **reference the
Friday post's event images** (`../../../{friday}/{platform}/weekend-essentials/…`).
`social:reel` and `social:image-lint` follow those references (`repostFrames` in
`src/social/repost.ts`), so the Friday folder must stay on disk until the repeat's
reel is made and has passed the lints (Meta then fetches only the mp4). It never copies the cover, the caption,
`_render.json` or the reel, and refuses to overwrite a folder that already has a new
cover slide or caption (`--force`).

- `⚠ starts before the 09:00 slot + 1h lead` — the weekend window opens at Saturday 00:00, so a
  Saturday event before 10:00 (including a date-only listing stored at midnight) has
  started by the slot, or starts within an hour of it. Friday-evening events are `friday-night`'s, not this post's. Dropping its slide changes every
  other slide's printed `NN / TOTAL`, which a reference to Friday's pixels cannot fix,
  so that platform falls back to **copy mode** (the script says so): the event slides,
  slide HTML and `raw/` are copied, the designer drops the slide (and its `post.json`
  / `_persist.json` / `_facts.json` entries), renumbers and re-renders every event
  slide. `✗ under the floor` stops the repeat: report it, never pad.

One designer (Instagram) — the Friday designer via `SendMessage` if its session is
still alive (it knows the post), otherwise a fresh `sg-today-slide-designer`:

```
Saturday repeat of {platform}/weekend-essentials — publish {saturday} 09:00 SGT.
Post directory: apps/scraper/output/social/{saturday}/{platform}/weekend-essentials/,
scaffolded by social:repost from {friday}. The event slides are FINAL (audited on
Friday): do not touch them{, except: drop these events, which start before 10:00
Saturday, and renumber NN / TOTAL: …}.
Contract: .agents/skills/sg-today/_shared/direct-design.md.
It must read as a NEW post, not a copy of Friday's ({friday} folder):
1. Cover — a different cover template from Friday's ({friday cover_template}) and
   from every other Instagram post 1 day either side (social:variety-lint fails it), and
   different hero photos; a Saturday-morning angle (today / this weekend, never
   "Friday" or "tonight"). Kicker 周末精选 / Weekend Picks. Photos come from the
   Friday folder: `<img src="../../../../{friday}/{platform}/weekend-essentials/raw/event-N.jpg">`
   (no raw/ is copied; the renderer's broken-image check catches a wrong path). Write
   {rednote: slides/cover.html | instagram: slides/00-cover.html} and render ONLY it:
   `pnpm --filter @sg-today/scraper social:render-html -- output/social/{saturday}/{platform}/weekend-essentials --only {cover|00-cover}`
   (_render.json then lists only the cover — expected).
2. {instagram only: `pnpm --filter @sg-today/scraper social:reel -- --date {saturday}
   --platform instagram --theme weekend-essentials` — it plays the new cover, then the
   Friday frames from post.json `images`; a fresh audio bed is assigned; AUDIO
   MISSING is a failure.}
3. caption.md — a NEW title and body, not a reword of Friday's opening: lead with what
   is on today and tomorrow. Same limits ({rednote: /sg-today-rednote Step 5 |
   instagram: /sg-today-instagram Step 6, Instagram section only}).
4. post.json — fill title, text, tags, hook_style, cover_template; delete
   `_repost_pending`; keep events, images (the Friday references) and repost_of.
Return ≤ 150 words: cover template + one line, caption title + tags, anything unresolved.
```

Then gate and audit it like any post: `social:caption-lint` + `social:image-lint` +
`social:variety-lint` for `{saturday}`, and one `sg-today-slide-auditor`. Brief the auditor that
the event slides already passed on Friday and are the Friday files themselves (post.json
`images` reference them), so it judges the **cover, the caption and the reel's first
seconds** — and that the post reads as new against `{friday}`'s
cover and caption, with no Saturday-morning claim that is false (an event already
over, "tonight", a sold-out session).

## Verify and report

Every theme has: RN `cover.jpg` + `event-*.jpg` + `caption.md` (`## 标题` / `## 正文`) +
`post.json`; IG `reel/00-cover.jpg` + `reel/NN.jpg` (1080×1920) + `reel-{date}.mp4`
with aac + `caption.md` (`## Caption` / `## Hashtags`) + `post.json`. The Saturday repeat has IG `reel/00-cover.jpg` + `reel-{saturday}.mp4` with aac +
`caption.md` + `post.json` under `{saturday}/instagram/` (no RedNote repeat: `{saturday}/rednote/` holds only the ordinary weekend-essentials post), with every `post.json` `images` entry resolving into the Friday
folder (image-lint fails a missing one) and no `_repost_pending` left. Soft warnings: a `source_url` in ≥ 3 themes
on one platform (thin pool); RN↔IG overlap > 70% for a theme (persona separation).

Report per theme: RN and IG slide counts, audit rounds and verdict, `_facts.json`
counts, any floor / photo / skipped-Sunday limitation; the `translation` facts that
passed audit (add them to `VENUE_ZH` with a test); then next steps for the user —
`/sg-today-social-sync` (R2 push, required before IG scheduling — include the Saturday
date), watch the reels, then `/sg-today-ig-schedule` (eight slots — Friday 08:00 and
Saturday 09:00 included) and `/sg-today-social-publish {date} {theme}` per post (RedNote's
weekend-essentials at Saturday 09:00 included), and `/sg-today-fb-groups` for the week's
Facebook group posts.
Also report each post's variety plan as used: cover, how many of the 30 slide
templates the week used, and the RN title / body styles.

## Does not

Sync, schedule or publish; parallelise Phase A; run a single theme (use
`/sg-today-rednote` / `/sg-today-instagram`); generate `weekend-guide`; call
`pnpm generate:social` or `social:render-ps` (that is `/sg-today-weekly-batch-fixed`);
treat a designer's own review as the final gate.
