---
name: sg-today-instagram
description: PAUSED (owner, 2026-11-28) — Instagram is not generated; decline and point to /sg-today-rednote (and /sg-today-fb-groups for Facebook). When active it would: generate one Instagram vertical Reel for SG Today — selects events from Supabase, then the model designs every 1080×1920 frame itself as HTML (one template thumbnail per event as the composition reference), renders them with `social:render-html` into `reel/`, composes reel-{date}.mp4 with its audio bed, writes the English IG caption, and runs an independent audit + fix loop. Use for "make the IG reel", "instagram family post", "generate this week's reel", or any single-theme Instagram post (Facebook group posts are /sg-today-fb-groups). For the whole week use /sg-today-weekly-batch. The P×S code-library pipeline is /sg-today-instagram-fixed.
model: claude-opus-5-5
effort: medium
---

# SG Today — Instagram Reel (direct design)

## ⏸ PAUSED (owner, 2026-11-28)

Only RedNote and Facebook groups are generated. Do not make a reel, IG frames
or an Instagram caption; tell the user Instagram is paused and offer
`/sg-today-rednote` or `/sg-today-fb-groups`. To resume: the owner says so →
delete this section (and the notes in `/sg-today-weekly-batch` and
`/sg-today-ig-schedule`).

One post = `reel/00-cover.jpg` + one 1080×1920 frame per event, composed into
`reel-{date}.mp4`, plus its Instagram `caption.md` (Threads was dropped on 2026-10-01;
Facebook has been group posts since 2026-10-17 — `/sg-today-fb-groups`). **The model designs every
frame.** The contract is `../_shared/direct-design.md` — read it before Step 3.

Output: `apps/scraper/output/social/{date}/instagram/{theme}/`. `{date}` is the PUBLISH
date.

## Themes and counts

Themes as in `/sg-today-rednote` (`THEMES` in `src/social/types.ts`; default
`weekend-essentials`). `eventTarget(theme, "instagram")` = 14 (tech 6, friday-night
10) → 15 frames, a 29.0s reel; `eventFloor` = 9 (tech 6, friday-night 6). Never pad.

**Saturday repeat.** weekend-essentials also goes out again on **Saturday 09:00 SGT**
(Instagram only — owner's call 2026-10-03; RedNote dropped 2026-10-18 after
Xiaohongshu's account warning) from its own `{saturday}/` folder — same event slides,
new cover and caption. `/sg-today-weekly-batch` Phase E does it; for a
single-theme run, follow that Phase E after this post passes audit
(`pnpm social:repost -- --date {friday} --theme weekend-essentials`).

## Audience

Local Singaporeans 18–45, Malaysian / regional commuters, long-term expats. Drawn to:
hawker and food festivals, free outdoor / nature (NParks walks, Gardens by the Bay
free programmes), indie and English-language live music, community / civic events,
English workshops, family hands-on, heritage and national events, local sport and
fitness. Less drawn to: Chinese-only events, high-priced K-pop, touristy paid
attractions locals already know. `audience: "general"` — no Chinese-friendly bonus.
The RedNote and Instagram posts for the same theme should come out demonstrably
different.

## Workflow

### Step 1 — Select, Step 2 — Prep

```bash
cd apps/scraper
pnpm social:select -- --date {date} --platform instagram --theme {theme}
pnpm social:prep   -- output/social/{date}/instagram/{theme}
```

As in `/sg-today-rednote` Steps 1–2 (`/tmp/instagram-{theme}.json`, `_persist.json`,
`raw/`).

### Step 3 — Choose templates and order

`selection.json` per `direct-design.md` §1–2 — templates from `_persist.json`
`variety.template_pool`, each at most once, and the plan's cover (rotated across the
feed; `social:variety-lint` fails a cover the adjacent day has). Open the caption with
the plan's `hook_style` and record it in `post.json`. The frames are 9:16 — the whole frame
must be FILLED (`social:image-lint` fails a flat band ≥ 320px), so a landscape poster
needs a composition that gives the rest of the height real content, not a colour pad.

### Step 4 — Design and render the frames

