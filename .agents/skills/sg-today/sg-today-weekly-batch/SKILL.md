---
name: sg-today-weekly-batch
description: Batch-generate SG Today social posts for the upcoming week — six cadence themes (next-week Sun → week-preview Mon → tech Tue → family Wed → live-music Thu → weekend-essentials Fri) × three platforms (Xiaohongshu carousel, Instagram reel, Facebook captions reusing the reel). Phase A selects all 12 RN/IG posts serially (cross-post dedup), Phase B dispatches one Opus designer per post that designs every slide itself as HTML from one template thumbnail per event and renders it with `social:render-html`, Phase C writes the Facebook captions, Phase D runs the lints and one independent Sonnet auditor per post, looping fixes back to the designer until every post passes. Each theme lands in its own publish-date directory. Run Friday evening to Sunday. Use for "generate next week's posts", "weekly batch", "下周的全部帖子", "all six themes", "rednote + IG + FB". Stops at drafts ready for review — never syncs, schedules or publishes. The P×S code-library batch is /sg-today-weekly-batch-fixed.
model: claude-opus-5-5
effort: medium
---

# SG Today — Weekly batch (direct design)

6 themes × 3 platforms = 18 `caption.md` + 6 RedNote carousels + 6 Instagram reels.
Slides are designed by the model per `../_shared/direct-design.md`; this file is the
orchestration. Everything about selection, dates and dedup is unchanged from the
`-fixed` batch and lives in committed, tested code — call it, never re-derive it.

## When, and which dates

`pnpm social:phase-a -- --dry-run` prints the batch's Sunday anchor and every publish
date (`resolveBatchAnchor` / `computePublishDates` in `src/social/phase-a.ts`).

