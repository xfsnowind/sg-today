---
name: sg-today-weekly-batch
description: Batch-generate SG Today social posts for the entire upcoming week — all SIX cadence themes (week-preview + tech + family + live-music + weekend-essentials + next-week) × all FOUR platforms (Xiaohongshu + Instagram + Facebook + Threads). Uses a Phase A / Phase B / Phase C / Phase D architecture — Phase A picks events for all 12 (theme × RN/IG) posts SERIALLY in the main thread (so the −5 cross-post dedup penalty in `loadRecentSelectedUrls` fires correctly), then Phase B fans out 12 parallel sub-agents (one per post) to render slides + write captions, then Phase C writes 6 FB + 6 Threads captions in the main thread reusing IG image sets, then Phase D runs the mechanical gates (caption-lint + image-lint) and fans out 12 fresh INDEPENDENT auditors (one per RN/IG post, not the renderer) that view every rendered image and adversarially re-check the 6 axes + persona/tag rules — findings route by blast radius, one slide back to its renderer and anything shared to the main thread, until every post passes (renderer self-audits over-claim, so this independent pass is mandatory). Each theme is written to its own publish-date directory matching the `overview.md` §2 cadence (week-preview→Mon, tech→Tue, family→Wed, live-music→Thu, weekend-essentials→Fri, next-week→Sun) — NOT all under one folder. weekend-guide (Sat) is NOT part of the weekly cadence — ad-hoc only. Use whenever the user wants the full weekly social cadence in a single shot — phrases like "generate next week's posts", "do this week's social", "下周的全部帖子", "weekly batch", "all six themes", "all four platforms", "rednote + IG + FB + Threads together". Stops at "drafts ready for review" — does NOT auto-sync to R2 or auto-publish.
---

# SG Today — Weekly Four-Platform × Six-Theme Batch

One-shot wrapper that produces the entire weekly social cadence for **all four platforms × all six themes** in a single invocation, following the strategy in `docs/marketing/strategy/overview.md` §2 Social Media Strategy.

**Total output per run:** 6 themes × 4 platforms = **24 caption.md files** + 6 RN image sets + 6 IG image sets (FB and Threads reuse IG images at publish time).

**`weekend-guide` (Sat) is not in the weekly cadence** — Friday's `weekend-essentials` already covers the weekend. It still exists in the code for ad-hoc use via `/sg-today-rednote <theme>` + `/sg-today-instagram <theme>`.

**Architecture — four phases (A / B / C / D) + a final verify:**

```
Phase A  (main thread, serial)    Pick events for all 12 (theme × {RN, IG}) posts.
                                  Each iteration writes a placeholder post.json with
                                  source_url list so the NEXT theme's selection sees
                                  it via loadRecentSelectedUrls and applies −5 dedup.

Phase B  (12 parallel sub-agents) One sub-agent per (theme × platform). Each renders
                                  its slides + cover + writes caption.md + finalizes
                                  post.json + 6-axis self-audit. Sub-agents do NOT
                                  re-query Supabase — they read the pre-selected
                                  list from /tmp/{platform}-{theme}.json.

Phase C  (main thread, serial)    Write 6 facebook/{theme}/caption.md + 6
                                  threads/{theme}/caption.md by reading each IG
                                  caption + post.json. Pure text — no rendering.

Phase D  (mechanical gates,       caption-lint + image-lint FIRST; fix what they
          then 12 sub-agents)      name. Then one FRESH auditor per RN/IG post (NOT
                                  the renderer) views every rendered JPG and scores
                                  the 6 axes + persona/tag rules adversarially.
                                  Findings route by blast radius: one slide back to
                                  its renderer, anything shared to the main thread.
                                  Re-audit only what changed, until every post is
                                  PASS. The renderer's Phase B self-audit is
                                  necessary but NOT sufficient.

Verify   (main thread)            Check all 24 caption files + 12 image sets exist.
                                  Soft warnings: cross-theme URL overlap, RN↔IG
                                  persona separation.
```

**Why this split — the design rationale (DO NOT change without re-reading this).**

- *Why serial Phase A:* `loadRecentSelectedUrls` (in `apps/scraper/src/social/query.ts`) reads `apps/scraper/output/social/{date}/{platform}/{theme}/post.json` from the release date + 6 prior days. The −5 score penalty in `scoreEvent` only fires if those post.json files exist when `queryEvents` runs. If 12 sub-agents started selection in parallel, all 12 would see an empty dedup set → all 12 would reselect the same marquee event. Serial in the main thread guarantees each theme's post.json is on disk before the next theme picks.
- *Why parallel Phase B:* Once Phase A has locked the event list per post, slide rendering + caption writing have ZERO data dependency between posts. Each sub-agent does an independent ~15-25 min job (download 6-17 raw images, write 6-17 bespoke P×S SVG renderers, render to JPG, write caption.md, audit 6 axes). 12 in parallel finishes in ~the same wall-clock as 1.
- *Why FB+Threads stay in the main thread:* They reuse IG's image set — no rendering work, just ~250 words of caption per platform per theme. 12 caption files of ~250 words each is light writing, faster in the main thread than dispatched.
- *Why a separate Phase D independent audit:* the Phase B renderer audits its OWN output (Step 5) — and self-audits over-claim (a renderer has motive to declare done). A fresh independent adversarial auditor that did not produce the image has none. The audit is mandatory, not optional — the run is NOT complete until every post passes an independent pass, not just its own.

