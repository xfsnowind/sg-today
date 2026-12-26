---
name: sg-today-weekly-batch-fixed
description: FIXED-TEMPLATE PIPELINE — kept for comparison; the default is /sg-today-weekly-batch. Use only when the user names this -fixed skill. Batch-generate SG Today social posts for the entire upcoming week — all SEVEN cadence themes (week-preview + tech + family + live-music + friday-night + weekend-essentials + next-week) × all FOUR platforms (Xiaohongshu + Instagram + Facebook + Threads). Uses a Phase A / Phase B / Phase C / Phase D architecture — Phase A picks events for all 14 (theme × RN/IG) posts SERIALLY in the main thread (so the −5 cross-post dedup penalty in `loadRecentSelectedUrls` fires correctly), then Phase B fans out 14 parallel sub-agents (one per post) to render slides + write captions, then Phase C writes 7 FB + 7 Threads captions in the main thread reusing IG image sets, then Phase D runs the mechanical gates (caption-lint + image-lint) and fans out 14 fresh INDEPENDENT auditors (one per RN/IG post, not the renderer) that view every rendered image and adversarially re-check the 6 axes + persona/tag rules — findings route by blast radius, one slide back to its renderer and anything shared to the main thread, until every post passes (renderer self-audits over-claim, so this independent pass is mandatory). Run it Friday evening or at the weekend: one batch covers the upcoming Sunday through the Friday after it, in feed order next-week (Sun) → week-preview (Mon) → tech (Tue) → family (Wed) → live-music (Thu) → friday-night (Fri 08:00) → weekend-essentials (Fri 17:30, on RedNote Sat 09:00), each written to its own publish-date directory (on Instagram the two Friday themes share the Friday folder) — NOT all under one folder. A Sunday run after 14:30 SGT skips that day's next-week; a Monday–Thursday run is refused with a warning. weekend-guide (Sat) is NOT part of the weekly cadence — ad-hoc only. Use whenever the user wants the full weekly social cadence in a single shot — phrases like "generate next week's posts", "do this week's social", "下周的全部帖子", "weekly batch", "all seven themes", "all four platforms", "rednote + IG + FB + Threads together". Stops at "drafts ready for review" — does NOT auto-sync to R2 or auto-publish.
---

# SG Today — Weekly Four-Platform × Seven-Theme Batch

> ⏸ **Instagram PAUSED (owner, 2026-11-28)** — run RedNote jobs only (`--platform rednote`); skip every Instagram step. See `/sg-today-weekly-batch`.

> ⚠ **Newer rules win over the text below.** This skill is kept for comparison only.
>
> - **RedNote carries no URL**, in no image, caption or PDF (owner, 2026-10-22, after a note was restricted). The P×S library prints `sgtoday.sg` on its slides and covers, and `social:render-ps` does not check for it. Do not publish a RedNote post rendered here; make it with `/sg-today-rednote`.
> - **No Threads captions** (dropped 2026-10-01) **and no per-theme Facebook captions** (replaced by `/sg-today-fb-groups`). Skip those steps.
> - **No 12-hour lead-time cut.** Phase A is the only place that drops events for time; see "lead time" in `../_shared/social-post-self-audit.md`.

One-shot wrapper that produces the entire weekly social cadence for **all four platforms × all seven themes** in a single invocation, following the strategy in `docs/marketing/strategy/overview.md` §2 Social Media Strategy.

**Total output per run:** 7 themes × 4 platforms = **28 caption.md files** + 7 RN image sets + 7 IG image sets (FB and Threads reuse IG images at publish time).

**`weekend-guide` (Sat) is not in the weekly cadence** — Friday's `weekend-essentials` already covers the weekend. It still exists in the code for ad-hoc use via `/sg-today-rednote-fixed <theme>` + `/sg-today-instagram-fixed <theme>`.

## When to run — Friday evening or the weekend

One batch covers **the upcoming Sunday through the Friday after it**, and `next-week` publishes **first**:

| You run it on | The batch covers | Notes |
|---|---|---|
| **Friday** (evening) | Sun (+2) → Fri (+7) | the normal case |
| **Saturday** | Sun (+1) → Fri (+6) | |
| **Sunday, up to 14:30 SGT** | Sun (today) → Fri (+5) | today's `next-week` still makes its 17:30 slot with the 3h lead the schedulers need |
| **Sunday, after 14:30 SGT** | Mon (+1) → Fri (+5) | today's `next-week` is **skipped** — too late to generate, review and arm for 17:30. The previous batch did not cover it either, so that Sunday simply has no post; say so in the report. |
| **Monday – Thursday** | — | **refused.** `social:phase-a` exits with `⚠ weekly-batch runs Friday evening to Sunday…`. Relay that warning to the user and stop. Only an explicit `--date <a Sunday>` overrides it — and only when the user asked for it. |

**Why `next-week` goes first.** Until 2026-09-26 the batch anchored on the next
Monday and put `next-week` LAST — it was generated nine days before it
published, so every event listed in that gap was missing from the post that is
supposed to preview the coming week. Anchoring on the Sunday means `next-week`
is picked the closest to its publish time of anything in the batch, and it
previews exactly the Mon–Sun the rest of the batch then covers day by day.

**Consequence for dedup:** `next-week` (Sun) and `week-preview` (Mon) now
preview the SAME week, and `week-preview` is selected second. Its −5 penalty
steers it away from what `next-week` already showed, so the two posts come out
complementary rather than duplicated — expect `week-preview` to reach deeper
into the pool.

**Architecture — four phases (A / B / C / D) + a final verify:**

```
Phase A  (main thread, serial)    Pick events for all 14 (theme × {RN, IG}) posts.
                                  Each iteration writes a placeholder post.json with
                                  source_url list so the NEXT theme's selection sees
                                  it via loadRecentSelectedUrls and applies −5 dedup.

Phase B  (14 parallel sub-agents) One sub-agent per (theme × platform). Each renders
                                  its slides + cover + writes caption.md + finalizes
                                  post.json + 6-axis self-audit. Sub-agents do NOT
                                  re-query Supabase — they read the pre-selected
                                  list from /tmp/{platform}-{theme}.json.

Phase C  (main thread, serial)    Write 7 facebook/{theme}/caption.md + 7
                                  threads/{theme}/caption.md by reading each IG
                                  caption + post.json. Pure text — no rendering.

Phase D  (mechanical gates,       caption-lint + image-lint FIRST; fix what they
          then 14 sub-agents)      name. Then one FRESH auditor per RN/IG post (NOT
                                  the renderer) views every rendered JPG and scores
                                  the 6 axes + persona/tag rules adversarially.
                                  Findings route by blast radius: one slide back to
                                  its renderer, anything shared to the main thread.
                                  Re-audit only what changed, until every post is
                                  PASS. The renderer's Phase B self-audit is
                                  necessary but NOT sufficient.

Verify   (main thread)            Check all 28 caption files + 14 image sets exist.
                                  Soft warnings: cross-theme URL overlap, RN↔IG
                                  persona separation.
```

**Why this split — the design rationale (DO NOT change without re-reading this).**

- *Why serial Phase A:* `loadRecentSelectedUrls` (in `apps/scraper/src/social/post-history.ts`) reads `apps/scraper/output/social/{date}/{platform}/{theme}/post.json` from the theme's publish date + 6 prior days. The −5 score penalty in `scoreEvent` only fires if those post.json files exist when `queryEvents` runs. If 14 sub-agents started selection in parallel, all 14 would see an empty dedup set → all 14 would reselect the same marquee event. Serial in the main thread guarantees each theme's post.json is on disk before the next theme picks.
- *Why parallel Phase B:* Once Phase A has locked the event list per post, slide rendering + caption writing have ZERO data dependency between posts. Each sub-agent does an independent ~15-25 min job (download 6-17 raw images, write the `_slides.json` plan, render it through `social:render-ps`, write caption.md, read back the flagged slides). 14 in parallel finishes in ~the same wall-clock as 1.
- *Why FB+Threads stay in the main thread:* They reuse IG's image set — no rendering work, just ~250 words of caption per platform per theme. 14 caption files of ~250 words each is light writing, faster in the main thread than dispatched.
- *Why a separate Phase D independent audit:* the Phase B renderer audits its OWN output (Step 5) — and self-audits over-claim (a renderer has motive to declare done). A fresh independent adversarial auditor that did not produce the image has none. The audit is mandatory, not optional — the run is NOT complete until every post passes an independent pass, not just its own.