File name = play position: `slides/00-cover.html`, `slides/01.html` … `slides/{NN}.html`
→ `reel/00-cover.jpg`, `reel/01.jpg` …. Dispatch one **`sg-today-slide-designer`** per
chunk of 4–5 frames in a single message (brief: post directory, platform
`instagram`, the positions it owns with their `_persist.json` event numbers and
templates, the kicker, the names used on the cover and caption). Designers sharing
the post dir render with `--only <their frames>`. Design the cover yourself meanwhile
(`--only 00-cover`).

After every designer has returned, run ONE full render (no `--only`) before the
audit — `_render.json` is overwritten by each run with only that run's frames.

```bash
pnpm social:render-html -- output/social/{date}/instagram/{theme}
```

Frames are English: title, `Sat 3 Oct · 7pm`, venue, price, 2–3 points,
`SG TODAY · {kicker}`, `NN / TOTAL`, `sgtoday.sg`.

### Step 5 — Compose the reel

```bash
pnpm social:reel -- --date {date} --platform instagram --theme {theme}
```

Uses every image in `reel/` verbatim in numeric order (2.4s per frame, 0.5s
crossfade) and mixes a Meta Sound Collection bed (least-played track wins). It exits
non-zero on `⚠️  AUDIO MISSING` — never ship a silent reel that should have a bed.
Verify `reel-{date}.mp4` is 1080×1920 with an `aac` stream.

A stale `reel/NN.jpg` still plays. To drop a frame: delete `slides/NN.html` AND
`reel/NN.jpg`, renumber the rest (files and `NN / TOTAL`), re-render, then re-run
`social:reel`.

### Step 6 — Captions

Budgets are hard (`../_shared/caption-limits.md`, `social:caption-lint` backstops):

- **Instagram** `caption.md`: `## Caption` **150–500 chars** + `## Hashtags` (≤ 20;
  `#SGToday` allowed). Only ~125 chars show before the fold — the hook carries it.
  **Do not list every event**: the reel does that; name 2–3 marquee picks as a teaser,
  one CTA, "link in bio". Rotate the hook style. Pool: `#SGToday #SingaporeEvents
  #ThingsToDoSG #SGWeekend #SingaporeLife #Singapore #ExploreSingapore #SGFree
  #FreeEventsSG #FreeThingsToDo #BudgetSingapore #SGMusic #SingaporeConcerts
  #LiveMusicSG #SGArts #SingaporeExhibitions #ArtSG #MuseumsSG #SGFood
  #SingaporeFood #FoodEventsSG #SGFamily #SingaporeKids #FamilyFunSG
  #ThingsToDoInSingapore #SingaporeTravel #VisitSingapore #WhatToDoSG
  #SGWeekendPlans #SingaporeLocal`. The hook names the theme in its
  `instagramTitleHint` (`THEMES`) plus count / date — never a frame drawn from the
  picks (`direct-design.md` §3).
- **No Facebook caption.** Facebook is per-group posts for the weekend, written by
  `/sg-today-fb-groups`; the old `facebook/{theme}/caption.md` (Page + Group post
  reusing this reel) is no longer written.

Headings are parsed downstream — use them verbatim.

### Step 7 — `post.json`

As in `/sg-today-rednote` Step 6, with `platform: "instagram"`,
`cover: "reel/00-cover.jpg"`, `images: ["reel/01.jpg", …]`,
`source_url` on every event.

### Step 8 — Gates, independent audit, modify

`social:caption-lint -- {date}`, `social:variety-lint -- {date}` and
`social:image-lint -- {date}` (canvas, dead band,
reel size + aac, counts), then one **`sg-today-slide-auditor`** over `reel/*.jpg` and
the three captions; route MUST-FIX per `direct-design.md` §6, re-render with `--only`,
**re-run `social:reel`** after any frame changes, re-audit what changed, until PASS.

### Step 9 — Report

Frame count, output path, per frame `template` + one line, `_facts.json` rows and their
audit, the reel's audio track, the three captions, any limitation.

## Does not

Schedule or publish (`/sg-today-ig-schedule` — IG publishes unattended, so the human
watches the reel first), sync to R2, call `pnpm generate:social`, use `social:render-ps`
(that is `/sg-today-instagram-fixed`), or generate AI images.