**Output stops at "drafts ready for human review." This skill never calls `social:r2-push`, `/sg-today-ig-schedule` or `sg-today-social-publish`.** Sync, schedule and publish are deliberately separate so the user can watch every reel and read every caption first. Instagram publishes unattended, so scheduling is the last point a human sees a reel before it is public.

## Output Directories — by publish date, NOT release date

**Each theme writes to its own publish-date directory, matching the `overview.md` §2 weekly cadence.** This is what `sg-today-social-publish` expects when it walks the directory tree.

Given the "release date = next Monday" anchor (see "Resolving the dates" below), the six themes map to six different publish-date directories (nothing publishes Sat):

| Theme | Publish weekday | Publish date (e.g. release=Mon 2026-06-08) | Directory |
|---|---|---|---|
| `week-preview` | Mon | 2026-06-08 | `apps/scraper/output/social/2026-06-08/{platform}/week-preview/` |
| `tech` | Tue | 2026-06-09 | `apps/scraper/output/social/2026-06-09/{platform}/tech/` |
| `family` | Wed | 2026-06-10 | `apps/scraper/output/social/2026-06-10/{platform}/family/` |
| `live-music` | Thu | 2026-06-11 | `apps/scraper/output/social/2026-06-11/{platform}/live-music/` |
| `weekend-essentials` | Fri | 2026-06-12 | `apps/scraper/output/social/2026-06-12/{platform}/weekend-essentials/` |
| `next-week` | Sun | 2026-06-14 | `apps/scraper/output/social/2026-06-14/{platform}/next-week/` |

**Common mistakes to avoid:**

- ❌ Writing all 6 themes under one folder (`2026-06-08/{platform}/{theme}/`). This breaks `sg-today-social-publish`'s date-walking convention.
- ❌ Anchoring family/weekend-essentials/etc. to today's date when running the script mid-week. Always anchor to the upcoming Monday + theme offset.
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

```
release_date  = next Monday in SGT  (strictly after today — today == Mon → +7 days)
publish_dates = {
  week-preview:        release_date            // Mon
  tech:                release_date + 1 day    // Tue
  family:              release_date + 2 days   // Wed
  live-music:          release_date + 3 days   // Thu
  weekend-essentials:  release_date + 4 days   // Fri
  next-week:           release_date + 6 days   // Sun
}
```

**Rule for `release_date`:** today + 1 day, then keep adding 1 day until `weekday === 1` (Monday). When today IS Sunday, next Monday is tomorrow. When today IS Monday, next Monday is 7 days out.

| Today (SGT) | Weekday | release_date | week-preview pub | next-week pub |
|---|---|---|---|---|
| 2026-06-07 (Sun) | Sunday | 2026-06-08 | 2026-06-08 | 2026-06-14 |
| 2026-06-08 (Mon) | Monday | 2026-06-15 | 2026-06-15 | 2026-06-21 |
| 2026-06-10 (Wed) | Wednesday | 2026-06-15 | 2026-06-15 | 2026-06-21 |
| 2026-06-14 (Sun) | Sunday | 2026-06-15 | 2026-06-15 | 2026-06-21 |

**Each theme's selection uses its own publish_date as the releaseDate argument to `queryEvents`** — NOT the global `release_date`. This is what keeps the dateFilter window aligned with what the reader sees ("future" relative to the day the post lands in their feed, not relative to the wrapper's Monday anchor).

`week-preview` published Mon needs events from Mon onwards. `tech` published Tue needs the rest of the calendar week (`dateFilter: "week"`, clamped to the release date). `family` published Wed needs events from Wed onwards. `live-music` published Thu needs Thu through the weekend (`weekend-lookahead`, the same window `family` uses). `weekend-essentials` published Fri needs the upcoming weekend. `next-week` published Sun needs events from the next Mon onwards. Each theme's `queryEvents({ releaseDate: publish_dates[theme], platform })` resolves this automatically — DO NOT pass the global Monday as releaseDate for all 6 themes.

## Cross-theme event dedup — automatic via `loadRecentSelectedUrls`

`loadRecentSelectedUrls(publish_date, platform)` in `apps/scraper/src/social/query.ts` scans `apps/scraper/output/social/{YYYY-MM-DD}/{platform}/*/post.json` for `publish_date` AND the 6 prior calendar days, collects every `events[].source_url`, returns them as `Set<string>`. `queryEvents` passes the set to `scoreEvent` which applies `-5` for each match.

For weekly-batch the dedup chain works out as:

| Theme | Publish | Sees post.json from |
|---|---|---|
| week-preview | Mon | (none from same batch — first to run; the 6-day window still catches the PREVIOUS week's Fri weekend-essentials + Sun next-week) |
| tech | Tue | Mon ✓ |
| family | Wed | Mon + Tue ✓ |
| live-music | Thu | Mon + Tue + Wed ✓ |
| weekend-essentials | Fri | Mon + Tue + Wed + Thu ✓ |
| next-week | Sun | Mon + Tue + Wed + Thu + Fri ✓ |

`tech` and `live-music` are category-filtered, so in practice they overlap far
less with the "all"-category themes than those themes do with each other — but the
penalty still applies and still matters, because a marquee concert is exactly the
kind of event `week-preview` and `weekend-essentials` also want.

The 6-day window covers the whole cadence. **No same-day cluster — every theme's post.json sits in a different directory, so dedup is read-after-write across dates, not within a date.**

**Phase A's serial discipline is what makes this work.** If Phase A wrote week-preview and tech in parallel, tech's `queryEvents` would scan its 6-day window before week-preview's post.json existed → dedup empty for family → same marquee picked twice. Strict serial order in Phase A guarantees each theme's placeholder post.json (containing `events[].source_url`) is on disk before the next theme's selection runs.

## Workflow

### Step 0 — Resolve dates and sanity checks

1. **Compute `release_date` and `publish_dates`** per the table above.
2. **Apply `--date` override if provided.** Reject if `release_date` would be a past date (must be `>= today`). Soft-reject if `--date` is not a Monday — print "release date should be a Monday for weekly-batch; got {weekday}. Use --date {next-monday} or drop the flag."
3. **Resolve theme set.** Default = all 6 themes in canonical order (week-preview → tech → family → live-music → weekend-essentials → next-week). If `--themes a,b,c` is given, filter the canonical order. Reject invalid names (`weekend-guide` is NOT valid here — it is not in the weekly cadence; point the user at the single-theme skills instead).
4. **Check for existing output.** For each `(platform, theme)` pair, check if `{publish_dates[theme]}/{platform}/{theme}/caption.md` already exists. If any exist, list them and ask the user:
   - **Skip existing.** Run only themes where all 4 platforms are empty for that publish date.
   - **Overwrite all.** Delete the existing target directories and regenerate.
   - **Cancel.** Don't write anything.
   Default if the user shrugs: cancel.
5. **Echo the resolved plan.** Show the 24 target directories (6 themes × 4 platforms) with their dates so the user can confirm before kicking off. This skill writes a lot — a typo on `--date` would clobber a lot.

### Step 1 — Phase A: pick events for all 12 posts (serial, main thread)

For each theme in canonical broad→narrow order, AND for each platform in `[rednote, instagram]`:

**Event count has TWO numbers, both PER THEME, and they mean different things.** Read them from `src/social/types.ts`; never hardcode:

| Theme | `eventTarget` RN / IG | `eventFloor` RN / IG |
|---|---|---|
| `tech` | **6 / 6** | **6 / 6** |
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

`queryEvents` is asked for `max * 3` candidates (so 51 for a 17-target RN post) precisely so the count survives the local filters (cancelled / networking / online / lead-time) and the ≤2-per-cluster cap walk. `narrowCandidates` backfills past the cluster cap when that is the only way to reach the target. **At a 17 target the cap barely constrains** — real weeks cluster tighter than 16 clusters × 2, so the backfill branch fires on most posts. **Repetition, not shortfall, is therefore the failure mode to expect**, and Phase D's rhythm axis is what catches it: weight that check heavily.

Phase B renderers render every event in their `/tmp/{platform}-{theme}.json` and MUST NOT trim below the **floor**; if a renderer must drop a genuinely broken pick, it backfills to keep the count where it can.

**If even the floor cannot be met** (a dead week for `tech`, say), do NOT pad and do NOT silently ship short: surface it in the final report as a named limitation and let the user decide whether to skip that theme for the week.

Run the committed script:

```bash
cd apps/scraper

# See the plan without querying anything (dates + per-theme floors):
pnpm social:phase-a -- --dry-run

# Real run. Defaults to the next Monday; --date overrides (must be a Monday).
pnpm social:phase-a

# Partial retry:
pnpm social:phase-a -- --themes tech,live-music
```

| Flag | Effect |
|---|---|
| `--date YYYY-MM-DD` | Override the release date. Must be a Monday and not in the past. |
| `--themes a,b` | Restrict to a subset; cadence order is preserved regardless of the order you type. |
| `--dry-run` | Print the resolved plan and exit. No queries, nothing written. |
| `--force` | Re-select even where a finished `caption.md` already exists (default is to skip those). |

The script derives its 12 jobs from `BATCH_THEMES` + `eventTarget()` in
`src/social/types.ts`, so **adding or removing a theme needs no change here** —
edit `types.ts` and the next run picks it up. Selection logic lives in
`src/social/phase-a.ts` and is unit-tested (`__tests__/phase-a.test.ts`); the
script is just the IO shell. It runs the jobs serially for the dedup reason
above, and prints an `⚠ UNDER FLOOR` line plus an end-of-run summary for any
post whose pool could not fill its floor — **surface those to the user; never
pad them.**

> **Never hand-roll a per-run `scripts/_phase-a-*.mjs` copy.** `scripts/_*` is
> gitignored wholesale, so a copy is invisible to `git status` and to the lint
> gate, and its hardcoded theme list and counts silently go stale — a run with
> the wrong cadence at the wrong counts looks like a successful run. Add or
> remove a theme in `types.ts`; the committed script picks it up.

**Phase A also resolves two fact classes into every `/tmp` event**, so the twelve parallel renderers read one answer instead of deriving twelve:

| Field | Shape | Renderer contract |
|---|---|---|
| `price_fact` | `{kind: "free" \| "paid" \| "unknown", text}` | print `text`; on `unknown` print `详情见官网` / "See Official Page". A free claim needs `price` AND `is_free` to agree — either alone is untrustworthy. |
| `venue_zh` | string | use verbatim on rednote. English left in place is correct output for an unlisted name; add missing names to `VENUE_ZH` with a test rather than translating by hand. |

**Outputs after Phase A (for a run with release_date = 2026-06-08):**

```
/tmp/{rednote,instagram}-week-preview.json
/tmp/{rednote,instagram}-tech.json
/tmp/{rednote,instagram}-family.json
/tmp/{rednote,instagram}-live-music.json
/tmp/{rednote,instagram}-weekend-essentials.json
/tmp/{rednote,instagram}-next-week.json

output/social/2026-06-08/{rednote,instagram}/week-preview/post.json        (placeholder)
output/social/2026-06-09/{rednote,instagram}/tech/post.json                (placeholder)
output/social/2026-06-10/{rednote,instagram}/family/post.json              (placeholder)
output/social/2026-06-11/{rednote,instagram}/live-music/post.json          (placeholder)
output/social/2026-06-12/{rednote,instagram}/weekend-essentials/post.json  (placeholder)
output/social/2026-06-14/{rednote,instagram}/next-week/post.json           (placeholder)
```

**Local cluster cap walk + filters that Phase A applies on top of the query.ts scoring:**

`narrowCandidates()` drops these BEFORE the cluster cap walk:
- `isCancelled(e)` — `^\[CANCELLED\]|cancelled` in title
- `isNetworking(e)` — `BNI|Networking Meeting|business meeting` (RN persona doesn't read these)
- `isVietnameseOrOnline(e)` — `miễn phí|online.*conversation practice|🌎.*online` (these are not Singapore-physical)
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

Then cluster cap walk (≤ 2 per cluster), with **backfill past the cap if that is the only way to reach the floor** — a short post reads as broken, a third event from one cluster only reads as slightly repetitive. `narrowCandidates()` / `clusterOf()` in `src/social/phase-a.ts` implement all of this; the script calls them. Concrete clusters: `library-reading`, `wellness-movement`, `social-game`, `craft-workshop`, `music-live`, `food`, `outdoor-nature`, `tech`, `tour-walk`, `comedy`, `cinema`, `exhibition`, `religion`, `festival`, `sport`, `other`.

**The two category-filtered themes (`tech` Tue, `live-music` Thu) need extra care in Phase A.**

Both narrow the pool with `categoryFilter` before any scoring happens, so the usual "widen the date window" escape hatch is weaker for them:

- **`tech`** (`categoryFilter: "tech"`, `dateFilter: "week"`). The pool is dominated by AI/GenAI workshops, library MakeIT sessions and meetups. Two consequences: (1) the existing `isNetworking` filter drops a real slice of it (virtual career/networking hubs), so expect the post-filter count to fall well short of what the other themes reach — that is why both its target and its floor are 6; (2) the cluster cap does almost nothing, because nearly everything lands in one or two clusters. **Prefer variety of format** (hands-on workshop vs. talk vs. hackathon vs. meetup) over strict cluster arithmetic here, and prefer events at a named venue over a generic community-centre room.
- **`live-music`** (`categoryFilter: "music"`, `dateFilter: "weekend-lookahead"`, `valueBias: "value"`). The pool is healthy (12–18 usable most weeks), but `music` mixes marquee concerts with community-band and music-appreciation listings. `scoreEvent` applies a **+2 `LIVE_MUSIC_KEYWORDS` bonus** (festival / fest / concert / party / live / gig / tour / night) ONLY for this theme, and `valueBias: "value"` already rewards ticket price and signature venues. Do NOT hard-filter on those keywords — a marquee show often has only the artist's name in the title. If the top of the ranking still reads as community-hall recitals, that is a signal to check the week rather than to loosen the filter.

**Assign a cover C-template per theme — Phase A's job, NOT the renderer's.** The cover template is a *run-level* decision: the parallel Phase B renderers can't see each other, so if each picks its own cover they all converge on the same one. Phase A owns the assignment:

1. For each theme (per platform), run the **signal-driven selector** from `single-image-templates.md` → `Layer 3 — Cover Templates` → `Cover selection — dynamic, signal-driven`: compute `nDistinct` / `nSimilar` / `hasMarqueeHero` / `lowPhotoAppeal` from that theme's picked events and walk the ordered decision list to get its *preferred* C-template.
2. **De-collide in feed order** (publish-date order: week-preview → tech → family → live-music → weekend-essentials → next-week). Walk the themes in order; if a theme's preferred template equals the previous theme's assigned template, bump it to the next-best template its signals allow. Hard rule: no two consecutive themes share a C-template unless content genuinely forces it.
3. Persist the assignment: add `"cover_template": "C0X-..."` to each `/tmp/{platform}-{theme}.json` (and it's fine to keep the same template on RN and IG for a theme — the two feeds are separate).

There is **NO default cover** — never hardcode one. Every cover coming out the same template is a Phase A miss, not an aesthetic choice: consecutive days in the same feed must not look like the same post.

### Step 2 — Phase B: dispatch 12 parallel sub-agents

Once Phase A is complete, fan out **one `Agent` call per (theme × platform)** in a **single message** (so they run concurrently) — `BATCH_THEMES × {rednote, instagram}`, i.e. **12** at the current six themes. Count the jobs Phase A actually wrote to `/tmp/{platform}-{theme}.json` and dispatch exactly that many; a hardcoded number here silently skips posts and forces a second wave. **Every one of these `Agent` calls MUST set `model: "sonnet"`** (the Phase D auditors below too). Rendering is high-volume templated work; dispatching a full fan-out on the session's default Opus-class model can exhaust the account session limit mid-run, killing renderers before they write any output. Each sub-agent gets a self-contained brief:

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
re-rank, do NOT drop/add events. **Render EVERY event in that file.** Phase A already applied the lead-time, cluster
and dedup filters and backfilled as far as the pool allowed, so the file IS the post.
Do NOT trim for lead-time, cluster, or image reasons. If one pick has a genuinely
unusable image, use a photo-light P×S combo rather than dropping the slide.
The file holds up to `eventTarget` (17 rednote / 14 instagram; tech 6) and may
legitimately hold fewer on a thin week — **never drop below `eventFloor`
(12 rednote / 9 instagram; tech 6), which is what the lint and Phase D fail on.**

A placeholder post.json is already at output/social/{publish_date}/{platform}/{theme}/post.json.
OVERWRITE it with the final shape at Step 4.

## Read first
- .claude/skills/sg-today-{rednote,instagram}/SKILL.md
- .agents/skills/sg-today/_shared/single-image-templates.md
- .agents/skills/sg-today/_shared/social-post-self-audit.md

## Reference template
- Most recent matching `apps/scraper/scripts/_render-*-{platform}-*.mjs` + `_prep-*.mjs`
  if present — but **expect them to be absent**: `scripts/_*` is gitignored wholesale, so
  a fresh clone has none. Build from the skill + `single-image-templates.md` rather than
  hunting for a file.

**Platform output format (READ FIRST):**
- **rednote** → 1080×1440 **carousel**: render `cover.jpg` + `event-1.jpg` … `event-N.jpg` at 1080×1440. No reel.
- **instagram** → 1080×1920 **reel** (reel-first, NO 4:5 carousel): render the cover + every event slide at 1080×1920 into `reel/00-cover.jpg` + `reel/01.jpg` … `reel/NN.jpg`, then compose `reel-{publish_date}.mp4`. FB reuses this reel set — you do NOT render FB separately.

## Steps
1. Write scripts/_prep-{publish_date}-{platform}-{theme}.mjs: read /tmp/{platform}-{theme}.json,
   download images to output/.../raw/event-{i}.{ext}, normalize webp→jpg, write _persist.json,
   assertEventsAreFuture(events, "{publish_date}", "_prep-...").
2. Write scripts/_render-{publish_date}-{platform}-{theme}.mjs:
   - Canvas + output by platform: **rednote → `W=1080 H=1440`, save `cover.jpg` + `event-{i}.jpg`;
     instagram → `W=1080 H=1920`, save `reel/00-cover.jpg` + `reel/{NN}.jpg`** (fill the taller
     9:16 frame — larger title block, taller photo, editorial body uses the extra room).
     If a previous reel-format renderer is still on disk (`_render-*-instagram-*.mjs`,
     gitignored) use it as the geometry reference; otherwise derive from
     `single-image-templates.md`.)
   - Per event: pick P×S per SKILL.md Step 2.A+2.B+2.C, vary combos
   - **Write every slide through `writeSlide`, never your own `sharp(Buffer.from(svg))`.**
     It checks the slide and only then rasterises, so the check cannot be skipped by
     forgetting it:

     ```js
     import { writeSlide } from "../src/social/render-harness.js";
     const svg = RENDERERS[combo](ctx);
     const { advisories } = await writeSlide({ svg, file: `${OUT}/event-${i + 1}.jpg`, label: `event-${i + 1}` });
     for (const f of advisories) console.log(`  advisory [${f.axis}] ${f.message}`);
     ```

     On failure it throws and **writes nothing** — a broken slide is never left on disk
     for a later step to treat as finished. It settles axes A, B, F and the full-width
     part of C from the element placement, so those become arithmetic rather than
     judgement. Verified safe on every stack in `layouts/types.ts` plus the
     Georgia/Arial literals and a `<text>` with no `font-family`. Two reasons it exists:
     a sub-pixel leading breach is invisible to any eye (three slides shipped at
     1.37–1.38x against the 1.40x floor), and a dead half-column is invisible to
     `image-lint`, whose row scan is full-canvas-width — a 437×661 empty right column
     passed every gate and survived three fix rounds.
   - **Import the harness helpers; do NOT write your own.** `escapeXml`, `wrapByWidth`,
     `containRect`, `lineGap` all live in `src/social/render-harness.js`. Layout stays
     bespoke; these four do not. The 2026-09 batch shipped six variants of `escapeXml`
     and six of `wrapByWidth` — and **not one wrapper was correct on this pipeline's
     content**: by-word treats a CJK sentence as one word and overflows it by 456px,
     by-character splits Latin into `WEEKEND ESSENTIAL / S FOR THE WHOLE FA / MILY`.
     Overflow is silent (librsvg draws past the canvas edge and the rasteriser crops
     it), which is the recurring "title clipped" defect. Contract:
     `_shared/single-image-templates.md` § "Use the harness helpers".
   - Each renderer bespoke 80-140 LOC, no shared **chrome** — but **import the
     shared measurement modules; never re-derive them**:

     | Need | Import from | Use |
     |---|---|---|
     | **text width** | `src/social/text-metrics.js` | `measureTextExact(text, fs, {family, weight, letterSpacing})`, `fitFontSizeExact(...)`, and **`await calibrateFamily(stack, {weight})` once per stack at the top of the script** |
     | type floors | `src/social/render-kit.js` | `HERO_TITLE_MIN_PX` (72), `HERO_TITLE_MIN_WEIGHT` (800), `schedulePxFor(titlePx)`, `MIN_LINE_HEIGHT` |
     | colour contrast | `src/social/contrast.js` | `pickReadableFill(...)`, `MIN_CONTRAST_BODY/LARGE/CTA_URL`, `contrastRatio` |
     | price string | `/tmp/{platform}-{theme}.json` → `price_fact` | see below |
     | Chinese venue name | `/tmp/{platform}-{theme}.json` → `venue_zh` | see below |

     Layout stays bespoke so the six days don't converge. **Measurement does
     not.** A hand-rolled width guess or contrast pick must then be fixed in all
     twelve renderers — twelve dispatches for what is one edit.
   - Mandatory: editorial body slot, LH≥1.4×, B.1 (text≠photo bbox),
     preserveAspectRatio="meet", source-photo vetoes
   - **Type-size floors are structural, not per-slide tuning.** CJK hero title **≥72px at
     weight ≥800** at this 1080 canvas (the table in `_shared/social-post-self-audit.md` is
     specified at 1200 wide); Latin-caps hero ≥36px/700. Derive the schedule from the title —
     **`schedFs = schedulePxFor(titleFs)`**, not a retyped formula — so it clears the 40px
     absolute floor specified for this 1080 canvas AND ≥60% of the title, and cannot drift. **Then confirm the derived value actually reaches a
     `<text font-size>`** — computing it into a variable that nothing reads leaves a
     hardcoded size on the slide while the code reads as compliant.
     If a shrink-to-fit would push a title under the floor, the rubric's remedy is "drop
     chrome, not type" — wrap to 2–3 lines, never shrink below 72px.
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
   - **NEVER pin the schedule / venue / price / CTA cluster to a fixed offset from the
     bottom of the canvas** (`H-130`, `H-150`, …). That is the single biggest source of
     rejected slides: any event whose body copy runs short tears open a 250–450px dead
     band in the middle of the slide, and axis C fails. Instead FLOAT that cluster
     directly below wherever the body content actually ends, clamped so it can never
     overshoot the footer when the body runs long. Track a running `y` cursor; do not
     hardcode bottom-anchored y-values for content blocks. (The footer CTA bar itself
     may stay pinned to the bottom edge — it is chrome, not content.)
   - **Every width comes from `text-metrics.js`; never multiply characters by an em
     ratio.** A size that fits 4 CJK chars clips a 5-letter Latin word, and the old
     `chars × 0.55` shorthand is a LOWERCASE average that runs up to 30% short on bold
     caps (`BOYNEXTDOOR` @108 rasterises 932px, the estimate says 653px). `measureTextExact`
     measures Latin through canvas, prices CJK at 1.0 em, and applies the per-stack Latin
     correction `calibrateFamily` probes at run time: **+0.0% to +2.7% against the shipped
     raster, never short.** Three consequences that bite if ignored:
     - **`family` is required on every call.** These scripts are `.mjs` — nothing
       type-checks the options object — and a missing `family` used to return a width
       23% short in silence. It now throws.
     - **Measuring Latin before `calibrateFamily` throws.** Pure CJK needs no
       calibration. Mixed rows (`周六10:30 · $25-40`) DO — that string measured 18.5%
       short under the old estimate and 4.7% short uncorrected, both toward clipping.
     - **Do not add a safety multiplier.** If you want one, the stack is not calibrated.
       Fix that; four inconsistent hand-rolled factors is what the last run shipped.
     Shrink until the string fits inside an 80px margin on BOTH sides. A clipped word is
     an axis-A FAIL. Mechanism + per-stack ratios: `../_shared/single-image-templates.md`
     § "Measuring text".
   - {Chinese/English}-localised everything
   - {No #SGToday in chrome / #SGToday OK in chrome} ← depends on platform
   - Render the cover using the ASSIGNED cover template **{cover_template}** (read
     `cover_template` from /tmp/{platform}-{theme}.json — Phase A chose it via the
     signal-driven selector). Do NOT default to C02. Implement that C-template's
     geometry per single-image-templates.md Layer 3 (scaled to fill 1920 tall on instagram),
     with the {Chinese/English} title band.
   - Schedule subtitle: actual dateRange from /tmp/...json (verify format)
3. **instagram only — compose the reel:** run
   `pnpm --filter @sg-today/scraper social:reel -- --date {publish_date} --platform instagram --theme {theme}`.
   Verify `reel-{publish_date}.mp4` is 1080×1920 **and carries its audio bed** (an aac
   stream). `social:reel` exits non-zero if a bed was expected and is missing — treat that
   as a failure, don't ship a silent reel. (rednote: skip.)
4. Write caption.md per skill's caption section (RN uses `## 标题`/`## 正文`, IG uses `## Caption`/`## Hashtags`)
5. OVERWRITE post.json per PostOutput shape. source_url MANDATORY on every event.
   (instagram: `cover: "reel/00-cover.jpg"`, `images: ["reel/01.jpg", …]`.)
6. Use Read tool to view EACH rendered JPG (rednote: cover + event-*.jpg; instagram: reel/*.jpg).
   Verify pre-flight + the axes `lintSlide` does NOT decide — D (rhythm), E (salience), the
   role-specific font floors, whether text over a photo lands on a busy region, and whether a
   large axis-C **advisory** is a defect or intended negative space. Every slide must also be
   exactly its platform size. Fix + re-render until all pass. (This self-audit is necessary but NOT the final gate — Phase D runs a
   fresh independent auditor over your output; be honest here so Phase D finds nothing.)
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
  - Full table + why each number: `_shared/caption-limits.md`.
  - The Phase-D linter is the BACKSTOP. Overrunning it costs a whole re-render
    cycle, so count as you draft.
- ≤ 10 tags on RN, NEVER #SGToday on RN. ≤ 20 hashtags on IG, #SGToday OK.
- Hero copy MUST NOT claim "免费"/"0元"/"$0" per overview.md §2 (medium-level signal only)
- Use Asia/Singapore for date math.

The other sub-agents of this fan-out are running in parallel.
```

Dispatch the whole fan-out in a single message, each with `model: "sonnet"`. Each runs in the background; the harness notifies as each completes.

### Step 3 — Phase C: write FB + Threads captions (main thread, serial)

After ALL 12 sub-agents complete (or as IG sub-agents complete — FB/Threads only need IG output, not RN), for each theme:

**Budgets for this phase (write TO them, don't fix after):** FB hook **60–80 chars
exactly**; Threads main post **≤ 500 chars** and **each `Variant N` ≤ 500
independently** (Threads caps per POST, and every variant becomes its own post —
past 500 it silently disables "Add to thread" and the publish skill cannot chain
the replies). Full table: `_shared/caption-limits.md`.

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
pnpm social:caption-lint -- {release_date}     # then each publish date
pnpm social:image-lint   -- {release_date}
```

Both exit non-zero and name the file, the measured value and the bound. Canvas
size, the axis-C dead band (covers included), reel size + aac stream, slide
count vs `post.json`, `source_url` presence, the `eventFloor()` count, and every
caption length are **computable facts**. Dispatching twelve auditors to look for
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
- .agents/skills/sg-today/_shared/social-post-self-audit.md (the 6-axis rubric A–F + pre-flight)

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
   platform)` in `src/social/types.ts` — `tech` 6 on both platforms, every other theme
   12 (rednote) / 9 (instagram). Do NOT FAIL a post for missing `eventTarget`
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
   lead-time filter anywhere in `src/social/`**; the only lead-time concept in code is at the
   release-date level (`resolveReleaseDate` refuses a Monday that has already arrived). Meanwhile
   `week-preview`/`tech`/`family`/`live-music` publish at **08:00 on the day they open**, so a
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

Verify all 24 caption files + 12 image sets:

| Per theme | Required files |
|---|---|
| RN | `cover.jpg`, ≥1 `event-*.jpg`, non-empty `caption.md` with `## 标题`+`## 正文`, valid JSON `post.json` |
| IG | `reel/00-cover.jpg`, ≥1 `reel/NN.jpg` (all 1080×1920), `reel-{publish_date}.mp4` (1080×1920, with aac audio bed), non-empty `caption.md` with `## Caption`+`## Hashtags`, valid JSON `post.json` |
| FB | non-empty `caption.md` with `## Page post`+`## Group post` |
| Threads | non-empty `caption.md` with `## Threads post`+`## Reply-bait variants` |

Two soft cross-checks (warn, don't block):

1. **Cross-theme URL overlap per platform.** Collect `events[].source_url` from all 6 RN `post.json` files; if any URL appears in ≥ 3 themes, warn — the −5 dedup penalty was overridden by an unusually strong marquee repeatedly, usually a thin-pool signal. Same check for IG.
2. **RN ↔ IG persona separation per theme.** For each theme, compare RN's and IG's event sets. If they share > 70% of `source_url` values, warn — RN's CN persona and IG's general persona should produce different rankings; high overlap means the event pool that week is so narrow that persona signal can't differentiate. Soft fail.

**Report:**

```
✅ Weekly batch complete — release {RELEASE_DATE} (Mon-Sun: {Mon} → {Sun})

📁 Generated (6 themes × 4 platforms = 24 directories):
  week-preview        ({Mon date}):  RN {N} slides · IG {M} slides · FB caption · Threads caption
  tech                ({Tue date}):  RN {N} slides · IG {M} slides · FB caption · Threads caption
  family              ({Wed date}):  RN {N} slides · IG {M} slides · FB caption · Threads caption
  live-music          ({Thu date}):  RN {N} slides · IG {M} slides · FB caption · Threads caption
  weekend-essentials  ({Fri date}):  RN {N} slides · IG {M} slides · FB caption · Threads caption
  next-week           ({Sun date}):  RN {N} slides · IG {M} slides · FB caption · Threads caption

🔍 Independent audit (Phase D): {X}/12 posts PASS on first pass; {Y} re-rendered after FAIL.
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
     the reasoning behind each number: `_shared/caption-limits.md`.

     It is a gate rather than a checklist item because Phase D scores six
     *visual* axes and never counts a character, and hand-checking 16 caption
     files per run does not hold.

  2. **Run the image linter — also a GATE, not advice.**

     ```bash
     pnpm --filter @sg-today/scraper social:image-lint
     ```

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
  pnpm --filter @sg-today/scraper social:r2-push -- --date {Mon}    # week-preview assets
  pnpm --filter @sg-today/scraper social:r2-push -- --date {Tue}    # tech assets
  pnpm --filter @sg-today/scraper social:r2-push -- --date {Wed}    # family assets
  pnpm --filter @sg-today/scraper social:r2-push -- --date {Thu}    # live-music assets
  pnpm --filter @sg-today/scraper social:r2-push -- --date {Fri}    # weekend-essentials assets
  pnpm --filter @sg-today/scraper social:r2-push -- --date {Sun}    # next-week assets

  # 2. Watch the four reels yourself, then schedule them. IG publishes
  #    UNATTENDED at its slot, so this is the last human gate.
  /sg-today-ig-schedule                                             # all six IG reels

  # 3. The other platforms stay manual (CDP composer, stops before Share).
  /sg-today-social-publish {Mon date} week-preview                  # RedNote only (FB / Threads: manual)
  ...etc per theme
```

## Optional flags

| Flag | Effect |
|---|---|
| `--date YYYY-MM-DD` | Override `release_date`. Must be a Monday. publish_dates derive from this. |
| `--themes a,b,c` | Restrict to a subset of {week-preview, tech, family, live-music, weekend-essentials, next-week}. Phase A still iterates in canonical order; this flag drops names. Useful for partial retries. |
| `--dry-run` | Print the resolved plan and exit. No queries, nothing written. |
| `--force` | Re-select even where a finished `caption.md` already exists (default is to skip those). |

These are the flags `pnpm social:phase-a` parses; there are no others.

**No single-theme positional arg.** This skill is `weekly-batch` — name commits to batch semantics. For single-theme, use `/sg-today-rednote <theme>` + `/sg-today-instagram <theme>` directly.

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

- **Does not call `pnpm generate:social`.** That hits the deprecated LAYOUTS fallback.
- **Does not render new images for FB or Threads.** They reuse `instagram/{theme}/` images, posted by hand — neither has publish automation.
- **Does not push to R2.** Use `pnpm social:r2-push` or `/sg-today-social-sync` after captions are reviewed.
- **Does not publish to any platform.** Use `/sg-today-social-publish` per theme.
- **Does not parallelise Phase A theme generation.** Sub-agents running selection in parallel would all see an empty dedup set → defeat the −5 penalty entirely. Phase A is mandatorily serial.
- **Does not run a single theme.** Use `/sg-today-rednote <theme>` + `/sg-today-instagram <theme>` directly.
- **Does not generate `weekend-guide`.** Not part of the weekly cadence — Friday's weekend-essentials already covers the weekend. For an ad-hoc one, use the single-theme skills.
- **Does not anchor to today.** Release date is always next Monday in SGT. Each theme's publish date is derived from that anchor + theme offset.
- **Does not pile all 6 themes into one folder.** Each theme writes to its own publish-date directory matching the `overview.md` §2 cadence and `sg-today-social-publish`'s date-walking convention.
- **Does not treat the renderer's Phase B self-audit as the final gate.** Phase D's independent audit is mandatory; a run with an unresolved Phase D FAIL is NOT complete, regardless of what the renderer self-reported.

## Source of truth

- Theme set + cadence: `docs/marketing/strategy/overview.md` §2 Social Media Strategy "Content schedule" table.
- Persona + tag rules per platform: `docs/marketing/strategy/overview.md` §2.
- Cross-post dedup mechanism: `apps/scraper/src/social/query.ts` — `loadRecentSelectedUrls` + the `-5` branch in `scoreEvent`. Tests in `apps/scraper/src/social/__tests__/query-window-dedup.test.ts`.
- Event selection floors (future-only, cluster cap, image quality): rednote + instagram SKILL.md "Workflow" sections.
- Shared measurement for renderers: `apps/scraper/src/social/text-metrics.ts` (exact width, per-stack calibration) + `render-kit.ts` (type floors; its `visualLen`/`textWidth` are the superseded estimators) + `contrast.ts` (colour) + `glyph-raster.ts` (the librsvg ground-truth instrument). Tests: `__tests__/text-metrics.test.ts`, `__tests__/render-kit.test.ts`, `__tests__/contrast.test.ts`.
- Derived event facts: `apps/scraper/src/social/event-facts.ts` (`priceFact`, `isNonSingapore`, `localizeVenueZh` / `VENUE_ZH`). Tests: `__tests__/event-facts.test.ts`.
- FB / Threads caption.md file format: `sg-today-social-publish`'s `scripts/parse_caption.py` (`--platform facebook|threads`) is the reference extractor, though that skill only publishes RedNote.
- Output directory convention: `apps/scraper/output/social/{publish_date}/{platform}/{theme}/`.
- Phase A implementation: `apps/scraper/src/social/phase-a.ts` (logic, unit-tested) + `apps/scraper/scripts/social-phase-a.ts` (`pnpm social:phase-a`). Job list derives from `BATCH_THEMES` + `eventTarget()`; `eventFloor()` is only the lint/audit threshold.
- Standing constraints: all four platforms get a caption; generation goes through the skills, never `pnpm generate:social`; RN takes ≤10 tags and never `#SGToday`.