**Output stops at "drafts ready for human review." This skill never calls `social:r2-push`, `/sg-today-ig-schedule` or `sg-today-social-publish`.** Sync, schedule and publish are deliberately separate so the user can watch every reel and read every caption first. Instagram publishes unattended, so scheduling is the last point a human sees a reel before it is public.

## Output Directories — by publish date, NOT release date

**Each theme writes to its own publish-date directory, matching the `overview.md` §2 weekly cadence.** This is what `sg-today-social-publish` expects when it walks the directory tree.

Given the Sunday anchor (see "Resolving the dates" below), the seven themes map to six publish-date directories, in feed order — on Instagram Friday holds two themes (08:00 and 17:30) and Saturday only the weekend-essentials repeat; on RedNote `weekend-essentials` publishes on the Saturday (`PLATFORM_DAY_OFFSET`):

| Theme | Publish weekday | Publish date (e.g. run Fri 2026-09-25 → anchor Sun 2026-09-27) | Directory |
|---|---|---|---|
| `next-week` | **Sun** | 2026-09-27 | `apps/scraper/output/social/2026-09-27/{platform}/next-week/` |
| `week-preview` | Mon | 2026-09-28 | `apps/scraper/output/social/2026-09-28/{platform}/week-preview/` |
| `tech` | Tue | 2026-09-29 | `apps/scraper/output/social/2026-09-29/{platform}/tech/` |
| `family` | Wed | 2026-09-30 | `apps/scraper/output/social/2026-09-30/{platform}/family/` |
| `live-music` | Thu | 2026-10-01 | `apps/scraper/output/social/2026-10-01/{platform}/live-music/` |
| `friday-night` | Fri 08:00 | 2026-10-02 | `apps/scraper/output/social/2026-10-02/{platform}/friday-night/` |
| `weekend-essentials` | Fri 17:30 (RedNote: Sat 09:00) | 2026-10-02 (RedNote: 2026-10-03) | `apps/scraper/output/social/2026-10-02/instagram/weekend-essentials/` (RedNote: `…/2026-10-03/rednote/weekend-essentials/`) |

**Common mistakes to avoid:**

- ❌ Writing all 7 themes under one folder (`2026-09-27/{platform}/{theme}/`). This breaks `sg-today-social-publish`'s date-walking convention.
- ❌ Anchoring family/weekend-essentials/etc. to today's date. Always anchor to the batch's Sunday + theme offset — `social:phase-a` computes it; never by hand.
- ❌ Putting `next-week` on the Sunday AFTER `weekend-essentials`. That was the old Monday-anchored layout; the batch's Sunday is the one BEFORE its Monday.
- ❌ Using the file's `date_range` field as the directory. The directory IS the publish date; `date_range` is what the post talks about (a future event window).

**Per-platform per-theme files written:**