| Run on (SGT) | Covers |
|---|---|
| Friday / Saturday | the coming Sun → the Fri after |
| Sunday up to 14:30 | today → Fri (today's `next-week` still makes 17:30) |
| Sunday after 14:30 | Mon → Fri — `next-week` is skipped; say so |
| Monday–Thursday | **refused** — relay the warning and stop; `--date <a Sunday>` only if the user asks |

Each theme writes to ITS OWN publish date:
`apps/scraper/output/social/{publish_date}/{rednote|instagram|facebook}/{theme}/`.
Never bundle the week under one folder — the publish skill walks dates.

## Step 0 — Plan

1. `pnpm social:phase-a -- --dry-run` → anchor + dates (+ any skip / refusal).
2. `--themes a,b` if the user named a subset (cadence order is kept; `weekend-guide`
   is not a batch theme — point to the single-theme skills).
3. If any target `caption.md` exists, list them and ask: skip existing / overwrite /
   cancel (default cancel). Never regenerate a post that is already scheduled.
4. Echo the 24 target directories before starting.

## Phase A — Select (main thread, serial)

```bash
cd apps/scraper && pnpm social:phase-a            # [--themes a,b] [--date <Sunday>] [--force]
```

Twelve jobs, strictly serial, so each placeholder `post.json` is on disk before the
next theme's `queryEvents` — that is what makes the −5 cross-post dedup penalty
(`loadRecentSelectedUrls`, publish date + 6 prior days, per platform) fire. It writes
`/tmp/{platform}-{theme}.json` (events with `price_fact`, `venue_zh`, enriched
`image_url`) and a `cover_template` per post, de-collided in feed order. Targets
17 RN / 14 IG (tech 6); floors 12 / 9 (tech 6). live-music first drops SISTIC events
whose `primary_genre` is not music, and stand-up (`live-music.ts`) — surface every `⚠ genre
unreadable, kept`. Every theme then drops full / sold-out / taken-down events from
the source page (`availability.ts`) — surface every `⚠ availability unreadable, kept`. Each post's `dateRange` is computed from its picks (`dateRangeOf`).
Surface every `⚠ UNDER FLOOR`; never pad. Read the `cover:` lines — if a proxy is
plainly wrong, edit `cover_template` in that `/tmp` file and say why.

Then prep all twelve (cheap, main thread):

```bash
pnpm social:prep -- output/social/{publish_date}/{platform}/{theme}     # per post
```

A `✗` (no usable photo) goes into that post's brief.

## Phase B — Design (12 parallel `sg-today-slide-designer` agents)

One **`sg-today-slide-designer`** per post, all in a single message. The agent
definition pins **`claude-opus-5-5` at effort `medium`** — the owner's choice
(2026-09-30) for design quality. The `-fixed` batch ran Sonnet because an Opus fan-out
hit the account session limit on 2026-07-12; if that happens, dispatch rednote first
and instagram as a second wave, and resume a stopped designer with `SendMessage`
rather than restarting it.

Kickers: next-week `下周预告` / `Next Week` · week-preview `本周看点` / `This Week` ·
tech `科技周` / `Tech Week` · family `亲子周末` / `Family` · live-music `现场音乐` /
`Live Music` · weekend-essentials `周末精选` / `Weekend Picks`.

Brief per post (adapt):

```
You are the designer for {platform}/{theme}, publish date {publish_date}.
Post directory: apps/scraper/output/social/{publish_date}/{platform}/{theme}/
_persist.json is AUTHORITATIVE (Phase A + prep done): design EVERY event in it; do
not re-query, re-rank, add or drop events. {prep ✗ lines, if any}
Contract: .agents/skills/sg-today/_shared/direct-design.md (read it first).

1. selection.json — one template per event + cover (starting from cover_template
   {cover_template}), carousel order chronological.
2. Slides — {rednote: slides/cover.html + slides/event-{n}.html, 1080×1440, Chinese |
   instagram: slides/00-cover.html + slides/NN.html by play position, 1080×1920,
   English}. Kicker: {kicker}. Render with
   `pnpm --filter @sg-today/scraper social:render-html -- <post dir>`; fix every error;
   read back every slide; iterate; finish with one full render (no --only).
   Headline: {rednoteTitleHint|instagramTitleHint} + count — never reframe from the picks.
3. {instagram only: `pnpm --filter @sg-today/scraper social:reel -- --date {publish_date}
   --platform instagram --theme {theme}`; an AUDIO MISSING exit is a failure.}
4. caption.md — {rednote: /sg-today-rednote Step 5 | instagram: /sg-today-instagram
   Step 6, Instagram section ONLY — Phase C writes Facebook}.
   Theme voice: {tech: practitioners, concrete about what you build or learn; a
   6-slide post is correct | live-music: going-out audience, lead with who plays and
   the room, price is a feature | otherwise: the platform persona}.
5. post.json — overwrite the placeholder (/sg-today-rednote Step 6 /
   /sg-today-instagram Step 7); images[] chronological; source_url on every event,
   `template` per event.
Return ≤ 250 words: per slide template + one line, _facts.json rows, caption title +
tags, anything unresolved.
```

## Phase C — Facebook captions (main thread)

For each theme, from the finished Instagram `caption.md` + `post.json`, write
`facebook/{theme}/caption.md` exactly as `/sg-today-instagram` Step 6 specifies
(hook 60–80 chars, Page + Group posts). No rendering — it reuses the Instagram reel.
Threads was dropped on 2026-10-01: write no `threads/` captions.

## Phase D — Gates, independent audit, modify

Per publish date (Sun … Fri):

```bash
pnpm social:caption-lint -- {publish_date}
pnpm social:image-lint   -- {publish_date}
```

Fix what they name first (canvas, dead bands, reel size + aac, counts vs `post.json`,
`source_url`, floors, caption lengths are computable — no auditor should spend a look
on them). Then one **`sg-today-slide-auditor`** per RN/IG post, all in one message.
The agent definition pins **`claude-sonnet-5-5` at effort `medium`** — the owner's
choice (2026-10-01): a side-by-side run on 2026-10-01 live-music found Sonnet audits
as sharp as Opus (rhythm, misread dates, wrong roles, overprinted type) while Opus
stays the designer
(brief: post directory, platform, the caption paths — for IG include the FB
caption). Its rubric is `direct-design.md` §6; weight **rhythm** heavily — at a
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
| Source page shows registration closed / sold out | should not happen for NLB / Eventbrite / NParks (`availability.ts` filters them in Phase A) — if one slips through, ADD the rule there + a test. Drop it AND backfill the slot (owner's call, 2026-10-02: don't ship under target just because the floor is met): rank the theme's remaining candidates with the same `queryEvents` + `availablePool` + `narrowCandidates`, skip any URL already used on that platform this week, append to `_persist.json` with the next free `n`, and send the designer the additions |

Re-audit only the posts whose pixels changed. Do not go on with an unresolved FAIL.

## Verify and report

Every theme has: RN `cover.jpg` + `event-*.jpg` + `caption.md` (`## 标题` / `## 正文`) +
`post.json`; IG `reel/00-cover.jpg` + `reel/NN.jpg` (1080×1920) + `reel-{date}.mp4`
with aac + `caption.md` (`## Caption` / `## Hashtags`) + `post.json`; FB `## Page post` +
`## Group post`. Soft warnings: a `source_url` in ≥ 3 themes
on one platform (thin pool); RN↔IG overlap > 70% for a theme (persona separation).

Report per theme: RN and IG slide counts, audit rounds and verdict, `_facts.json`
counts, any floor / photo / skipped-Sunday limitation; the `translation` facts that
passed audit (add them to `VENUE_ZH` with a test); then next steps for the user —
`/sg-today-social-sync` (R2 push, required before IG scheduling), watch the reels, then
`/sg-today-ig-schedule` and `/sg-today-social-publish {date} {theme}` per theme.

## Does not

Sync, schedule or publish; parallelise Phase A; run a single theme (use
`/sg-today-rednote` / `/sg-today-instagram`); generate `weekend-guide`; call
`pnpm generate:social` or `social:render-ps` (that is `/sg-today-weekly-batch-fixed`);
treat a designer's own review as the final gate.