| Platform | Files |
|---|---|
| Xiaohongshu (`rednote/`) | `cover.jpg`, `event-1.jpg` … `event-N.jpg`, `caption.md`, `post.json` — **1080×1440 carousel** |
| Instagram (`instagram/`) | `reel/00-cover.jpg`, `reel/01.jpg` … `reel/NN.jpg` (1080×1920 slides), `reel-{publish_date}.mp4` (with audio bed), `caption.md`, `post.json` — **reel-first, no 4:5 carousel** |
| Facebook (`facebook/`) | `caption.md` only (reuses IG's `reel/` slides + `reel-{publish_date}.mp4`; posted by hand — no publish automation) |
| Threads (`threads/`) | `caption.md` only (reuses IG's `reel/` images at publish time) |

**Platform format split:** RedNote is a **1080×1440 carousel**. Instagram + Facebook are **reel-first**: the IG renderer produces 1080×1920 slides in `reel/` and composes `reel-{publish_date}.mp4` (date-stamped, carrying a royalty-free Meta Sound Collection bed chosen per theme — see `apps/scraper/assets/audio/README.md`); FB reuses that IG reel set. RedNote and IG are selected and rendered independently in Phases A/B.

## Resolving the dates

Compute these once in Step 0 and pass them through every subsequent step. Use `Asia/Singapore` for all date math.

`resolveBatchAnchor(today, nowHHMM)` and `computePublishDates(anchor, platform)` in
`src/social/phase-a.ts` do this (unit-tested); `social:phase-a` calls them.
**Never compute these by hand.**

```
anchor        = the batch's Sunday (SGT)
                  Fri → today + 2     Sat → today + 1     Sun → today
                  Mon–Thu → refused (warning, exit 1) unless --date <a Sunday>
skip next-week  if today IS the anchor Sunday and it is past 14:30 SGT
publish_dates = {
  next-week:           anchor            // Sun — previews the Mon–Sun that follows
  week-preview:        anchor + 1 day    // Mon
  tech:                anchor + 2 days   // Tue
  family:              anchor + 3 days   // Wed
  live-music:          anchor + 4 days   // Thu
  friday-night:        anchor + 5 days   // Fri 08:00
  weekend-essentials:  anchor + 5 days   // Fri 17:30 — on rednote anchor + 6, Sat 09:00
}
```

| Run on (SGT) | anchor | next-week pub | week-preview pub | weekend-essentials pub (RedNote: +1 day) |
|---|---|---|---|---|
| Fri 2026-09-25 20:00 | 2026-09-27 | 2026-09-27 | 2026-09-28 | 2026-10-02 |
| Sat 2026-09-26 | 2026-09-27 | 2026-09-27 | 2026-09-28 | 2026-10-02 |
| Sun 2026-09-27 10:00 | 2026-09-27 | 2026-09-27 (today 17:30) | 2026-09-28 | 2026-10-02 |
| Sun 2026-09-27 21:00 | 2026-09-27 | **skipped** | 2026-09-28 | 2026-10-02 |
| Wed 2026-09-30 | — | refused | — | — |

**Each theme's selection uses its own publish_date as the releaseDate argument to `queryEvents`** — NOT the anchor. This is what keeps the dateFilter window aligned with what the reader sees ("future" relative to the day the post lands in their feed).

`next-week` published Sun needs the Mon–Sun that starts the next day (`dateFilter: "next-week"` resolves the Monday after its release date — which, for a Sunday, is tomorrow). `week-preview` published Mon needs events from Mon onwards. `tech` published Tue needs the rest of the calendar week (`dateFilter: "week"`, clamped to the release date). `family` published Wed needs events from Wed onwards. `live-music` published Thu needs next week's Mon–Sun (`dateFilter: "next-week"`) plus the shows whose tickets just went on sale (`isTicketNews`). `friday-night` published Fri 08:00 needs that evening (`dateFilter: "tonight"` = the release day 17:00 to midnight). `weekend-essentials` published Fri (RedNote: Sat) needs that weekend. Each theme's `queryEvents(THEMES[theme], max, audience, { releaseDate: publish_dates[theme], platform })` resolves this automatically — DO NOT pass the anchor as releaseDate for all 7 themes.

## Cross-theme event dedup — automatic via `loadRecentSelectedUrls`

`loadRecentSelectedUrls(publish_date, platform)` in `apps/scraper/src/social/post-history.ts` scans `apps/scraper/output/social/{YYYY-MM-DD}/{platform}/*/post.json` for `publish_date` AND the 6 prior calendar days, collects every `events[].source_url`, returns them as `Set<string>`. `queryEvents` passes the set to `scoreEvent` which applies `-5` for each match.

For weekly-batch the dedup chain works out as:

| Theme | Publish | Sees post.json from |
|---|---|---|
| next-week | Sun | (none from same batch — first to run; the 6-day window still catches the PREVIOUS batch's Mon–Fri) |
| week-preview | Mon | Sun ✓ — the same week, so this is the pair the penalty matters most for |
| tech | Tue | Sun + Mon ✓ |
| family | Wed | Sun + Mon + Tue ✓ |
| live-music | Thu | Sun + Mon + Tue + Wed ✓ |
| friday-night | Fri 08:00 | Sun + Mon + Tue + Wed + Thu ✓ |
| weekend-essentials | Fri 17:30 (RedNote: Sat 09:00) | Sun + Mon + Tue + Wed + Thu + Fri's friday-night ✓ |

`tech` and `live-music` are category-filtered, so in practice they overlap far
less with the "all"-category themes than those themes do with each other — but the
penalty still applies and still matters, because a marquee concert is exactly the
kind of event `week-preview` and `weekend-essentials` also want.

The 6-day window covers the whole cadence. **On Instagram, Friday is the one same-day pair** — `friday-night` and `weekend-essentials` share a directory, and `loadRecentSelectedUrls` scans the release date itself, so weekend-essentials still dedups against friday-night as long as Phase A runs them in that order (it does: `BATCH_THEMES`). Their windows do not overlap (Fri evening vs Sat–Sun), so the penalty rarely fires between them.

**Phase A's serial discipline is what makes this work.** If Phase A wrote next-week and week-preview in parallel, week-preview's `queryEvents` would scan its 6-day window before next-week's post.json existed → dedup empty → the same marquee on Sunday and again on Monday. Strict serial order in Phase A guarantees each theme's placeholder post.json (containing `events[].source_url`) is on disk before the next theme's selection runs.

## Workflow

### Step 0 — Resolve dates and sanity checks

1. **Resolve the anchor with `pnpm social:phase-a -- --dry-run`** — it prints the Sunday anchor and every publish date. Do not compute them yourself.
   - **Monday–Thursday:** it exits with `⚠ weekly-batch runs Friday evening to Sunday; today (…) is a …`. **Show that warning to the user and stop.** Do not add `--date` to get past it on your own — only when the user explicitly asks to run anyway.
   - **Sunday after 14:30 SGT:** it prints `· next-week skipped: …` and plans the six other themes. Tell the user today's Sunday slot will have no post.
2. **Apply `--date` override only if the user gave one.** It must be a **Sunday** (the anchor) and not in the past; the script rejects anything else.
3. **Resolve theme set.** Default = all 7 themes in canonical feed order (next-week → week-preview → tech → family → live-music → friday-night → weekend-essentials). If `--themes a,b,c` is given, filter the canonical order. Reject invalid names (`weekend-guide` is NOT valid here — it is not in the weekly cadence; point the user at the single-theme skills instead).
4. **Check for existing output.** For each `(platform, theme)` pair, check if `{publish_dates[theme]}/{platform}/{theme}/caption.md` already exists. (The first Friday after the 2026-09-26 switch hits this for `next-week`: the old Monday-anchored batch already produced — and scheduled — that Sunday's post. Skip it; do not regenerate a post that is already queued.) If any exist, list them and ask the user:
   - **Skip existing.** Run only themes where all 4 platforms are empty for that publish date.
   - **Overwrite all.** Delete the existing target directories and regenerate.
   - **Cancel.** Don't write anything.
   Default if the user shrugs: cancel.
5. **Echo the resolved plan.** Show the 28 target directories (7 themes × 4 platforms) with their dates so the user can confirm before kicking off. This skill writes a lot — a typo on `--date` would clobber a lot.

### Step 1 — Phase A: pick events for all 14 posts (serial, main thread)

For each platform in `[rednote, instagram]`, AND for each theme in canonical feed order:

**Event count has TWO numbers, both PER THEME, and they mean different things.** Read them from `src/social/types.ts`; never hardcode:

| Theme | `eventTarget` RN / IG | `eventFloor` RN / IG |
|---|---|---|
| `tech` | **6 / 6** | **6 / 6** |
| `friday-night` | **12 / 10** | 8 / 6 |
| every other theme | **17 / 14** | 12 / 9 |

- **`eventTarget(theme, platform)`** — what Phase A aims to fill.
- **`eventFloor(theme, platform)`** — the only number that makes a post *invalid*. `social:image-lint` FAILs below it and Phase D FAILs below it.

**These are EVENT counts; the shipped image count is one higher, because every post carries a cover:**

| Platform | events | images | note |
|---|---|---|---|
| rednote | 17 | `cover.jpg` + `event-1..17.jpg` = **18** | 18 is Xiaohongshu's hard per-note cap — an 18th event slide would be a 19th image and the composer rejects it |
| instagram | 14 | `reel/00-cover.jpg` + `01..14.jpg` = **15 frames** | reel runs **29.0s** (`15 × 2.4 − 14 × 0.5`); every audio bed is ≥57.8s so the track picker still has choices |

**Missing the target is normal; dropping under the floor is not.** Phase A takes as many as the pool supplies. A 13-slide IG post is valid output — it PASSES the lint, and the script prints it under `· N post(s) short of target (floor met, shipping)`. Only `⚠ UNDER FLOOR` is a problem. Do NOT pad either case: never split one event across two slides, never widen into filler to reach 17.

`tech` deliberately does NOT expand — target and floor are both 6. Its category pool is thin (roughly 5-14 usable per week), so a 17-wide ask only reaches the cluster-cap backfill and pads the post with generic digital-skills workshops. **A 6-slide tech post is correct output, not a failure.**

`queryEvents` is asked for `max * 3` candidates (so 51 for a 17-target RN post) precisely so the count survives the local filters (cancelled / networking / online / sold out) and the ≤2-per-cluster cap walk. `narrowCandidates` backfills past the cluster cap when that is the only way to reach the target. **At a 17 target the cap barely constrains** — real weeks cluster tighter than 16 clusters × 2, so the backfill branch fires on most posts. **Repetition, not shortfall, is therefore the failure mode to expect**, and Phase D's rhythm axis is what catches it: weight that check heavily.

Phase B renderers render every event in their `/tmp/{platform}-{theme}.json` and MUST NOT trim below the **floor**; if a renderer must drop a genuinely broken pick, it backfills to keep the count where it can.

**If even the floor cannot be met** (a dead week for `tech`, say), do NOT pad and do NOT silently ship short: surface it in the final report as a named limitation and let the user decide whether to skip that theme for the week.

Run the committed script:

```bash
cd apps/scraper

# See the plan without querying anything (dates + per-theme floors):
pnpm social:phase-a -- --dry-run

# Real run. Anchors on the batch's Sunday (Fri/Sat → the coming Sunday, Sun →
# today; Mon–Thu refused). --date overrides (must be a Sunday).
pnpm social:phase-a

# Partial retry:
pnpm social:phase-a -- --themes tech,live-music
```

| Flag | Effect |
|---|---|
| `--date YYYY-MM-DD` | Override the batch's Sunday anchor. Must be a Sunday and not in the past. Also the only way past the Mon–Thu refusal. |
| `--themes a,b` | Restrict to a subset; cadence order is preserved regardless of the order you type. |
| `--platform rednote\|instagram` | Restrict to one platform. |
| `--dry-run` | Print the resolved plan and exit. No queries, nothing written. |
| `--force` | Re-select even where a finished `caption.md` already exists (default is to skip those). |

The script derives its 14 jobs from `BATCH_THEMES` + `eventTarget()` in
`src/social/types.ts`, so **adding or removing a theme needs no change here** —
edit `types.ts` and the next run picks it up. Selection logic lives in
`src/social/phase-a.ts` and is unit-tested (`tests/social/phase-a.test.ts`);
`selectPost` in `src/social/phase-a-io.ts` runs it for one post, and the script is just the shell. It runs the jobs serially for the dedup reason
above, and prints an `⚠ UNDER FLOOR` line plus an end-of-run summary for any
post whose pool could not fill its floor — **surface those to the user; never
pad them.**

> **Never hand-roll a per-run `scripts/_phase-a-*.mjs` copy.** `scripts/_*` is
> gitignored wholesale, so a copy is invisible to `git status` and to the lint
> gate, and its hardcoded theme list and counts silently go stale — a run with
> the wrong cadence at the wrong counts looks like a successful run. Add or
> remove a theme in `types.ts`; the committed script picks it up.

**Phase A also resolves two fact classes into every `/tmp` event**, so the fourteen parallel renderers read one answer instead of deriving fourteen:

| Field | Shape | Renderer contract |
|---|---|---|
| `price_fact` | `{kind: "free" \| "paid" \| "unknown", text}` | print `text`; on `unknown` print `详情见官网` / "See Official Page". A free claim needs `price` AND `is_free` to agree — either alone is untrustworthy. |
| `venue_zh` | string | use verbatim on rednote. English left in place is correct output for an unlisted name; add missing names to `VENUE_ZH` with a test rather than translating by hand. |

**Outputs after Phase A (for a run with anchor = Sun 2026-09-27):**

```
/tmp/{rednote,instagram}-next-week.json
/tmp/{rednote,instagram}-week-preview.json
/tmp/{rednote,instagram}-tech.json
/tmp/{rednote,instagram}-family.json
/tmp/{rednote,instagram}-live-music.json
/tmp/{rednote,instagram}-friday-night.json
/tmp/{rednote,instagram}-weekend-essentials.json

output/social/2026-09-27/{rednote,instagram}/next-week/post.json           (placeholder)
output/social/2026-09-28/{rednote,instagram}/week-preview/post.json        (placeholder)
output/social/2026-09-29/{rednote,instagram}/tech/post.json                (placeholder)
output/social/2026-09-30/{rednote,instagram}/family/post.json              (placeholder)
output/social/2026-10-01/{rednote,instagram}/live-music/post.json          (placeholder)
output/social/2026-10-02/{rednote,instagram}/friday-night/post.json        (placeholder)
output/social/2026-10-02/instagram/weekend-essentials/post.json            (placeholder)
output/social/2026-10-03/rednote/weekend-essentials/post.json              (placeholder)
```

**Local cluster cap walk + filters that Phase A applies on top of the score.ts scoring:**

`narrowCandidates()` drops these BEFORE the cluster cap walk:
- `isCancelled(e)` — `^\[CANCELLED\]|cancelled` in title, or "is / has been / was cancelled" in the description
- `isNetworking(e)` — `BNI|business meeting|networking (meeting|hub|event)|virtual (career|job)` (RN persona doesn't read these)
- `isVietnameseOrOnline(e)` — `miễn phí|online.*conversation practice|🌎.*online`, or an explicit online format: `(Online)`, `[Virtual]`, `webinar`, NLB's `📍 N/A`, or prose in the description (these are not Singapore-physical)
- `isLearnLang(e)` — `learn mandarin|learn chinese|mandarin practice|...` (RN audience already speaks Mandarin; this is offensive promotion)
- `isSalesPitch(e)` — pitch/seminar listings whose subject is the sale, not the event
- `isTitleTooShort(e)` — a title too short to carry a slide
- `isNonSingapore(e)` — the VENUE names a place outside Singapore (`src/social/event-facts.ts`). Overseas resale listings arrive through SISTIC with their real venue. It matches on venue ONLY: a foreign act playing a Singapore room is exactly what `live-music` wants, so a title match would drop real events. An event with no venue yet is kept.

Then collapse same-activity-different-occurrence via `activityKey(e)` in
`src/social/phase-a.ts` — it normalises a title down to its activity by
stripping a leading `[bracket]` tag, an `(10/06)`-style occurrence suffix, a
numbered-series suffix (`(Session 2)`, `(Part 3)`, `(Day 2)`), a weekday
parenthetical, everything after a `|`, a trailing `— Singapore …`, and all
punctuation, then lowercasing and truncating. **Read the function, do not
reimplement it** — the rules accrete and a copy goes stale silently.

Then cluster cap walk (≤ 2 per cluster), with **backfill past the cap if that is the only way to reach the target** — a short post reads as broken, a third event from one cluster only reads as slightly repetitive. `narrowCandidates()` / `clusterOf()` in `src/social/phase-a.ts` implement all of this; the script calls them. Concrete clusters: `library-reading`, `wellness-movement`, `social-game`, `craft-workshop`, `music-live`, `food`, `outdoor-nature`, `tech`, `tour-walk`, `comedy`, `cinema`, `exhibition`, `religion`, `festival`, `sport`, `other`.

**The two category-filtered themes (`tech` Tue, `live-music` Thu) need extra care in Phase A.**

Both narrow the pool with `categoryFilter` before any scoring happens, so the usual "widen the date window" escape hatch is weaker for them:

- **`tech`** (`categoryFilter: "tech"`, `dateFilter: "week"`). The pool is dominated by AI/GenAI workshops, library MakeIT sessions and meetups. Two consequences: (1) the existing `isNetworking` filter drops a real slice of it (virtual career/networking hubs), so expect the post-filter count to fall well short of what the other themes reach — that is why both its target and its floor are 6; (2) the cluster cap does almost nothing, because nearly everything lands in one or two clusters. **Prefer variety of format** (hands-on workshop vs. talk vs. hackathon vs. meetup) over strict cluster arithmetic here, and prefer events at a named venue over a generic community-centre room.
- **`live-music`** (`categoryFilter: "music"`, `dateFilter: "next-week"`, `valueBias: "value"`). The pool is healthy (12–18 usable most weeks), but `music` mixes marquee concerts with community-band and music-appreciation listings. `scoreEvent` applies a **+2 `LIVE_MUSIC_KEYWORDS` bonus** (festival / fest / concert / party / live / gig / tour / night) ONLY for this theme, and `valueBias: "value"` already rewards ticket price and signature venues. Do NOT hard-filter on those keywords — a marquee show often has only the artist's name in the title. If the top of the ranking still reads as community-hall recitals, that is a signal to check the week rather than to loosen the filter.

**Assign a cover C-template per theme — Phase A's job, NOT the renderer's, and `social:phase-a` does it.** The cover template is a *run-level* decision: the parallel Phase B renderers can't see each other, so left to them they converge on one template. The script runs the catalog's signal-driven selector as code (`rankCoverTemplates` in `src/social/cover-signals.ts`) on proxies of the signals it can compute before any photo is downloaded (`src/social/cover-signals.ts`: one poster source = one look, key art = its own look; a marquee hero is key art or a music / festival / exhibition / cinema pick at the top; low appeal is under three photos or posters dominating with ≤ 3 looks; a count headline is ≥ 8 picks on a count theme), then **rotates it** per platform (`planVariety` in `src/social/variety.ts`: never an adjacent day's cover or the theme's last one, least recently used first) — and writes `cover_template` into `/tmp/{platform}-{theme}.json` and the placeholder `post.json`. Each job prints its line:

```
  cover: C07-swiss-color-block  (distinct 4, similar 2, hero no, ok photo appeal, no count headline; C06-photo-grid-stacked rotated out — used nearby)
```

Read those lines. The proxies cannot see a photo: if one is plainly wrong for a theme (the "posters" are in fact varied key art; the "hero" is a stock image), edit `cover_template` in that theme's `/tmp` file **with the reason in your report**, keeping the no-two-consecutive rule. Never leave the field unset, never hardcode one template for the run: every cover coming out the same is a Phase A miss, not an aesthetic choice.

### Step 2 — Phase B: dispatch 14 parallel sub-agents

Once Phase A is complete, fan out **one `Agent` call per (theme × platform)** in a **single message** (so they run concurrently) — `BATCH_THEMES × {rednote, instagram}`, i.e. **14** at the current seven themes. Count the jobs Phase A actually wrote to `/tmp/{platform}-{theme}.json` and dispatch exactly that many; a hardcoded number here silently skips posts and forces a second wave. **Every one of these `Agent` calls MUST set `model: "sonnet"`** (the Phase D auditors below too). Rendering is high-volume templated work; dispatching a full fan-out on the session's default Opus-class model can exhaust the account session limit mid-run, killing renderers before they write any output. Each sub-agent gets a self-contained brief:

**Sub-agent prompt template** (adapt platform + theme + publish_date + max + cover_template):

```
You are sub-agent **{platform}/{theme}** in an SG Today weekly-batch run. Produce the
complete {platform-name} `{theme}` post for publish date **{publish_date}** under
`apps/scraper/output/social/{publish_date}/{platform}/{theme}/`.

## Working directory
The repo root (run `git rev-parse --show-toplevel` if unsure). All pnpm/tsx from apps/scraper/.

## What's already done — DO NOT redo
Event list pre-selected, cluster-cap-walked, image-enriched, persisted to
`/tmp/{platform}-{theme}.json`. AUTHORITATIVE — do NOT re-query Supabase, do NOT
re-rank, do NOT drop/add events. **Render EVERY event in that file.** Phase A already applied the availability, cluster
and dedup filters and backfilled as far as the pool allowed, so the file IS the post.
Do NOT trim for lead-time, cluster, or image reasons. If one pick has a genuinely
unusable image, use a photo-light P×S combo rather than dropping the slide.
The file holds up to `eventTarget` (17 rednote / 14 instagram; tech 6; friday-night
12 / 10) and may legitimately hold fewer on a thin week — **never drop below
`eventFloor` (12 rednote / 9 instagram; tech 6; friday-night 8 / 6), which is what the lint and Phase D fail on.**

A placeholder post.json is already at output/social/{publish_date}/{platform}/{theme}/post.json.
OVERWRITE it with the final shape at Step 4.

## Read first
- .claude/skills/sg-today-{rednote,instagram}-fixed/SKILL.md
- .agents/skills/sg-today/legacy/_shared/single-image-templates.md
- .agents/skills/sg-today/legacy/_shared/social-post-self-audit.md

## Reference plan
- The `_slides.json` of any finished post under `apps/scraper/output/social/` shows the
  plan shape (rows + `cover` block). There is no per-post render script to copy: the
  drawing is the library's (`src/social/legacy/ps/`), and `scripts/_*` is gitignored wholesale.

**Platform output format (READ FIRST):**
- **rednote** → 1080×1440 **carousel**: render `cover.jpg` + `event-1.jpg` … `event-N.jpg` at 1080×1440. No reel.
- **instagram** → 1080×1920 **reel** (reel-first, NO 4:5 carousel): render the cover + every event slide at 1080×1920 into `reel/00-cover.jpg` + `reel/01.jpg` … `reel/NN.jpg`, then compose `reel-{publish_date}.mp4`. FB reuses this reel set — you do NOT render FB separately.

## Steps
1. Write scripts/_prep-{publish_date}-{platform}-{theme}.mjs: read /tmp/{platform}-{theme}.json,
   download images to output/.../raw/event-{i}.{ext}, normalize webp→jpg, write _persist.json,
   assertEventsAreFuture(events, "{publish_date}", "_prep-...").
2. Write output/social/{publish_date}/{platform}/{theme}/_slides.json — the slide plan
   (SKILL.md Step 2.D) — and render it:
   `pnpm --filter @sg-today/scraper social:render-ps -- output/social/{publish_date}/{platform}/{theme}`
   - `platform` sets the canvas and the files: rednote → 1080×1440 `event-{i}.jpg`;
     instagram → 1080×1920 `reel/{NN}.jpg`. The library scales its type and bands to the
     taller frame; you do not.
   - Per event: pick P×S per SKILL.md Step 2.A+2.B+2.C — the library's mechanical vetoes
     first (`incompatibleCombos()`, `comboSuits(slug, rawPhotoSize)`; the script refuses a
     pairing they refuse — three Instagram slides in one week carried `P11-left-right` on a
     landscape photo and all three failed), vary pairings across the carousel, write the row.
   - `title` in each row is the event's title EXACTLY as `_persist.json` has it — the
     script joins raw photo to row on it. `raw/` is in download order, `post.json` in
     publish order; on one family post they differed on 7 of 16 slides.
   - Mandatory content: up to three editorial bullets per slide from the event's own
     fields (≤ 30 characters each) — the library places them; a slide with none reads as
     a hero photo + title + schedule and stops.
   - The script writes every slide through `writeSlide`; a `✗` line is a re-pick or a copy
     fix in `_slides.json`, then `--only N`. Never edit a JPG by hand, never rasterise
     yourself, never write SVG for an event slide.
   - **`price_fact` and `venue_zh` are AUTHORITATIVE — never re-derive them.**
     Phase A resolved both and wrote them into `/tmp/{platform}-{theme}.json`.
     - `price_fact` is `{kind: "free" | "paid" | "unknown", text}`. Print `text`
       for `free` / `paid`. For **`unknown`** print `详情见官网` / "See Official
       Page" — `unknown` means the source's own `price` and `is_free` disagree or
       no amount is quoted. Do NOT read `price` or `is_free` directly and do NOT
       infer free from either alone.
     - `venue_zh` is the Chinese venue name for rednote. Use it verbatim. Where
       it still holds English, that is correct output — an unlisted place name
       stays in English. **Do not translate a venue by hand**; if a name is
       missing, add it to `VENUE_ZH` in `src/social/event-facts.ts` with a test.
   - **The poster image is NOT a source.** A time, host, cast list, employer or job title that
     is legible on the key art but absent from the event's scraped fields counts as invented —
     print 详情见官网 / "See Official Page" instead. Never lift a value off the artwork, and
     never look one up on the web.
   - {Chinese/English}-localised everything
   - {No #SGToday in chrome / #SGToday OK in chrome} ← depends on platform
      - The cover is a `cover` block in the same `_slides.json` (SKILL.md Step 2.F): `template`
     = the ASSIGNED **{cover_template}** from /tmp/{platform}-{theme}.json (Phase A chose it via
     the signal-driven selector — do NOT default to C02), two title lines, `dateRange`,
     3–5 `tags`, `countWord`, `issue`, `photoOrder` (hero first), and `listings` for C05.
     `social:render-ps -- <dir> --only cover` writes `cover.jpg` / `reel/00-cover.jpg` from
     the library's `C02–C07` through the same gate. No cover script.
      - `cover.dateRange`: the actual dateRange from /tmp/...json, in the platform's language.
3. **instagram only — compose the reel:** run
   `pnpm --filter @sg-today/scraper social:reel -- --date {publish_date} --platform instagram --theme {theme}`.
   Verify `reel-{publish_date}.mp4` is 1080×1920 **and carries its audio bed** (an aac
   stream). `social:reel` exits non-zero if a bed was expected and is missing — treat that
   as a failure, don't ship a silent reel. (rednote: skip.)
4. Write caption.md per skill's caption section (RN uses `## 标题`/`## 正文`, IG uses `## Caption`/`## Hashtags`)
5. OVERWRITE post.json per PostOutput shape. source_url MANDATORY on every event.
   (instagram: `cover: "reel/00-cover.jpg"`, `images: ["reel/01.jpg", …]`.)
6. Read back with the Read tool ONLY the slides that need eyes: every slide the render
   script marked with an advisory, the cover, and the slide with the longest title. Do NOT
   view every JPG here — Phase D's independent auditor views every one, and a renderer that
   also reads all of them doubles the run's image tokens (one measured week: 328 renderer
   reads on top of the auditors'). On what you read, verify the axes `lintSlide` does NOT
   decide — D (rhythm), E (salience), the role-specific font floors, whether text over a
   photo lands on a busy region, and whether a large axis-C **advisory** is a defect or
   intended negative space. Every slide must also be exactly its platform size
   (`social:image-lint` checks this mechanically). Fix + re-render until all pass. (This
   self-audit is necessary but NOT the final gate — Phase D runs a fresh independent
   auditor over your output; be honest here so Phase D finds nothing.)
   **You do NOT have discretion to pass a measured breach.** The axis-C threshold is
   1/6 of the canvas height (240px on rednote, 320px on instagram). If you measure a
   band over it, fix it — do not report it as "borderline", "acceptable", or "reads as
   intentional whitespace". If you genuinely cannot close it without inventing copy,
   say so explicitly as an unresolved FAIL and explain what blocked you; that is a
   legitimate outcome, silently reclassifying it is not.
   **Close bands by redistributing content that already exists** — grow the photo,
   enlarge type and leading, add a low-opacity index/kicker watermark. Never invent
   factual claims; every line must trace to the event's own fields in
   /tmp/{platform}-{theme}.json.
7. Return ≤ 250 words: output path, per-slide P×S, cover subtitle, caption title + tags,
   1-line per axis pass/fail, any re-renders + why.

## Constraints
- Audience persona: {RN CN persona | IG general persona}
- **Theme voice** (on top of the platform persona):
  - `tech` — practitioners and curious beginners. Concrete about what you will
    actually build or learn; no breathless "AI revolution" framing. A 6-slide
    post is expected here, not a shortfall.
  - `live-music` — going-out audience. Lead with who is playing and the room;
    ticket price is a feature, not an apology (this theme runs valueBias "value").
  - `friday-night` — after-work audience planning tonight at 8 a.m. Lead with the
    start time and what you would actually do there; "tonight" is correct here.
    A 12-slide RN / 10-slide IG post is the target, not a shortfall.
- **Caption length is a HARD budget — write TO it, do not fix it afterwards:**
  - **rednote**: `## 标题` first line **≤ 20 chars STRICT** (emoji count — a
    leading emoji costs 1-2 of the 20 and adds nothing searchable);
    `## 正文` **600–800 chars**.

    ⚠️ **At 17 events the per-event line must be ~30 chars.** A comfortable
    43-char line at 12 events becomes ~730 chars of list at 17 and blows the
    800 ceiling — past 900 XHS starts dropping `\n` during paste. Budget:

    | | per-event line | list total | surrounding prose |
    |---|---|---|---|
    | at 17 events | **~30 chars** | ~510 | **90–290** |

    Get the chars by dropping the **bilingual title duplication** (pick one
    name — "Police Pals 警察小伙伴" → "Police Pals") and using compact times
    (`周四 下午4:00` → `周四16:00`). Do NOT get them by dropping the venue: for
    RN the venue is often the hook (图书馆遛娃, 滨海湾…). Keep all 17 enumerated —
    the slides and the list should agree.
  - **instagram**: `## Caption` body **150–500 chars**. Instagram allows 2200 but
    500 is a deliberate editorial cap. **Do NOT enumerate all 14 events** — at
    ~132 chars per event line that alone is ~1850 chars. The reel's 15 frames
    carry the list; the caption earns the watch. Name 2-3 marquee picks as a
    teaser. Hook + 2-3 teasers + CTA lands ~350-450 naturally. The cap is not a
    function of slide count — it does not move when the slide target does.
  - Full table + why each number: `.agents/skills/sg-today/_shared/caption-limits.md`.
  - The Phase-D linter is the BACKSTOP. Overrunning it costs a whole re-render
    cycle, so count as you draft.
- ≤ 10 tags on RN, NEVER #SGToday on RN. ≤ 20 hashtags on IG, #SGToday OK.
- Hero copy MUST NOT claim "免费"/"0元"/"$0" per overview.md §2 (medium-level signal only)
- Use Asia/Singapore for date math.

The other sub-agents of this fan-out are running in parallel.
```

Dispatch the whole fan-out in a single message, each with `model: "sonnet"`. Each runs in the background; the harness notifies as each completes.

### Step 3 — Phase C: write FB + Threads captions (main thread, serial)

After ALL 14 sub-agents complete (or as IG sub-agents complete — FB/Threads only need IG output, not RN), for each theme:

**Budgets for this phase (write TO them, don't fix after):** FB hook **60–80 chars
exactly**; Threads main post **≤ 500 chars** and **each `Variant N` ≤ 500
independently** (Threads caps per POST, and every variant becomes its own post —
past 500 it silently disables "Add to thread" and the publish skill cannot chain
the replies). Full table: `.agents/skills/sg-today/_shared/caption-limits.md`.

1. Read `output/social/{publish_dates[theme]}/instagram/{theme}/caption.md` + `post.json`.
2. Write `output/social/{publish_dates[theme]}/facebook/{theme}/caption.md`:
   ```
   ## Page post
   **Body (Page post):**
   {Hook 60-80 chars — HARD: this is what shows above the fold. Count it.}
   {Body 2-4 sentences, lead with free/family/marquee}
   🆓 Free this week
   • ...
   🎤 Stage shows / 🎨 Hands-on / 🌳 Outdoor
   • ...
   Full details → https://sgtoday.sg/events/{date-filter}?utm_source=facebook&utm_medium=page&utm_campaign={theme}
   {Engagement prompt}

   ## Group post
   **Body (Group post):**
   {Softer "quick share" reframe, same events, ~150-250 words}   <!-- differ from Page post: FB groups enforce no-spam -->
   {URL with utm_medium=group}
   ```
3. Write `output/social/{publish_dates[theme]}/threads/{theme}/caption.md`:
   ```
   ## Threads post
   **Main thread:**            <!-- whole main post ≤ 500 chars HARD -->
   {Hook, conversational}
   {1-3 bullet paragraphs}
   Full list → sgtoday.sg/events/{filter}?utm_source=threads&utm_medium=post

   ## Reply-bait variants
   **Variant A (curiosity):**
   {A/B/C/D choice framing, encourage replies}

   **Variant B (practical):**
   {"If you need a {scenario} plan" framing with 2-3 events}
   ```

Tone rules (from `overview.md` §2):
- FB: SG parent + expat group audience. No emoji-heavy opener. Lead with value. Native link post.
- Threads: conversational, NOT marketing copy. Variant A is structured for reply traffic.

### Step 4 — Phase D: independent visual audit (MANDATORY)

**Run the two mechanical gates FIRST, fix everything they name, and only then dispatch auditors.**

Phase B wrote every slide through `writeSlide`, whose `lintSlide` pass already settled
axes A, B, F and the full-width band case from placement, so tell each auditor to spend its pass on what only eyes can judge — D, E,
traceability, persona and tag rules — rather than re-measuring arithmetic. **Give it the
axis-C advisory figures as a reading order**: across 23 shipped slides the two that three
fix rounds could not close ranked #1 and #3 by largest-unplaced-area, and #2 was a real
defect the audit had missed. Opening the biggest ones first beats treating seventeen
slides as equally suspect.

```bash
cd apps/scraper
pnpm social:caption-lint -- {publish_date}     # once per publish date (Sun … Fri, RedNote also Sat)
pnpm social:image-lint   -- {publish_date}
pnpm social:check-combos -- {publish_date}
```

Both exit non-zero and name the file, the measured value and the bound. Canvas
size, the axis-C dead band (covers included), reel size + aac stream, slide
count vs `post.json`, `source_url` presence, the `eventFloor()` count, and every
caption length are **computable facts**. Dispatching fourteen auditors to look for
them costs a full image read per post per round, and the scan is both cheaper
and more accurate. Gates green → auditors spend their round on what only eyes
can judge: rhythm, salience, collisions, invented copy.

Then the auditors. The Phase B renderer audited its OWN output and will report "all axes pass." Trust nothing — **dispatch a fresh, independent auditor per RN/IG post** (one per image set) and let it look at the actual pixels. Self-audits over-claim; this pass is what makes the run trustworthy.

Fan out one `Agent` call per RN/IG post in a **single message** (concurrent) — the same count as Phase B, **each with `model: "sonnet"`** (same session-limit rationale). Each auditor:

```
You are an INDEPENDENT, adversarial visual auditor for ONE SG Today post. You did NOT
render these images — your job is to catch what the renderer's self-audit over-claimed.
Be skeptical; default to FAIL on genuine doubt for collisions and legibility.

## Post under audit
apps/scraper/output/social/{publish_date}/{platform}/{theme}/
Expected — rednote: cover.jpg + event-1..N.jpg + caption.md + post.json (1080×1440 carousel).
Expected — instagram: reel/00-cover.jpg + reel/01..NN.jpg + reel-{publish_date}.mp4 + caption.md + post.json
(1080×1920 reel; NO top-level cover.jpg/event-*.jpg).

## Read first
- .agents/skills/sg-today/legacy/_shared/social-post-self-audit.md (the 6-axis rubric A–F + pre-flight)

## Do
1. Read-VIEW EVERY image at full res (rednote: cover.jpg + event-*.jpg; instagram: reel/*.jpg).
   Trust pixels, not filenames. Verify each is exactly its platform size (rednote 1080×1440,
   instagram 1080×1920); instagram: confirm reel-{publish_date}.mp4 exists at 1080×1920 WITH an aac audio stream.
2. Per image score 6 axes: A font (schedule ≥40px, no clip, no tofu/CJK-glyph loss),
   B collisions (B.1 text bbox ≠ photo bbox; no double-stamp of a poster's burned-in title),
   C dead space (no band ≥ ~1/6 height — on instagram the 9:16 frame must be FILLED,
   no empty colour bands top/bottom), D rhythm, E salience (title largest, ONE sgtoday.sg
   CTA), F line-height ≥1.4×. Flag any cropped/sliced source poster (event slides = "meet").
3. Caption rules: {RN: all Chinese, ## 标题+## 正文, ≤10 tags, NEVER #SGToday |
   IG: English, ## Caption+## Hashtags, ≤20 tags, #SGToday OK}; hero/hook MUST NOT
   headline 免费/0元/$0/"free". Verify weekday matches the date.
   **Do NOT count characters, canvas sizes, dead bands, slide counts or
   `source_url` presence** — `social:caption-lint` and `social:image-lint`
   already ran green on this post before you were dispatched, and they measure
   those exactly. Spend your round on what only eyes can judge: collisions,
   salience, rhythm, cropped sources, and copy that is not in the data.
4. Count integrity: image count = caption numbered items = cover/title count; no duplicate
   event across two slides padding the count. **FAIL only below `eventFloor(theme,
   platform)` in `src/social/types.ts` — `tech` 6 on both platforms, `friday-night`
   8 / 6, every other theme 12 (rednote) / 9 (instagram). Do NOT FAIL a post for missing `eventTarget`
   (17 / 14):** that is a thin-pool week, not a defect, and the Phase A log already
   reported it under `· short of target`. A 6-slide tech post and a 13-slide IG post are
   both correct output. What DOES fail here is padding — a duplicated event, one event
   split across two slides, or filler added to reach 17.

   **Repetition is the thing to check hardest.** At a 17-wide target the ≤2-per-cluster cap
   almost always ends up relaxed by `narrowCandidates`' backfill, so three-plus events
   from one cluster is now common. That is accepted at selection time, but it lands on
   Axis D (rhythm): four consecutive library storytimes reads as a broken post even
   though every count check passes. Weight Axis D heavily and call
   out runs of same-cluster slides so the renderer can re-order them apart.
   **Lead-time — note it, do NOT raise it as a MUST-FIX.** There is deliberately **no per-event
   lead-time filter in `src/social/`** except the 1 h after a Saturday 09:00 slot (`SLOT_LEAD_MS`); the other lead-time concept in code is at the
   batch level (`resolveBatchAnchor` refuses a Mon–Thu run and drops a Sunday's `next-week`
   after 14:30). Meanwhile
   `week-preview`/`tech`/`family`/`friday-night` publish at **08:00 on the day they open**, so a
   same-day pick is structural to those themes, and the count floor is hard — dropping a pick
   would ship short, which is the worse defect. Report a sub-12h pick in one line as a known
   limitation and move on — it is NOT a MUST-FIX.
5. post.json: every event has non-empty source_url; count matches images.
6. **Axis A type-size table — score EVERY row, on EVERY slide, including the cover.** Check the
   whole table, not just "schedule ≥40px, no clipping". The table in
   `_shared/social-post-self-audit.md` is specified at a 1200-wide canvas; at the production
   1080 canvas the CJK hero-title floor is **72px at weight ≥800** and the schedule must clear
   **40px absolute AND ≥60% of the title's font-size**. Where the renderer derives the schedule
   from the title, **confirm the derived value actually reaches a `<text font-size>`** — a
   derivation computed into an unused variable leaves a hardcoded size on the slide.
7. **Measure the cover** for the axis-C band exactly as rigorously as an event slide. Scanning
   only event slides and recording "cover: clean" is the standing failure of this axis.
8. **Repeated-device count is a grep, not an impression.** Enumerate each candidate chrome atom
   (kicker, schedule pill, footer CTA, fact card, eyebrow heading) across the post's renderers,
   count the hits, and cross-check the pixels. No device on **≥3 slides**. Report the counted
   number, not an estimate — an impression under-counts.
9. **Traceability.** Confirm every printed line traces to that event's own scraped fields.
   **The poster image is not a source** — a time, host, cast list, employer or job title legible
   on the artwork but absent from the fields counts as invented, and must be replaced with
   详情见官网 / "See Official Page". Check `caption.md` and `post.json` too; the same string is
   usually in all three, and a restructure can carry it forward.

## Return (≤350 words)
- Overall PASS / FAIL.
- Per-image one line — only list FAILs with the concrete defect; else "event-N: clean".
- Caption verdict + any rule breach.
- MUST-FIX numbered list (file + slide + exact fix). Empty if none.
Specific + honest; don't invent issues.
```

**Resolution loop.** Collect every verdict, then **sort the findings by blast radius before dispatching anything**:

| Finding shape | Who fixes it |
|---|---|
| One slide in one post | **SendMessage** the original renderer (keeps its context) |
| The same defect in ≥3 posts, or any change to a shared module / constant / call signature | **The main thread, directly.** One edit, then re-render the affected posts. |
| A measurement or contrast rule | The shared module (`text-metrics.ts` / `render-kit.ts` / `contrast.ts`) + a test — never twelve copies |
| A data fact (price, venue name, non-SG venue) | `src/social/event-facts.ts` + a test, then re-run Phase A for the affected posts |

**Never dispatch a sub-agent to change a constant or add an argument.** An agent
pays its whole context load for a one-line edit, and dispatching a cross-cutting
sweep per renderer multiplies one finding into twelve dispatches plus twelve
re-audits. Make the shared edit in the main thread, then re-render.

Re-audit ONLY the posts whose pixels actually changed. Repeat until every post is independently PASS. Selection-level findings (cluster-cap breach, duplicate event, off-persona lead) that can't be fixed by re-rendering go back to Phase A logic or are surfaced to the user as a known limitation — never silently shipped. Do NOT proceed to Step 5 with an unresolved FAIL.

### Step 5 — Verification + report

Verify all 28 caption files + 14 image sets:

| Per theme | Required files |
|---|---|
| RN | `cover.jpg`, ≥1 `event-*.jpg`, non-empty `caption.md` with `## 标题`+`## 正文`, valid JSON `post.json` |
| IG | `reel/00-cover.jpg`, ≥1 `reel/NN.jpg` (all 1080×1920), `reel-{publish_date}.mp4` (1080×1920, with aac audio bed), non-empty `caption.md` with `## Caption`+`## Hashtags`, valid JSON `post.json` |
| FB | non-empty `caption.md` with `## Page post`+`## Group post` |
| Threads | non-empty `caption.md` with `## Threads post`+`## Reply-bait variants` |

Two soft cross-checks (warn, don't block):

1. **Cross-theme URL overlap per platform.** Collect `events[].source_url` from all 7 RN `post.json` files; if any URL appears in ≥ 3 themes, warn — the −5 dedup penalty was overridden by an unusually strong marquee repeatedly, usually a thin-pool signal. Same check for IG.
2. **RN ↔ IG persona separation per theme.** For each theme, compare RN's and IG's event sets. If they share > 70% of `source_url` values, warn — RN's CN persona and IG's general persona should produce different rankings; high overlap means the event pool that week is so narrow that persona signal can't differentiate. Soft fail.

**Report:**

```
✅ Weekly batch complete — batch {Sun} → {Fri} (anchor Sun {ANCHOR})

📁 Generated (7 themes × 4 platforms = 28 directories; 6 × 4 when a late Sunday run skipped next-week):
  next-week           ({Sun date}):  RN {N} slides · IG {M} slides · FB caption · Threads caption
  week-preview        ({Mon date}):  RN {N} slides · IG {M} slides · FB caption · Threads caption
  tech                ({Tue date}):  RN {N} slides · IG {M} slides · FB caption · Threads caption
  family              ({Wed date}):  RN {N} slides · IG {M} slides · FB caption · Threads caption
  live-music          ({Thu date}):  RN {N} slides · IG {M} slides · FB caption · Threads caption
  friday-night        ({Fri date}):  RN {N} slides · IG {M} slides · FB caption · Threads caption
  weekend-essentials  ({Fri date}):  RN {N} slides · IG {M} slides · FB caption · Threads caption

🔍 Independent audit (Phase D): {X}/14 posts PASS on first pass; {Y} re-rendered after FAIL.
  Per-post verdict line + any unresolved selection-level limitation surfaced here.

⚠️  Soft warnings (if any):
  ...

📝 Review checklist:
  1. **Run the caption linter — this is a GATE, not advice.**

     ```bash
     pnpm --filter @sg-today/scraper social:caption-lint
     ```

     Exits non-zero on any violation and names the file, the measured value and
     the bound. **Any violation is a FAIL: rewrite that caption and re-run until
     clean.** Do NOT report the batch as ready while it exits non-zero. Limits and
     the reasoning behind each number: `.agents/skills/sg-today/_shared/caption-limits.md`.

     It is a gate rather than a checklist item because Phase D scores six
     *visual* axes and never counts a character, and hand-checking 16 caption
     files per run does not hold.

    2. **Run the image linter — also a GATE, not advice.**

     ```bash
     pnpm --filter @sg-today/scraper social:image-lint
     pnpm --filter @sg-today/scraper social:check-combos -- {publish_date}   # per publish date
     ```

     `social:check-combos` re-checks every slide's `P|S` pick against its raw
     photo with the library's own verdicts (`incompatibleCombos`, `comboSuits`):
     a pairing the geometry refuses, `P11-left-right` on a landscape source, or a
     photo-less event on a style that cannot carry it typographically. Each is a
     re-pick for that renderer, not an audit note.

     Mechanically checks every rendered slide: exact canvas size, the axis-C dead
     band against the 1/6-height ceiling (**covers included**), reel size and the
     presence of an aac audio stream, stray top-level `cover.jpg`/`event-*.jpg`
     in a reel-first IG post, slide count vs `post.json`, `source_url` on every
     event, and the per-theme count floor via `eventFloor()` (the FLOOR, not
     `eventTarget` — a post short of target still passes). Exits non-zero and
     names the file, the measured value and the bound.

     A pixel-row scan is a computable fact, so it is a gate rather than an audit
     item: visual auditors skip covers, disagree with each other on the same band,
     and pass posts that measure over the ceiling. Logic: `src/social/image-lint.ts`.

     It does NOT check font sizes — the Axis A type-size table is invisible from
     pixels alone. That axis stays an auditor check until renderers record
     `title_px` / `sched_px` per event in `post.json`.

  3. **Verify every IG reel actually carries its audio bed.** `social:reel` exits
     non-zero and logs `❌ Audio bed missing on a reel that should have one.` when
     a bed was expected but absent (unreadable manifest, ffmpeg failure). Treat that
     as a FAIL — re-run the reel, do not report the batch ready with a silent IG
     reel. Deliberate silence (`--silent`, or rednote) exits 0. Quick check:

     ```bash
     for f in apps/scraper/output/social/*/instagram/*/reel-*.mp4; do
       ffprobe -v error -select_streams a -show_entries stream=codec_name \
         -of csv=p=0 "$f" | grep -q aac || echo "NO AUDIO: $f"
     done
     ```

  4. Verify RN is Chinese, IG/FB/Threads English
  5. Verify FB Group post is rewritten enough vs Page post (FB groups have strict no-spam)
  6. Verify Threads main thread sounds conversational

🚀 Next steps when ready:
  # 1. Push assets to R2 — REQUIRED before scheduling IG: Meta fetches the
  #    video from a public URL, so a reel that exists only on this laptop
  #    cannot be published.
  pnpm --filter @sg-today/scraper social:r2-push -- --date {Sun}    # next-week assets — first slot, push first
  pnpm --filter @sg-today/scraper social:r2-push -- --date {Mon}    # week-preview assets
  pnpm --filter @sg-today/scraper social:r2-push -- --date {Tue}    # tech assets
  pnpm --filter @sg-today/scraper social:r2-push -- --date {Wed}    # family assets
  pnpm --filter @sg-today/scraper social:r2-push -- --date {Thu}    # live-music assets
  pnpm --filter @sg-today/scraper social:r2-push -- --date {Fri}    # friday-night + IG weekend-essentials assets
  pnpm --filter @sg-today/scraper social:r2-push -- --date {Sat}    # RedNote weekend-essentials assets

  # 2. Watch the seven reels yourself, then schedule them. IG publishes
  #    UNATTENDED at its slot, so this is the last human gate.
  /sg-today-ig-schedule                                             # all seven IG reels

  # 3. The other platforms stay manual (CDP composer, stops before Share).
  /sg-today-social-publish {Sun date} next-week                     # RedNote only (FB / Threads: manual)
  /sg-today-social-publish {Mon date} week-preview
  ...etc per theme
```

## Optional flags

| Flag | Effect |
|---|---|
| `--date YYYY-MM-DD` | Override the batch's Sunday anchor. Must be a Sunday, not in the past. publish_dates derive from it. The only way past the Mon–Thu refusal — use it only when the user asks. |
| `--themes a,b,c` | Restrict to a subset of {next-week, week-preview, tech, family, live-music, friday-night, weekend-essentials}. Phase A still iterates in canonical order; this flag drops names. Useful for partial retries. |
| `--platform rednote\|instagram` | Restrict to one platform. |
| `--dry-run` | Print the resolved plan and exit. No queries, nothing written. |
| `--force` | Re-select even where a finished `caption.md` already exists (default is to skip those). |

These are the flags `pnpm social:phase-a` parses; there are no others.

**No single-theme positional arg.** This skill is `weekly-batch` — name commits to batch semantics. For single-theme, use `/sg-today-rednote-fixed <theme>` + `/sg-today-instagram-fixed <theme>` directly.

## Failure modes

| Failure | Where | What to do |
|---|---|---|
| `loadRecentSelectedUrls` returns empty for a non-first theme | Phase A | Means the previous theme's placeholder post.json wasn't written. Check that the previous job actually completed and wrote `output/social/{prev_pub_date}/{platform}/{prev_theme}/post.json`. |
| Sub-agent runs `queryEvents` itself instead of reading /tmp file | Phase B | Sub-agent prompt didn't make AUTHORITATIVE clear enough. Re-dispatch with stronger framing. |
| Two sub-agents pick the same marquee | Phase B output | Phase A dedup failed — usually because its jobs did not run strictly serially. Re-run Phase A serially. |
| FB Group post reads as copy-paste of Page post | Phase C | Rewrite that theme's FB caption. FB groups have explicit "no-spam" rules. |
| Cross-theme URL appears in ≥ 3 themes | Verify | Thin pool. Acceptable for the weakest week of a month. Don't auto-fix. |
| RN↔IG overlap > 70% for a theme | Verify | Persona separation failed. Usually pool-thinness; sometimes a bug in `audience: "cn"` vs `audience: "general"`. Inspect events; rarely require manual intervention. |
| Renderer self-audit said PASS but Phase D auditor finds FAIL | Phase D | Expected — self-audits over-claim. Trust the independent auditor, then route the finding by blast radius per the resolution loop. |
| Auditor flags a selection-level defect (cluster-cap breach, duplicate event, off-persona lead) | Phase D | Not fixable by re-render — it's a Phase A pick. Either fix the Phase A filter/cluster logic and re-run Phase A for that post, or surface it to the user as a known limitation. Never silently ship. |

## What this skill explicitly does NOT do

- **Does not call `pnpm generate:social`.** It no longer exists.
- **Does not render new images for FB or Threads.** They reuse `instagram/{theme}/` images, posted by hand — neither has publish automation.
- **Does not push to R2.** Use `pnpm social:r2-push` or `/sg-today-social-sync` after captions are reviewed.
- **Does not publish to any platform.** Use `/sg-today-social-publish` per theme.
- **Does not parallelise Phase A theme generation.** Sub-agents running selection in parallel would all see an empty dedup set → defeat the −5 penalty entirely. Phase A is mandatorily serial.
- **Does not run a single theme.** Use `/sg-today-rednote-fixed <theme>` + `/sg-today-instagram-fixed <theme>` directly.
- **Does not generate `weekend-guide`.** Not part of the weekly cadence — Friday's weekend-essentials already covers the weekend. For an ad-hoc one, use the single-theme skills.
- **Does not anchor to today, and does not run Monday–Thursday.** The anchor is the batch's Sunday in SGT (Fri/Sat → the coming Sunday, Sun → today); each theme's publish date is that anchor + theme offset. A weekday run is refused with a warning.
- **Does not pile all 7 themes into one folder.** Each theme writes to its own publish-date directory matching the `overview.md` §2 cadence and `sg-today-social-publish`'s date-walking convention.
- **Does not treat the renderer's Phase B self-audit as the final gate.** Phase D's independent audit is mandatory; a run with an unresolved Phase D FAIL is NOT complete, regardless of what the renderer self-reported.

## Source of truth

- Theme set + cadence: `docs/marketing/strategy/overview.md` §2 Social Media Strategy "Content schedule" table.
- Persona + tag rules per platform: `docs/marketing/strategy/overview.md` §2.
- Cross-post dedup mechanism: `apps/scraper/src/social/post-history.ts` — `loadRecentSelectedUrls`, and the `-5` branch of `scoreEvent` in `score.ts`. Tests in `apps/scraper/tests/social/query-window-dedup.test.ts`.
- Event selection floors (future-only, cluster cap, image quality): rednote + instagram SKILL.md "Workflow" sections.
- Shared measurement for renderers: `apps/scraper/src/social/text-metrics.ts` (exact width, per-stack calibration) + `render-kit.ts` (type floors; its `visualLen`/`textWidth` are the superseded estimators) + `contrast.ts` (colour) + `glyph-raster.ts` (the librsvg ground-truth instrument). Tests: `__tests__/text-metrics.test.ts`, `__tests__/render-kit.test.ts`, `__tests__/contrast.test.ts`.
- Derived event facts: `apps/scraper/src/social/event-facts.ts` (`priceFact`, `isNonSingapore`, `localizeVenueZh` / `VENUE_ZH`). Tests: `tests/social/event-facts.test.ts`.
- FB / Threads caption.md file format: `sg-today-social-publish`'s `scripts/parse_caption.py` (`--platform facebook|threads`) is the reference extractor, though that skill only publishes RedNote.
- Output directory convention: `apps/scraper/output/social/{publish_date}/{platform}/{theme}/`.
- Phase A implementation: `apps/scraper/src/social/phase-a.ts` (logic, unit-tested) + `phase-a-io.ts` (`selectPost`, one post) + `apps/scraper/scripts/social-phase-a.ts` (`pnpm social:phase-a`). Job list derives from `BATCH_THEMES` + `eventTarget()`; `eventFloor()` is only the lint/audit threshold.
- Standing constraints: all four platforms get a caption; generation goes through the skills, never `pnpm generate:social`; RN takes ≤10 tags and never `#SGToday`.
