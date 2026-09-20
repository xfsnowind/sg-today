---
name: sg-today-instagram
description: Generate Instagram/Facebook vertical Reels by querying Supabase, composing each event slide as a bespoke P×S catalog SVG (Photo Treatment × Style Example) from `_shared/single-image-templates.md` at REEL SIZE (1080×1920) into a `reel/` subfolder, then composing a date-stamped reel-{date}.mp4 with a royalty-free audio bed. Image-unusable events are dropped during selection or rendered with a photo-light P×S combo (P14-encircled / S13-industrial-top-text). Writes an English caption — no AI image generation.
---

# SG Today — Instagram / Facebook Reel Generator

Produces a ready-to-publish **vertical Reel for Instagram and Facebook**: a set of bespoke **1080×1920 (9:16)** slides — one slide per selected event, plus a leading cover — composed into `reel-{date}.mp4` carrying a royalty-free audio bed, and an English caption with hashtags.

**Instagram + Facebook go reel-first (1080×1920). This skill no longer produces a 4:5 carousel.** RedNote keeps its own carousel format (see `sg-today-rednote`); FB reuses this skill's 1080×1920 slide set + reel at publish time.

**Pipeline at a glance:**

1. Fetch events from Supabase (general-audience selection, venue extraction, hi-res image enrichment).
2. **For every event, render a bespoke P×S catalog SVG → JPG at 1080×1920** into the `reel/` subfolder (`reel/01.jpg` … `reel/NN.jpg`). Pick a Photo Treatment `P01-P16` from the source photo's aspect/subject and a Style Example `S01-S14` from the event's tone — both defined in `../_shared/single-image-templates.md`. Each slide is its own complete SVG string (no shared header / footer / pill helpers across slides) with palette from `derivePaletteFromImage(base)`, **re-laid-out to FILL the taller 9:16 frame** (larger title block, taller photo, editorial body uses the extra vertical room). Vary combos across the set so adjacent slides don't share both P and S.
3. **Image-unusable handling.** Source image is null / 404 / `< 1KB` / placeholder filename, or aspect is pathological (`> 3.0` ultra-wide / `< 0.4` ultra-tall) → either drop the event (preferred — `selectEvents` already filters `image_url=null` at query time), or pick a **photo-light P×S combo** that treats the photo as a small decorative element (`P14-encircled` × `S05-mega-letter-frame`, `P10-centered` × `S13-industrial-top-text`). The legacy `LAYOUTS` module fallback is **deprecated** (see Step 2.E) — do not use it for new posts.
4. **Render the cover** as `reel/00-cover.jpg` at 1080×1920 (see Step 2.F).
5. **Compose the reel** — run `social:reel` to stitch `reel/*.jpg` into `reel-{date}.mp4` and mix in a per-theme audio bed (see Step 2.G).
6. Write the English caption + hashtags (and companion captions for rednote / facebook / threads).
7. Write `post.json`.
8. Self-audit every reel slide against the six-axis checklist (A–F), then report to the user.

**No AI image generation, no per-slide CTA pill, no shared SVG skeleton across slides.** A post is N event slides plus a leading `reel/00-cover.jpg` (mandatory for every multi-event compilation — see Step 2.F). Bases are the official source posters/photos already stored in `events.image_url` (the image-enricher upgrades each to its hi-res variant before composition). Each event slide is a deterministic SVG → JPG render (sharp `.jpeg({ quality: 85, progressive: true, mozjpeg: true })`) — identical inputs produce identical output across runs.

## Output Location

`apps/scraper/output/social/{YYYY-MM-DD}/instagram/{theme}/`

Files written:
- `reel/00-cover.jpg`, `reel/01.jpg` … `reel/NN.jpg` — the bespoke 1080×1920 slides (numeric sort = play order);
- `reel-{date}.mp4` — the composed Reel with its audio bed, date-stamped so the file stays identifiable when downloaded;
- `caption.md`, `post.json`.

No top-level 4:5 `cover.jpg` / `event-*.jpg` — Instagram/Facebook are reel-first (1080×1920). The `reel/` slides double as the Reel frames AND the vertical images you can post to the feed/stories.

## Themes

| User input | theme | dateFilter | categoryFilter | valueBias |
|-----------|-------|------------|----------------|-----------|
| `weekend essentials` / `weekend picks` | `weekend-essentials` | weekend | **all** | free (+1 soft boost) |
| `weekend` / `weekend guide` | `weekend-guide` | weekend | all | value |
| `week` / `week preview` | `week-preview` | week | all | balanced |
| `tech` | `tech` | week | **tech** | balanced |
| `family` | `family` | weekend-lookahead | family | balanced |
| `live music` / `concert` / `festival` | `live-music` | weekend-lookahead | **music** | value |
| `next week` / `next-week` | `next-week` | next-week | all | balanced |
| `batch` | runs the 6 cadence themes (week-preview + tech + family + live-music + weekend-essentials + next-week) | — | — | — |
| (no args) | `weekend-essentials` | — | — | — |

Source of truth: `apps/scraper/src/social/types.ts` (`THEMES`).

**Free is a soft signal, never a hard filter** — applies to ALL themes including `weekend-essentials`. The bias gives free events a small score boost (`free` +1 / `balanced` +1 / `value` +0) but never excludes paid picks at query time. A marquee concert / signature-venue exhibition routinely earns a slot when its photo + venue + audience-bonus stack outscores. Full rule and reasoning: `docs/marketing/strategy/overview.md` → "Event selection — shared scoring rules across platforms".

**Free is nice-to-have, not a target count.** `valueBias=free` is a soft `+1` score boost — intentionally small. The carousel may still lean budget-friendly because free events get the nudge, but the output mix is whatever the score ranking produces. There is no required free/paid ratio, no requirement to include any paid event, and no requirement to include any free event. If the ranked top N for the date window happens to be all free, ship all free; if a signature-venue paid show outscores three of the free picks, ship the paid show in their place. Write the caption to reflect whatever the carousel actually contains — don't headline a price claim ("$0 weekend" / "every one free") unless the carousel actually delivers it.

**Event count has a TARGET and a FLOOR, and they are different numbers.** Read both from `src/social/types.ts` — never hardcode:

- `eventTarget(theme, "instagram")` = **14** (tech: 6) — what to aim for. **14 events + `reel/00-cover.jpg` = 15 frames**, the owner's "15 pics, as many as possible" (2026-09-05). The reel runs **29.0s** at the default 2.4s/frame with 0.5s crossfades; every audio bed is ≥57.8s so the track picker is unaffected.
- `eventFloor(theme, "instagram")` = **9** (tech: 6) — the only number that makes the post invalid. `social:image-lint` and a fresh audit FAIL below it.

So: aim for 14, backfill from the wider candidate pool if lead-time / cluster-cap / image-quality filtering drains the set (`queryEvents` is called with `max * 3` candidates for exactly this), widen the date window before relaxing the cluster cap. **But a 12-slide reel is valid output, not a defect** — do not pad to reach 14 by duplicating an event or splitting one across two slides. Shipping under **9** is the defect. `tech` stays at 6 for both numbers because its category pool cannot honestly fill more."

Optional flags the user may specify:
- `--max-events N` — event count per post (default = `eventTarget` = 14, tech 6; the FLOOR is 9, tech 6). Raising above the target is allowed; going below the floor is not for normal generation.
- `--date YYYY-MM-DD` — override the reference date for the date filter.

## Event Selection — persona-driven (local SG citizen / Malaysian / SEA expat)

### Audience persona

**Who reads Instagram / Facebook / Threads posts about Singapore?** Mostly:

1. **Local Singaporeans**, ages 18–45 — born here or PR — looking for "what's on this weekend in my neighbourhood".
2. **Malaysian / regional commuters** (JB-side residents working in SG, regular cross-border visitors).
3. **Long-term expats from SEA / Europe / North America** working in SG — professionals, families, teachers, students at international schools.

They search Instagram / Google for: `things to do in singapore`, `free events sg`, `workshops singapore`, `weekend plans`, `family-friendly singapore`, `local hawker fest`.

### What this persona is drawn to (boost score)

| Signal | Example events | Why |
|---|---|---|
| **Local hawker / food festivals** | Maxwell Food Centre 50th, hawker pop-ups, kopitiam events | Local foodie pride; cross-platform-shareable |
| **Free outdoor / nature** | NParks community walks, Gardens by the Bay free programmes, East Coast Park runs, MacRitchie hikes | "Get out of HDB" weekend default |
| **Indie / English-language live music** | Esplanade Beautiful Sunday, Singapore Symphony free outdoor, local-band gigs at Aliwal Arts Centre | Discovery-mode IG content |
| **Community / civic events** | NLB English talks, `Coffee with a Cop` neighbourhood meetups, RC kampung-spirit fests | Affirms "Singapore as home" |
| **English workshops** | bookbinding, ceramic-throwing, urban-sketching, plant-propagation, cooking | "Skills weekend" tone |
| **Family / kid hands-on** | NLB English storytime, museum kids' programmes, kids' yoga | Local parents segment |
| **National / heritage events** | NDP rehearsals, Heritage Festival walking tours, Singapore Night Festival | Civic pride |
| **Local sports / fitness** | park runs, sailing club open days, bouldering events, kayaking | Active local segment |

### What this persona is NOT drawn to (skip or de-prioritise)

- Pure CJK-language events without English subtitles (Chinese-only Chinese opera, 中文绘本) — narrow audience.
- High-priced K-pop concerts (less hype on IG/Threads than on rednote — local IG users prefer indie / local gigs).
- "Touristy" Sentosa / MBS / Gardens-by-the-Bay paid-attraction posts (locals already know; expats already went).
- Pure Chinese New Year / Mid-Autumn cultural events targeted at Chinese community (unless framed for multicultural discovery).

### How to apply during selection

Use `audience: "general"` when calling `selectEvents()`. There is **no Chinese-friendly bonus** — picks are driven purely by the theme's value bias (weekend-essentials → free events, weekend-guide → marquee paid events at signature venues, etc.). Beyond the automated query, when you have a tie or are picking the highlight event, **apply the persona table above** as a tiebreaker.

For the symmetric Xiaohongshu behaviour see `sg-today-rednote` SKILL.md — the two skills should produce **demonstrably different** event lists for the same theme on the same day. If they don't, the persona separation has failed.

Source: `apps/scraper/src/social/query.ts` (`selectEvents`).

### Topic-cluster cap (mandatory)

A reader scrolling 9 slides expects a *guide*, not a campaign. Across the 9 selected events:

- **No single topic cluster may appear in more than 2 slides.** Cluster by the **event's primary activity**, not by the campaign tag it carries. World Book Day (WBD2026) is a *campaign*, not a cluster — `Read English`, `Little Bookworm Club`, `Book launch: …`, `Author meet-and-greet` are all the same cluster (*reading / books*) even though their titles differ.
- Concrete clusters to police: `reading / books / book launch / library storytime`, `language learning`, `temple / religious open-house`, `craft`, `food market`, `tour / walk`, `concert / live music`.
- **How to enforce during selection.** After `queryEvents()` returns the ranked list, walk it in order and assign each candidate a cluster label. If the running count for that cluster is already 2, skip the candidate and pull the next one. Keep going until you have the 9-event floor. If the pool drains, widen the date window first — and only as a last resort relax the cluster cap so the 9-event floor is met (a cluster-3 slide is preferable to shipping fewer than 9). **Never lower the count below 9 to keep the cluster cap.**
- **Why this matters.** Instagram readers swipe through a carousel to *discover variety*. 3+ reading events in a weekend guide reads as "we couldn't find anything else," not "here are the best weekend picks." Visual variety from P×S diversity can't rescue topical monotony.

Document the cluster assignment in the one-shot render script as a comment block above the `events` array, so a self-audit can verify the cap held.

## Workflow

### Step 1 — Fetch events from Supabase

**Future-events-only rule (mandatory).** A post published on release date `R` must include only events whose `event_date >= R`. Past events (`event_date < R`) are excluded even if they would otherwise score highly. Concrete checks before composing slides:

- The output directory `apps/scraper/output/social/{YYYY-MM-DD}/` IS the release date `R`. Use that date as the cutoff.
- For each event, compute `weekday(event_date)` from the real ISO date — never infer the weekday from a free-form string like `"Mon, 1:30 pm"`.
- If after filtering you have fewer than the 9-event floor, expand the date window (and, last resort, relax the cluster cap) to backfill up to 9 — never ship fewer than 9, and never backfill with past events.

**How the rule is mechanically enforced.** Three layers stack so a regression at any one layer is caught by the next:

1. **Window math (`computeDateWindow`)** — clamps `start` to `>= releaseDate` in the `week` filter. Verified by `tests/social/query-date-window.test.ts`.
2. **Caller plumbing (`generate.ts`)** — passes the post directory date as `releaseDate` to `queryEvents`. NOT `new Date()` — the post date and today can differ (e.g. Tue generation for Wed publish).
3. **Defence-in-depth assert (`queryEvents`)** — after the Supabase fetch, throws if any returned row has `start_time < releaseDate`. This is the last gate; if it ever fires, layer 1 or 2 drifted again and the future-events-only claim has been silently violated.

**Stop using today as the baseline.** Whenever the prep / render skill code calls `new Date()` to decide what's "future", that's the bug shape. Use the directory date instead — that's what the reader sees as "now" when they swipe the post.

**Hardcoded prep scripts MUST call `assertEventsAreFuture` before writing manifest.json.** Prep scripts (`apps/scraper/scripts/_prep-*.mjs`, gitignored) routinely hardcode an event list copied from a previous date's prep without revalidating dates, BYPASSING `queryEvents` and its built-in guard. Whenever you write a prep / render script that constructs an event list by hand (not via `queryEvents`), end the script with:

```ts
import { assertEventsAreFuture } from "../src/social/query.js";

const RELEASE = "2026-05-20"; // ← MUST be the parent output dir name
assertEventsAreFuture(events, RELEASE, "_prep-2026-05-20-instagram-family");
```

The helper throws with a labelled count + first 3 violations if any event has `start_time < releaseDate`. Run it BEFORE any image download / SVG render / manifest write — failing fast saves a 30-second image download loop on a broken event list.

**Lead-time buffer (mandatory).** Future is not enough — the event must also be **far enough in the future for the reader to act**. Treat the release datetime as `R` = the directory date at that theme's actual
publish slot: **Mon/Wed 08:00, Fri/Sun 17:30 SGT** (source of truth:
`workers/ig-publisher/src/slots.ts`). The Friday/Sunday evening slots leave far
less lead time than a morning one, which is exactly why the buffer is computed
from the real slot rather than a blanket 09:00. For each candidate:

```
event.start_time >= R + 12 hours
```

Reject events with `< 12h` of lead time even if their `start_time` is technically after `R`. Same-day-evening events (`Wed 8 PM` from a Wed-morning post = +11h) typically fail this test and must be replaced with a later instance of the same series.

**Exceptions:**

- **Multi-day events / exhibitions / running tours**: use `end_time >= R + 12h` instead. Frame the schedule as the date range, not a single moment that's already passed.
- **Recurring series**: pick the next future occurrence whose `start_time >= R + 12h`. Query Supabase for the next session, not the series-first start. Display that occurrence's date on the slide.

See `../_shared/social-post-self-audit.md` Pre-flight #4 for the full anti-pattern catalog.

Run a one-off tsx script to call `queryEvents()` and `toSelectedEvent()` with `audience: "general"`. The query helper does three things:

1. **Selects events** by date filter / category / value bias. The `dateFilter` (`week`, `weekend`, `next-week`, `today`) enforces `start_time >= releaseDate` (the post directory date you passed in, NOT today). If you forget to pass `releaseDate` in the options bag, it falls back to `SIMULATE_DATE`, then to today's SGT date — that fallback is convenient for one-off scripts but **incorrect for normal generation**: a Tue script writing a Wed post must use Wed as the baseline. See `computeDateWindow` in `query.ts` for the exact window math. The defence-in-depth assert in `queryEvents` will throw if any past event somehow slips through; trust the throw, fix the caller.
2. **Extracts venue** (`extractVenueFromDescription`) — many events have `venue_id = NULL` but encode the venue inside `events.description` in a recognisable shape (sistic short-line, sportshub trailing parens, onepa CC parens, nlb `📍 Library —`). Falls back to `"Singapore"` only when no rule matches.
3. **Enriches image_url** (`resolveBestImage` in `image-enricher.ts`) — fetches each selected event's source detail page and pulls a higher-resolution hero. On any failure the original `image_url` is preserved.

```bash
cd apps/scraper && pnpm exec tsx --env-file=../../.env -e '
  (async () => {
    const { THEMES } = await import("./src/social/types.js");
    const { queryEvents, toSelectedEvent } = await import("./src/social/query.js");
    const theme = process.argv[1];
    const maxEvents = parseInt(process.argv[2] ?? "14", 10);   // eventTarget("<theme>", "instagram")
    const { events, dateRange } = await queryEvents(THEMES[theme], maxEvents, "general");
    console.log(JSON.stringify({ theme, dateRange, events: events.map(toSelectedEvent) }, null, 2));
  })();
' weekend-guide 9
```

Capture stdout — that is the canonical event list for this run. Each `SelectedEvent` carries `title`, `venue` (already extracted), `time`, `price`, `category`, `source_url`, `image_url` (already enriched), `is_free`. See `apps/scraper/src/social/types.ts`.

Download each event's enriched `image_url` to `raw/event-{i+1}.jpg` for use as the base in Step 2.

### Step 2 — Render each event slide as a bespoke P×S catalog SVG (at reel size)

**Canvas is 1080×1920 (9:16, `const W = 1080; const H = 1920`) — the reel frame.** Every design rule below still applies (all the width-based sizing math is unchanged — the canvas is still 1080 wide), but you have MORE vertical room than the old 4:5 carousel: fill it. A 9:16 slide is a taller title block + a taller hero photo + the editorial body using the extra room + a footer CTA bar pinned to the bottom edge — no empty bands. The canonical worked example is `apps/scraper/scripts/_render-2026-07-05-instagram-next-week-reel.mjs` (gitignored): same design language as the 4:5 render, `H = 1920`, layout re-flowed to fill the frame.

**This is the default and only rendering path for event slides whose source photo is usable.** For every event:

1. Read the source photo's aspect ratio via `sharp(base).metadata()`.
2. Pick a **Photo Treatment** `P01-P16` from Step 2.A (driven by photo signals).
3. Pick a **Style Example** `S01-S14` from Step 2.B (driven by event tone).
4. Cross-check incompatibility per Step 2.C; reroll if the combo clashes.
5. **Compose the editorial body slot** (see "Editorial body slot" below) — extract 3-5 hooks / cast list / pull-quote from the event's `description` / `category` / `venue`. This is mandatory content, not optional flourish.
6. Write a complete, self-contained 1080×1920 SVG string for this slide. Inline the base64-encoded photo. Rasterise via sharp.
7. Save as `reel/{NN}.jpg` (zero-padded, 1-based — `reel/01.jpg`, `reel/02.jpg`, …).

**P×S combos can repeat across the carousel — and often should.** If 3 events naturally want `P10-centered × S01-cover-classic` (saturated marquee treatment), use it 3 times. As long as each slide carries different event-specific bullets (`WHAT TO BRING` / `TRAIL FACTS` / `WHY THIS?`) + pull-quotes, the chassis can repeat. **The constraint is "no shared visual skeleton" (Pre-flight #5), not "no repeated P×S".** Force-diversifying chassis when the cargo can carry the variety wastes render budget and degrades each slide.

### Editorial body slot (mandatory)

Every slide carries event-specific copy *beyond* hero photo + title + schedule + `sgtoday.sg`. A slide without it reads as a stub — visually finished but giving the reader no reason to pause. Pick one of three forms per slide; mixing forms across the carousel is fine and encouraged:

- **Bullet list of 3-5 hooks.** `WHY THIS? / WHAT TO BRING / TRAIL FACTS / WHAT YOU GET / WHY GO / WHAT YOU'LL DO`. Each bullet ≤ 28 chars Latin. Write from the event description, not generic — `Water bottle · Walking shoes · Insect repellent · Hat & sunscreen` (Nature Walk) survives where `Bring nothing` (generic) does not.
- **Cast / line-up / programme strip.** Concerts → 5-8 small artist portraits or name pills. Workshops → trainer name + credential line. Exhibitions → 2-3 work titles or curator name.
- **Pull-quote / curator's note / one-line tip.** 1-3 italic lines, ≤ 120 chars total. `"One hour. One trail. One green pause."` works because it sets a mood the bullet list can't.

**Source data**: `SelectedEvent.description` is the original scraped body — extract 3-5 specific facts from it (truncate sentences to fit). If `description` is short / generic (one-liner from the source), upgrade with category-appropriate defaults: workshops → `WHAT YOU'LL DO` list of 3 verbs; nature → `WHAT TO BRING`; concerts → `LINE-UP` from the title's parenthetical or venue's lineup page. **Do not** invent specifics that aren't in the source.

**Failure mode this rule prevents:** every slide is hero photo + Latin title + 3-column `WHEN/WHERE/COST` strip + `→ sgtoday.sg` and stops there, leaving 400-500px of empty whitespace in the middle. Without the editorial body slot a carousel reads as a placeholder; with it (3-bullet `WHAT YOU'LL DO` / `WHAT TO BRING` / `TRAIL FACTS` block + one-line italic pull-quote) the same chassis renders as 8 distinct cards.

**Catalog reference:** `../_shared/single-image-templates.md` — 16 photo treatments + 14 style examples, each with `Best when / Avoid when / Frame ratio / What to borrow` rules. Thumbnails live under `../_shared/template-thumbs/<slug>.jpg` — that directory is the canonical visual reference. **Always re-read the thumbnail before writing the SVG for a combo** so the renderer actually matches the catalog entry (S09 has pink daisies + handwritten title + tilted strips; if your S09 has none of those, the renderer doesn't match S09).

**Each slide writes its own complete SVG.** Each combo's renderer produces its own structural composition, not the same composition with a different photo and palette. Each combo decides independently:

- Title position (top-left / centred / corner-stacked / vertical / cross-seam / spread-letterspaced).
- Schedule expression (pill / typographic line / inset dark strip / embedded in color block / no pill at all).
- Footer form (pill CTA / typographic strip / corner badge / 4-column tag bar / handwritten signature line / none of the above).
- Decoration kit (per the chosen S-example's "what to borrow" line).
- Whether a top "SG TODAY · NN/08" kicker even exists. Most combos do NOT want one — the kicker is just one Style Example's idiom (roughly `S01` / `S03`), not a universal slide convention.

**The line between "shared helper" (allowed) and "shared visual skeleton" (forbidden).** This is THE rule that decides whether the carousel reads as visually varied or as "one design with palette variants".

- **Allowed — pure utility helpers, NOT emitting structural SVG nodes:**
  - `derivePaletteFromImage(base)` — palette derivation.
  - `weekdayEn(dateISO)` / `formatPriceEn(event)` — string formatting.
  - `embedAsBase64(buffer)` — `data:image/jpeg;base64,…` URI construction.
  - `escapeXml(text)` — `&` → `&amp;` etc.
  - `wrapByWidth(text, fs, maxWidth, {family, weight})` from `src/social/render-harness.js` — wraps by MEASURED width, not a character count. (The `wrapLatin` this line used to name never existed in a shared module, so every renderer wrote its own; six variants shipped and none was correct on mixed CJK/Latin.)
  - Font-family constants, colour-math utilities, aspect-ratio math.
  - `sharp(svgBuffer).png().toBuffer()` — rasterisation.
- **Forbidden — anything that emits SVG node strings reused across combos:**
  - `renderTopKicker(palette, index, total)` returning `<g><text …>SG TODAY · NN/08</text><text …>CATEGORY</text></g>`. **No.** If 8 renderers each call this and put it at `x=80,y=80`, you've built a shared visual skeleton.
  - `renderSchedulePill(timeEn, palette)` returning a `<g><rect…/><text…/></g>`. **No.** The schedule's *form* is a per-combo decision.
  - `renderFooterStrip(palette, brandUrl)` returning the bottom `SG TODAY · NN/08 · Visit sgtoday.sg` bar. **No.** The footer's form is a per-combo decision.
  - `renderSchedulePillAt(x, y, …)` — same thing with parameters. The parameters don't save it; if the pill's *shape and idiom* is identical across renderers, it's a shared skeleton.

**The litmus test before you write code:** if I delete the photo and the palette from any two of your renderers, are the remaining SVG bodies copy-pastes of each other? If yes, the renderers share a skeleton and the carousel will read as same-shape-different-palette regardless of what the P×S slugs say in `post.json`. The combo slug is **not** the variation — the SVG body IS the variation.

**Concrete example of variation that satisfies the rule** (paraphrased from the catalog spec):

- `P15-diagonal × S04-color-block`: photo bleeds top-left, saturated brand-colour quadrilateral bleeds bottom-right, reversed Latin title sits diagonally inside the color block, schedule embedded as a reversed line inside the block (NO separate pill), no top kicker, footer is a single typographic line at the bottom edge without a backplate.
- `P10-centered × S13-industrial-top-text`: oversized Latin headline (180px+) owns the top 40% of canvas on a pale tinted background, letter-spaced bilingual sub-line beneath, photo contains the middle 50% as a horizontal band that bleeds left and right edges, schedule appears as a small dark inset strip overlapping the photo's bottom edge, no footer pill — the `sgtoday.sg` line is a 24px typographic line in the bottom margin.
- `P01-flat × S10-handwriting-note`: photo sits centred at 60% of canvas with generous margin, brush-style title sits *above* the photo in handwritten font on a faux-paper background, schedule and venue are handwritten lines beneath the photo with squiggly underline accents, `sgtoday.sg` ends the bottom handwritten line as part of the same brush gesture — no rect, no pill, no horizontal divider.

Three combos, three completely different SVG body shapes. Same constraints (title / schedule / `sgtoday.sg` / palette discipline) — different visual forms.

A self-contained SVG for one slide typically runs ~80–140 lines of SVG string when parameterised. You are rendering **N slides (default 9) for THIS run**, not all 16 × 14 theoretical combos — each slide picks one P×S and only that combo's SVG gets written.

**Helpers you actually call** (real, existing exports — not aspirational):

- `derivePaletteFromImage(base)` from `apps/scraper/src/social/layouts/auto-color.ts` — returns `{ palette, preset, brand }`. `palette` is a full `LayoutPalette` you can read individual keys off (`palette.brand`, `palette.ink`, `palette.paper`, `palette.surface`, `palette.accent`).
- `sharp(svgBuffer).png().toBuffer()` from sharp — rasterise the assembled SVG.
- For Instagram, schedule + title stay in English — no zh translation needed. Read straight off `SelectedEvent.title` and `SelectedEvent.time`.

There is **no `renderCatalogComposition()` function**. You write the SVG inline in your one-shot render script. Treat the catalog entry's "Frame ratio" and "Salience anchors" as authoritative; everything else flows from the chosen palette.

**Text overflow / clipping check** (mandatory — applies to EVERY text row, not just the title):

Latin event text — title, **sub-line**, schedule, venue, bullets, CTA — can be far longer than the visual width you allocated. The renderer has no automatic ellipsis or shrink-to-fit. You MUST verify EVERY `<text>` node fits the canvas before AND after rasterising.

- **Apply to title AND sub-line AND every other row.** The most common ship-blocker is NOT the title — it's the sub-line / subtitle. Titles get the most attention during design; sub-lines often inherit a font-size from another renderer and silently overflow when an event has a long subtitle. Example failure: `Python · for absolute beginners` at 76px serif rasterises **1039px** — it exceeds the 920px usable width on a 1080-margin-80 canvas, and both the leading `P` and trailing `s` are cut off. Worth noting which way the old shorthand erred here: `28 × 76 × 0.55 ≈ 1170px` came out **too wide**, because 0.55 is a lowercase average and this string is mostly lowercase. The estimate runs short on **bold caps**, not on Latin generally — `BOYNEXTDOOR` @108 rasterises 932px against an estimated 653px. Either way the estimate is not a measurement; the verdict here (too wide for the column) is unchanged.
- **Pick a font-size that fits the longest line, not an aspirational max.** For a 1080-wide canvas with 80px side margins (920px usable), a 92px Latin display font holds ~18 letters per line; a 76px sub-line holds ~22 letters; a 64px display ~26 letters; a 48px headline ~34 letters; a 40px schedule line ~41 letters. Long titles like `Claude Code Workshop: From Installation to Building Apps with AI` (60 chars) cannot live as a single line at any display size — they MUST wrap to 2-3 lines or get a shorter `titleEn` derived from the original.
- **Measure, do not estimate.** Width comes from `measureTextExact` and the largest fitting size from `fitFontSizeExact` (`src/social/text-metrics.ts`), with `family` on every call and `await calibrateFamily(stack, {weight})` once per stack first. The `chars × fontSize × 0.55` rule this section used to teach runs up to 30% short on bold Latin caps, which is how "it fit on paper but clipped on the slide" kept happening. Do **not** add a safety multiplier — if you want one, the stack is not calibrated. See `../_shared/single-image-templates.md` § "Text width, slide writing, and the shared helpers". If the measured width exceeds `canvasWidth - 2 * margin`, either: (a) drop the font-size by 20% and re-check; (b) call `wrapByWidth` to split into lines and stack them with `lineGap(fs)`; (c) shorten the text at the colon / hyphen / middle-dot (`Claude Code Workshop` is fine; the subtitle goes to the smaller sub-line). NEVER let a single-line `<text>` extend past the right margin — SVG does not clip to viewBox by default and the rasteriser cuts it off at the canvas edge.
- **Test the worst event in the batch first.** Identify the event with the longest title AND longest sub-line before you pick a font-size for that renderer. If you size your renderer to fit the longest text, every shorter text will look fine in the same renderer.
- **Post-render verification is MANDATORY** (not optional, not skippable for time): after `sharp().png().toBuffer()` for every slide, read the PNG back via the `Read` tool and visually confirm:
  - No character is half-visible at the left edge (look at the leading glyph of each line)
  - No character is half-visible at the right edge (look at the trailing glyph)
  - No descender / accent / quotation mark is cut at the bottom of the line
  - Sub-lines and schedule lines under wide chrome bars get checked too — not just the title
  If ANY edge is clipped → rewrite the renderer (shrink font, wrap, or shorten copy) and re-render. The post-render PNG read stays mandatory — exact measurement removes the arithmetic error but cannot see a substituted glyph, a `tspan` that inherited the wrong size, or text drawn outside the viewBox.

**Line-height & vertical rhythm** (mandatory — Axis F in self-audit):

Tight line-heights between schedule / venue / price / editorial heading / bullet rows make the entire cluster look like one block of compressed type. Force every adjacent text row to advance by ≥ `1.4 × max(fontSize)` between baselines:

```js
const LH = 1.4;
const gap = (fs) => Math.round(fs * LH);
// schedule 44px → y += 62
// bullet 26px → y += 37
// editorial heading 24px → y += 40 (extra breathing before first bullet)
```

Hard-coded `y` values that violate this rule (e.g. `<text y="1100">schedule</text>` followed by `<text y="1136">venue</text>` with both at 30-40px) **fail Axis F** and must be rewritten to use `y += gap(prevFs)` cursors. If the vertical budget overflows, delete a bullet or move the editorial slot — never compress line-height. **Common failure:** schedule (48px) + venue (28px) + editorial heading (22px) + first bullet (26px) packed in 200px with 30-50px gaps reads as one mashed block.

**Text bounding box MUST NOT intersect photo bounding box** (mandatory — Axis B.1 in self-audit):

The schedule / title / sub-slogan / editorial heading / bullets / pull-quote / CTA URL — none of them may have their rendered bounding rect intersect any `<image>` node's rendered rect. Even if the text is "readable" on the rendered PNG, the photo carries its own burned-in type (artist names, programme times, organiser logos) that fights the SVG type at thumbnail size and the reader cannot tell which number belongs to which layer.

Procedure: for each renderer, compute the photo's rect `(x, y, x+w, y+h)` and the text's rect — height ≈ `fontSize × 1.2`, and **width from `measureTextExact(text, fontSize, {family, weight, letterSpacing})`**, never from an em ratio (a ratio-based box reported two elements 90px apart that were actually touching). Assert zero intersection. If the schedule sits at `y=180` and the photo strip starts at `y=320` but extends `x=360..720` while the schedule's right edge runs to `x=1000`, the rects intersect — BLOCKING fail.

The only documented exception: a single reverse-text element layered on a photo with a darkening gradient between (e.g. `P02-edge-bleed × S14-dual-tone-stack`). Multiple chrome rows over a photo, or schedule text adjacent to a strip with no gradient, is not the exception.

**No `preserveAspectRatio="xMidYMid slice"` on event posters** (mandatory — Pre-flight #2 zero-crop rule):

Every event poster image MUST be rendered with `preserveAspectRatio="xMidYMid meet"` so the entire poster is visible (zero-crop). When the frame aspect doesn't match the source, **letterbox with `palette.paper` or `palette.ink`** — never crop. `slice` is only allowed on:

- The `cover.jpg` mosaic (multi-event cover slide).
- Pure decorative backdrop / blur layers, when the main photo is ALSO rendered on the same slide with `meet`.

Per-slide event renderers using `slice` to fit a square poster into a tall band cut off the artist names / dates / cast strip at the top or bottom — the reader loses the source poster's burned-in metadata.

Grep before rendering: `grep -n 'slice' apps/scraper/scripts/_render-<date>-<theme>.mjs` — every match must be in the cover renderer or a commented decorative-backdrop layer.

**Schedule font-size minimums** (mandatory):

The schedule + venue line is the *single most actionable* piece of metadata on the slide — the reader needs date, time, and venue at a glance. Tiny captions like `Sat 16 May · All Day` rendered at 22-28px lose against the hero photo and effectively waste the slide.

- Schedule + venue + price MUST render at ≥ **40px** on the 1080-wide canvas (≥ 36px is the absolute floor only when wrapped to 2+ lines for a long venue name; below that, re-design).
- The "WHEN / WHERE / COST" three-column metadata pattern with ~16px labels + ~22px values is **both too small** — readable on the raw PNG, illegible at IG feed thumbnail size. Fix: drop the all-caps label OR raise the value to 40-48px; never keep both at the small sizes.
- Visual weight target: schedule line ≥ 60% of the title's visual weight (font-size × stroke). A 96px bold title paired with a 28px regular schedule fails this — the eye reads the title, swipes past, and never absorbs the time/venue.
- This is enforced in `../_shared/social-post-self-audit.md` Axis A (font size & legibility) — the schedule line gets a dedicated minimum, not just "is the title big enough".
- **Make the 60% target structural, not aspirational.** Call `schedulePxFor(titleFs)` from `src/social/render-kit.ts` rather than retyping the formula — the floor there (40px) is the one specified for the 1080-wide canvas that actually ships, and a hand-copied `Math.max(44, …)` drifts from it. Then **check the returned value actually reaches a `<text font-size>`** — one renderer computed exactly that and never used it, printing a hardcoded 26px while the code read as compliant.
- **If the design splits schedule and venue onto two lines, BOTH are governed by this row.** The rubric's row is headed "Schedule + venue line": a secondary 30px / weight-400 venue caption fails it, even next to a compliant date line. Either raise it to ≥40px / weight ≥600 or merge the two into one compliant line. The only carve-out is a genuinely wrapped long venue name (36px absolute floor).
- **Latin-caps hero titles take the 36px/700 floor; a CJK hero title takes ≥72px at weight ≥800** on this 1080 canvas (the shared table is specified at 1200 wide). If shrink-to-fit would drop below it, "drop chrome, not type" — wrap to 2–3 lines.
- **These rules were all already written down and still shipped broken**, because nothing measured them: a 2026-09-05 sweep across 118 slides found ~68 under the 60% ratio, several on posts already scored "Axis A ✅". Measure every slide, cover included.

**Nothing on the slide may come from the poster image.** `description` / `category` / `venue` / `price` / `is_free` / `time` / `title` are the only sources. A time, host, support act, cast list, employer or job title that is legible on the artwork but absent from those fields **counts as invented** — print "See Official Page" instead, and never look it up on the web. Re-check this **after** any layout restructure and in `caption.md` / `post.json` too: unsourced copy has passed one audit and only surfaced when a later pass rewrote the slide around it.

**Post-render diversity check** (also runs as Pre-flight #5 in self-audit; doing it before rasterising every slide saves a render loop):

After writing the SVG body for each renderer, scan the 8 final SVG strings as plain text:
- Pick 4 fixed coordinate windows: top-left 0..240 × 0..240, top-right 960..1200 × 0..240, bottom-left 0..240 × 1260..1500, bottom-right 960..1200 × 1260..1500.
- For each window, list the `<text>` / `<rect>` nodes whose `x,y` falls inside.
- If ≥3 slides have the same nodes (same string content modulo `NN/08` index, same font-size, same fill colour, same position rounded to 20px) in the SAME corner window, the carousel has a shared visual skeleton. Rewrite the offending renderers to move the elements somewhere else for some slides — e.g. drop the top-left `SG TODAY · NN/08` on 3 of 8 slides and let those slides anchor the kicker somewhere completely different (corner badge, no kicker at all, slogan in place of kicker).

The target: across the 8-slide carousel, **no single chrome element appears in the same corner-window on more than 2 slides**.

#### Step 2.A — Photo Treatment (`P01-P16`) — driven by the source photo

Walk the table top-to-bottom; first matching row wins.

| Image / event signal | P-treatment candidates (in order) |
|---------------------|-----------------------------------|
| Source aspect ≥ 4:3 landscape **with multi-subject content** | `P04-strip-cut` → `P12-grid-split` → `P01-flat` |
| Source aspect ≥ 4:3 landscape, **single subject / poster** | `P01-flat` → `P02-edge-bleed` → `P10-centered` |
| Source aspect 1:1 or 4:5 near-square | `P10-centered` → `P01-flat` → `P02-edge-bleed` |
| Source aspect 3:4 portrait (or taller) | `P10-centered` → `P01-flat` → `P02-edge-bleed` |
| Two complementary source photos for the same event (requires `image_url_a` + `image_url_b`) | `P03-dual` → `P11-left-right` |
| Photo + descriptive body copy on opposite halves | `P11-left-right` |
| Three-act narrative or hero subject + side-rail copy | `P08-triptych` |
| Symmetric heritage object (porcelain, calligraphy, classical architecture) | `P09-mirror-symmetry` → `P10-centered` |
| "Then-and-now" mood / photography exhibition / cinema | `P06-stacked-dual-tone` |
| Tribute / curated multi-facet collection (anniversary, in-memoriam) | `P12-grid-split` → `P01-flat` |
| Poetic / lyrical / sparse poster (tea, calligraphy, garden walk) | `P13-scattered` |
| Biographical / profile with body copy that should wrap | `P14-encircled` |
| Energetic / cinematic motion (concert, sports, festival anniversary) | `P15-diagonal` |
| Soft / wellness / lifestyle flow (spring promo, yoga, garden tour) | `P16-curve` |
| Information-dense, saturate-the-feed weekly hero | `P07-full-bleed-text` → `P12-grid-split` → `P01-flat` |
| Experimental tone + landscape source with vertical depth | `P05-staggered` → `P04-strip-cut` |
| Image is unusable (`image_url` null, HTTP 4xx/5xx on fetch, file `< 1KB`, or filename matches `/placeholder\|default\|missing/i`) | Fall through to Step 2.E |
| Aspect ratio is pathological (`> 3.0` ultra-wide panorama, `< 0.4` ultra-tall) | Fall through to Step 2.E |
| Aspect is merely "unusual but within `[0.4, 3.0]`" (e.g. 16:9 widescreen, 2:3 portrait) | **Stay in P×S.** Pick `P10-centered` or `P01-flat` — both contain any aspect inside the frame |

P-treatments never fight the photo. If the only fit is `P04` / `P05` / `P15` but the photo is portrait or the subject is asymmetric, fall through to the next row rather than force-fit. When in doubt, `P10-centered` is the safest universal choice; `P01-flat` is the second safest.

#### Step 2.B — Style Example (`S01-S14`) — driven by event tone

Pick the aesthetic reference based on category / title keywords / venue. List candidates in priority order — pick the 1st unless that style was used on the adjacent slide (then fall through).

| Event signal | S-example candidates (in order) |
|--------------|----------------------------------|
| Family / kids / lifestyle / casual (`category=family`, or `is_free=true` + family keywords) | `S02-oval-frame` → `S10-handwriting-note` → `S01-cover-classic` |
| Workshop / class / hands-on (`category=workshops`) | `S10-handwriting-note` → `S11-handwriting-note-alt` → `S09-collage-strips` |
| Food / tasting / culinary (`category=food`) | `S10-handwriting-note` → `S02-oval-frame` → `S09-collage-strips` |
| Heritage / talks / literature / quiet cultural (`category=arts` + `heritage` / `lecture` / `talk` / `literature`) | `S05-mega-letter-frame` → `S07-edge-anchored` → `S12-side-edge-photo` |
| Exhibition / museum / gallery (`category=arts` + `exhibition` / `gallery` / `museum`) | `S03-quiet-grid` → `S13-industrial-top-text` → `S12-side-edge-photo` → `S07-edge-anchored` |
| Photography exhibition / cinema / film screening | `S14-dual-tone-stack` → `S03-quiet-grid` → `S04-color-block` |
| Civic / heritage / museum-of-progress / talks-of-record | `S13-industrial-top-text` → `S03-quiet-grid` → `S12-side-edge-photo` |
| K-pop / world tour / marquee concert (`category=music` + K-pop name or `world tour`) | `S04-color-block` → `S06-crossing-type` → `S01-cover-classic` |
| Local concert / live music (`category=music`, no K-pop markers) | `S06-crossing-type` → `S04-color-block` → `S01-cover-classic` |
| Outdoor / nature / destination (`category=sports` or venue contains `Sentosa` / `Gardens` / `Park` / `Bay`) | `S12-side-edge-photo` → `S03-quiet-grid` → `S02-oval-frame` |
| Marquee promo / launch / festival (`festival` / `sale` / `launch` / `celebration` in title) | `S04-color-block` → `S06-crossing-type` → `S09-collage-strips` |
| Information-dense weekly compilation / multi-tag hero | `S01-cover-classic` → `S08-edge-anchored-alt` → `S03-quiet-grid` |
| Generalist / fallback | `S01-cover-classic` → `S03-quiet-grid` → `S07-edge-anchored` |

#### Step 2.C — Compatibility check before rendering

Some `P × S` combos clash. Reject and reroll if any of these apply:

- `P02-edge-bleed × S05-mega-letter-frame` — four corner glyphs fight the bleed.
- `P04-strip-cut × S05-mega-letter-frame` — both want corner real estate.
- `P03-dual × S05 / S06 / S07` — anchors expect a single-frame photo.
- `P07-full-bleed-text × S03-quiet-grid` — saturation fights minimalism.
- `P13-scattered × S01-cover-classic` — scattered layout fights dense chrome rails.
- `P15-diagonal × S05-mega-letter-frame` — diagonal motion breaks the corner-glyph frame.
- `P16-curve × S04-color-block` — saturated block fights organic flow.

**Mechanical vetoes come first, and the library makes them.** Before any of the judgement calls below, two calls from `src/social/ps/index.ts` decide what the geometry itself refuses — run them per event, with the RAW photo's pixel size, before you write a line of the renderer:

```js
import { comboSuits, incompatibleCombos } from "../src/social/ps/index.js";
const slug = `${treatment}|${style}`;
const why = incompatibleCombos()[slug];                          // 4 pairings whose zones cannot meet
if (why !== undefined || !comboSuits(slug, { w: meta.width, h: meta.height })) reroll();
```

`comboSuits` also says no to `P11-left-right` on any source wider than 0.8:1 (a landscape photo in a half-column leaves a 300-400px void beside the type, whatever the style does — three Instagram slides in one week) and, for an event with no usable photo, to every style but the type-led five (`S04`, `S05`, `S06`, `S13`, `S14`). After the picks are in `post.json`, `pnpm --filter @sg-today/scraper social:check-combos -- <post dir>` re-runs the same verdicts against the raw photos and exits 1 on any that is not `ok`; Phase D runs it again as a gate. Neither call knows what a photo CONTAINS — the content vetoes below stay yours.

**Canonical pairings** (use these unless an explicit reason to vary): `P06-stacked-dual-tone × S14-dual-tone-stack`; `P08-triptych × S05-mega-letter-frame`; `P09-mirror-symmetry × S13-industrial-top-text` for civic / museum tone.

If the picked `P × S` is rejected, fall through to the 2nd-priority entry on whichever side caused the conflict.

**Vary compositions across the 8-slide carousel.** Even when 3 events hit the same row, pick the 2nd / 3rd choice on the duplicates so no two adjacent slides share BOTH the same P and the same S. Visual rhythm matters more than perfect 1st-choice fidelity.

Render the chosen P×S as a bespoke SVG → PNG. The zero-crop photo rule (`meet`, never `slice`) from Step 2's mandatory checks and the catalog's salience anchors both apply; the six-axis self-audit in Step 5 still applies.

**Write each slide through `writeSlide`, never your own `sharp(Buffer.from(svg))`** — it runs the placement checks and refuses to write on failure, so the check cannot be skipped. Import `escapeXml` / `wrapByWidth` / `containRect` / `lineGap` from the same module rather than writing your own; layout stays bespoke, these four do not. Call pattern, the rules that bite, and what the check decides versus leaves to you: `../_shared/single-image-templates.md` § "Text width, slide writing, and the shared helpers".

#### Step 2.D — One-shot render script skeleton

Write a one-shot `apps/scraper/scripts/_render-<date>-<theme>.mjs` (gitignored). The script imports real helpers, picks P×S per event, writes a self-contained SVG per slide, and rasterises:

```ts
import { readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { derivePaletteFromImage } from "../src/social/layouts/auto-color.js";
import { LAYOUTS } from "../src/social/layouts/index.js";
import { comboSuits, incompatibleCombos } from "../src/social/ps/index.js"; // mechanical vetoes — see Step 2.C
import type { SelectedEvent } from "../src/social/types.js";

const events: SelectedEvent[] = /* paste from Step 1 stdout */;
const OUT = `./output/social/{date}/instagram/{theme}`;

const KPOP_RE = /\b(ive|bts|blackpink|twice|seventeen|nct|exo|newjeans|itzy|aespa|stray kids|riize|le sserafim|gi-?dle|k-?pop|world tour)\b/i;

type P = "P01-flat"|"P02-edge-bleed"|"P03-dual"|"P04-strip-cut"|"P05-staggered"
       |"P06-stacked-dual-tone"|"P07-full-bleed-text"|"P08-triptych"
       |"P09-mirror-symmetry"|"P10-centered"|"P11-left-right"
       |"P12-grid-split"|"P13-scattered"|"P14-encircled"
       |"P15-diagonal"|"P16-curve";
type S = "S01-cover-classic"|"S02-oval-frame"|"S03-quiet-grid"|"S04-color-block"
       |"S05-mega-letter-frame"|"S06-crossing-type"|"S07-edge-anchored"
       |"S08-edge-anchored-alt"|"S09-collage-strips"|"S10-handwriting-note"
       |"S11-handwriting-note-alt"|"S12-side-edge-photo"
       |"S13-industrial-top-text"|"S14-dual-tone-stack";

function imageIsUnusable(e: SelectedEvent, bytes: number): boolean {
  return !e.image_url
    || /placeholder|default|missing/i.test(e.image_url)
    || bytes < 1024;
}

function isIncompatible(p: P, s: S): boolean {
  if (p === "P02-edge-bleed" && s === "S05-mega-letter-frame") return true;
  if (p === "P04-strip-cut" && s === "S05-mega-letter-frame") return true;
  if (p === "P03-dual" && (s === "S05-mega-letter-frame" || s === "S06-crossing-type" || s === "S07-edge-anchored")) return true;
  if (p === "P07-full-bleed-text" && s === "S03-quiet-grid") return true;
  if (p === "P13-scattered" && s === "S01-cover-classic") return true;
  if (p === "P15-diagonal" && s === "S05-mega-letter-frame") return true;
  if (p === "P16-curve" && s === "S04-color-block") return true;
  return false;
}

function pickTreatment(e: SelectedEvent, aspect: number, hasDual: boolean, prev: P | null): P | null {
  if (aspect > 3.0 || aspect < 0.4) return null;
  const t = (e.title ?? "").toLowerCase();
  const v = (e.venue ?? "").toLowerCase();
  const cats = e.category;
  const multiSubject = /family|group|ensemble|class|panorama|festival/.test(t);
  const moodyPhoto = cats.includes("arts") && /photography|cinema|film|exhibition/.test(t + " " + v);
  const symmetric = /porcelain|calligraphy|temple|ceremony|classical|symphony/.test(t);
  const energetic = KPOP_RE.test(t) || /concert|festival|launch|celebration|anniversary|sport/.test(t);
  const lyrical = /tea|zen|garden|literature|poetry|reading/.test(t);
  const tribute = /tribute|memorial|in memoriam|anniversary|retrospective/.test(t);
  const dense = /weekly|guide|round.?up|this week|10 events|top \d+/.test(t);
  const wellness = /yoga|wellness|mindfulness|spring|garden tour/.test(t);
  const biographical = /portrait|profile|interview|conversation with|featuring/.test(t);
  const experimental = /experimental|fringe|underground|film|cinema/.test(t);

  let candidates: P[];
  if (hasDual)                                  candidates = ["P03-dual", "P11-left-right"];
  else if (moodyPhoto)                          candidates = ["P06-stacked-dual-tone", "P10-centered", "P01-flat"];
  else if (symmetric)                           candidates = ["P09-mirror-symmetry", "P10-centered", "P01-flat"];
  else if (tribute)                             candidates = ["P12-grid-split", "P15-diagonal", "P01-flat"];
  else if (dense)                               candidates = ["P07-full-bleed-text", "P12-grid-split", "P01-flat"];
  else if (energetic)                           candidates = ["P15-diagonal", "P07-full-bleed-text", "P10-centered"];
  else if (lyrical)                             candidates = ["P13-scattered", "P16-curve", "P01-flat"];
  else if (wellness)                            candidates = ["P16-curve", "P10-centered", "P01-flat"];
  else if (biographical)                        candidates = ["P14-encircled", "P08-triptych", "P10-centered"];
  else if (aspect >= 1.33 && multiSubject)      candidates = ["P04-strip-cut", "P12-grid-split", "P01-flat"];
  else if (aspect >= 1.33 && experimental)      candidates = ["P05-staggered", "P04-strip-cut", "P01-flat"];
  else if (aspect >= 1.33)                      candidates = ["P01-flat", "P02-edge-bleed", "P10-centered"];
  else                                          candidates = ["P10-centered", "P01-flat", "P02-edge-bleed"];

  return candidates.find((c) => c !== prev) ?? candidates[0];
}

function pickStyle(e: SelectedEvent, prev: S | null): S {
  const t = (e.title ?? "").toLowerCase();
  const v = (e.venue ?? "").toLowerCase();
  const cats = e.category;
  let candidates: S[];

  if (cats.includes("workshops"))                                                candidates = ["S10-handwriting-note", "S11-handwriting-note-alt", "S09-collage-strips"];
  else if (cats.includes("food"))                                                candidates = ["S10-handwriting-note", "S02-oval-frame", "S09-collage-strips"];
  else if (cats.includes("family") || (e.is_free && /kids|family/.test(t)))      candidates = ["S02-oval-frame", "S10-handwriting-note", "S01-cover-classic"];
  else if (cats.includes("arts") && /heritage|lecture|talk|literature|history|civic/.test(t))
                                                                                 candidates = ["S13-industrial-top-text", "S05-mega-letter-frame", "S07-edge-anchored", "S12-side-edge-photo"];
  else if (cats.includes("arts") && /photography|cinema|film/.test(t + " " + v)) candidates = ["S14-dual-tone-stack", "S03-quiet-grid", "S04-color-block"];
  else if (cats.includes("arts") && /exhibition|gallery|museum/.test(t + " " + v))
                                                                                 candidates = ["S03-quiet-grid", "S13-industrial-top-text", "S12-side-edge-photo", "S07-edge-anchored"];
  else if (cats.includes("music") && KPOP_RE.test(t))                            candidates = ["S04-color-block", "S06-crossing-type", "S01-cover-classic"];
  else if (cats.includes("music"))                                               candidates = ["S06-crossing-type", "S04-color-block", "S01-cover-classic"];
  else if (cats.includes("sports") || /sentosa|gardens|park|bay/.test(v))        candidates = ["S12-side-edge-photo", "S03-quiet-grid", "S02-oval-frame"];
  else if (/festival|sale|launch|celebration/.test(t))                           candidates = ["S04-color-block", "S06-crossing-type", "S09-collage-strips"];
  else                                                                           candidates = ["S01-cover-classic", "S03-quiet-grid", "S07-edge-anchored"];

  return candidates.find((c) => c !== prev) ?? candidates[0];
}

function pickComposition(e: SelectedEvent, aspect: number, hasDual: boolean, prev: {treatment: P, style: S} | null) {
  const treatment = pickTreatment(e, aspect, hasDual, prev?.treatment ?? null);
  if (!treatment) return null;
  let style = pickStyle(e, prev?.style ?? null);
  if (isIncompatible(treatment, style)) {
    const fallbacks: S[] = ["S01-cover-classic", "S03-quiet-grid", "S09-collage-strips"];
    style = fallbacks.find((s) => !isIncompatible(treatment, s)) ?? "S01-cover-classic";
  }
  return { treatment, style };
}

// Each of these writes a complete self-contained SVG string for that P×S combo.
// NOT a shared template — the function's body is bespoke per combo, reflecting
// the catalog entry's frame rule + salience anchors + decoration kit.
async function renderP01FlatXS01CoverClassic(base: Buffer, ctx: SlideCtx): Promise<Buffer> { /* ~100 LOC */ }
async function renderP10CenteredXS03QuietGrid(base: Buffer, ctx: SlideCtx): Promise<Buffer> { /* ~100 LOC */ }
async function renderP15DiagonalXS04ColorBlock(base: Buffer, ctx: SlideCtx): Promise<Buffer> { /* ~100 LOC */ }
// ... add as needed for the combos this run picked

const renderers: Record<string, (base: Buffer, ctx: SlideCtx) => Promise<Buffer>> = {
  "P01-flat|S01-cover-classic": renderP01FlatXS01CoverClassic,
  "P10-centered|S03-quiet-grid": renderP10CenteredXS03QuietGrid,
  "P15-diagonal|S04-color-block": renderP15DiagonalXS04ColorBlock,
  // ...
};

interface SlideCtx {
  index: number;
  total: number;
  titleEn: string;
  venue: string;
  timeEn: string;       // raw English time straight off SelectedEvent.time
  price: string;
  brandUrl: "sgtoday.sg";
  palette: ReturnType<typeof derivePaletteFromImage> extends Promise<infer R> ? R extends { palette: infer P } ? P : never : never;
}

let prevComp: {treatment: P, style: S} | null = null;
for (let i = 0; i < events.length; i++) {
  const e = events[i];
  const base = readFileSync(`${OUT}/raw/event-${i + 1}.jpg`);
  const meta = await sharp(base).metadata();
  const aspect = (meta.width ?? 1) / (meta.height ?? 1);
  const hasDual = Boolean((e as any).image_url_a && (e as any).image_url_b);
  const { palette, preset, brand } = await derivePaletteFromImage(base);

  const ctx: SlideCtx = {
    index: i + 1,
    total: events.length,
    titleEn: e.title,
    venue: e.venue,
    timeEn: e.time,
    price: e.price,
    brandUrl: "sgtoday.sg",
    palette,
  };

  const comp = pickComposition(e, aspect, hasDual, prevComp);
  let buf: Buffer;
  let renderer: string;

  if (comp) {
    const key = `${comp.treatment}|${comp.style}`;
    const fn = renderers[key];
    if (!fn) throw new Error(`No renderer for ${key} — add one in this script.`);
    buf = await fn(base, ctx);
    renderer = `P×S: ${comp.treatment} × ${comp.style}`;
    prevComp = comp;
  } else {
    // Step 2.E fallback — only fires for unusable / pathological aspect.
    buf = await LAYOUTS.bubble(base, { /* LayoutContext fields */ } as any);
    renderer = `LAYOUTS fallback: bubble`;
  }

  writeFileSync(`${OUT}/event-${i + 1}.jpg`, buf);
  // Persist comp + renderer + preset + brand on events[i] for post.json.
}
```

The `renderers` map is the **only** place that grows: you add a new entry the first time a slide picks a combo you haven't rendered before in this run, and that entry writes the bespoke SVG for that combo (per the catalog spec). For an 8-slide carousel you typically add 4–8 entries — not 224. The render function for a single combo is ~80–140 LOC of SVG string when parameterised by `ctx`.

**Palette discipline.** The slide's brand colour MUST come from `palette.brand` (derived from the photo via `derivePaletteFromImage`), not a hand-picked hex. Build the slide's 3-colour system around it:

- **brand** — `palette.brand` itself.
- **ink** — `palette.ink` (a dark tinted-neutral of the brand, **not** pure black).
- **paper** — `palette.paper` (a very-light tint of the brand, **not** pure white).
- **accent** (optional, ≤1 element) — `palette.accent` for a single sticker / URL highlight.

Persist `palette_preset` and `palette_brand` on `events[i]` in `post.json` for retrospective analysis.

#### Step 2.E — `LAYOUTS` module fallback (DEPRECATED — do not use for new posts)

> **DEPRECATED.** The `LAYOUTS` module path is kept only for existing scraper-side smoke tests. **Do not use it for new posts.** Its template-driven chassis produces visibly "same-template" carousels that the P×S catalog path is designed to replace. Do NOT call the `pnpm generate:social` CLI that drove this path.
>
> **Replacement for image-unusable events.** When `image_url` is null / 404 / placeholder / `< 1KB`, OR aspect is outside `[0.4, 3.0]`, do ONE of the following — never fall through to `LAYOUTS`:
>
> 1. **Drop the event from the carousel** (preferred). `selectEvents` in `query.ts` already filters `image_url=null` at line 115. If your event got past that and the image still won't load, drop it from the candidate list and re-query for a backfill — never rendering it is better than rendering it badly.
> 2. **Pick a photo-light P×S combo** that treats the photo as a small decorative element rather than the canvas. Recommended pairs: `P14-encircled × S05-mega-letter-frame` (small circular photo, four corner glyphs do the design work), `P10-centered × S13-industrial-top-text` (small middle photo band, oversized type carries the slide), `P01-flat × S10-handwriting-note` (paper bg, handwritten title + meta — photo is incidental).
>
> The "Image is unusable" / "Aspect is pathological" rows in Step 2.A still apply — they now route to one of the above two responses, not to `LAYOUTS`.

`LAYOUTS[key](base, ctx)` from `apps/scraper/src/social/layouts/index.ts`. Seventeen styles ship — 16 photo-driven and 1 illustration-driven.

**Photo-driven** (use the event's `image_url` as the base):

| Key | Visual | Font | Best for |
|-----|--------|------|----------|
| `collage` | Magazine / scrapbook — circular cutout + cream paper + brand disc + brand-tinted secondary cutout | Baoli SC (clerical) | Strongest hero shot. Default for marquee events (concerts, exhibitions). |
| `overlay` | Full-bleed image (auto fit + blur letterbox) + bottom dark gradient + reversed text + Memphis confetti + edge tape on margins | Hiragino Sans (modern sans) | Photo-led events with a clean composition. |
| `block` | Top brand masthead + image (auto fit) + bottom frosted rounded card | Hiragino Sans | When the photo is busy; the card isolates type. |
| `whitespace` | Full-bleed image + text in the photo's natural negative space + brand-coloured stars + botanical sprig in margins | Yuanti SC (rounded) | Photographic bases with a clean top region (sky / wall / glass roof). **Avoid for promotional poster bases**. |
| `card` | Framed-card layout — image card + decorative halo (corner ribbon, hairline grid, micro accents) + meta row below | Hiragino Sans | Safe fallback if other layouts misbehave on a particular base. |
| `polaroid` | Centred polaroid card on paper bg with 4 washi tape strips + star + heart sticker decorations, `-3°` rotation, handwriting-style date | Hannotate SC (handwritten) | Single strong photographic event (food, candid scenes). |
| `editorial` | Magazine cover — huge ⅓-of-canvas headline left, image window bottom-right, oversize translucent issue number + decorative quote glyph | Songti SC (serif) | "Quiet" cultural events (talks, exhibitions, literature, theatre). |
| `frame` | Non-rotated polaroid: thick white frame around the full photo, title + meta in the paper margin + scattered margin stars + corner fleurette clusters | Songti SC | Cleaner / more usable polaroid alternative. Works for posters too. |
| `tape` | Photo "taped" to paper bg with two washi strips + scattered stars + heart doodles + squiggle underline, italic title above | Hannotate SC | Workshops, family events, casual outdoor activities — handmade journal feel. |
| `duotone` | Photo posterised to two colours (surface shadows + brand highlights) + Memphis confetti scatter + left-edge "TITLE" tape | Hiragino Sans | Strong unified colour identity. **Avoid for posters with on-poster type**. |
| `quote` | Darkened photo + giant brand-coloured Latin `"` + mirrored closing quote + issue badge + italic pull-quote title + side dot column | Songti SC | Cultural / talks / literature / theatre — events with a "voice". |
| `magazine` | Brand-coloured top masthead bar + huge editorial headline + photo bottom 60% + white info card | Songti SC | Generalist formal magazine cover. Works across event types. |
| `stamp` | Photo + giant rotated VISITED passport stamp + smaller DESTINATION stamp + dotted route line with airplane | Baoli SC | Travel / outdoor / "destination" events (Sentosa, parks, sailing). |
| `notebook` | Lined-notebook page (cream + ruled lines + red margin + binder holes) + photo "taped" diagonally + scattered sticker decorations + plant doodle + washi tape | Hannotate SC | Journaling vibe — workshops, casual outings, family activities. |
| `ribbon` | Full-bleed photo + diagonal brand-coloured ribbon banner (rotated -15°) + sparkle clusters at ribbon corners | Baoli SC | Marquee events that want immediate visual impact (concerts, festivals). |
| `clipping` | Newspaper-clipping aesthetic — aged paper + tilted photo + two-column body + 4-corner printer's-mark ornaments + issue stamps | Songti SC | Heritage, talks, literature, traditional crafts. **Avoid for K-pop / contemporary events**. |

**Illustration-driven** (the photo argument is ignored — use when there is no usable source image):

| Key | Visual | Font | Best for |
|-----|--------|------|----------|
| `bubble` | Soft saturated bg + sticker-bubble title (white fill + thick dark outline + drop shadow) + balloon bouquet illustration + yellow info card + LIMITED EVENT ribbon + QR sticker + scattered daisies/stars | Smiley Sans (trendy) | Warm / playful events — markets, family days, casual workshops, product launches. **Avoid for formal events**. |

##### `LAYOUTS` auto-pick decision matrix (within Step 2.E — fallback only)

Reached only when Step 2.A's "Image is unusable" or "Aspect is pathological" row triggered. Read each event's `category` / `title` / `venue` and walk the matrix top-to-bottom; first matching row wins. List candidates in priority order — pick the 1st choice unless that key was used on the previous slide (then fall through to the 2nd).

| Event signal | Layout candidates (in order) |
|--------------|------------------------------|
| Image unusable — only `bubble` is illustration-driven | `bubble` (only option; the query-time `image_url` pre-filter is the real safety net) |
| K-pop / world tour / marquee concert (`category=music` + K-pop name in title or `world tour` keyword) | `collage` → `ribbon` → `magazine` |
| Local concert / live music (`category=music`, no K-pop markers) | `magazine` → `overlay` → `collage` |
| Heritage / talks / literature / quiet cultural (`category=arts` + keywords like `heritage`, `lecture`, `talk`, `literature`) | `editorial` → `quote` → `clipping` |
| Exhibition / museum / gallery (`category=arts` + `exhibition` / `gallery` / `museum` in title or venue) | `frame` → `editorial` → `magazine` |
| Workshop / class / hands-on (`category=workshops`) | `notebook` → `tape` → `polaroid` |
| Family / kids / casual (`category=family`, or `is_free=true` + `kids` / `family` keywords) | `bubble` → `notebook` → `tape` |
| Food / tasting / culinary tour (`category=food`) | `polaroid` → `frame` → `tape` |
| Outdoor / nature / sailing / destination (`category=sports` or venue contains `Sentosa` / `Gardens` / `Park` / `Bay`) | `stamp` → `whitespace` → `frame` |
| Marquee promo / sale / launch / festival (`festival` / `sale` / `launch` / `celebration` in title) | `magazine` → `ribbon` → `collage` |
| Generalist / fallback (no clear signal) | `card` → `block` → `overlay` |

**Always pass `derivePaletteFromImage(base)` output as `ctx.palette`** — so the fallback path inherits the same event-driven palette discipline as the P×S path. See `apps/scraper/src/social/layouts/types.ts` for the `LayoutContext` shape and `apps/scraper/src/social/layouts/palettes.ts` for the named presets if you need to override individual keys.

### Step 2.F — Render a cover slide (mandatory for multi-event compilations)

Whenever the post is a **multi-event compilation** (= any theme with ≥ 2 event slides, which covers `weekend-essentials`, `weekend-guide`, `week-preview`, `family`, `next-week`), render an extra cover as **slide 0** of the reel, saved as `reel/00-cover.jpg`. Skip only for single-event posts.

**The cover is 1080×1920 (9:16), same as the event slides.** The C-template catalog below still drives the cover's *style* (which visual archetype fits this week's photos), but the layout must be **re-laid-out to fill the taller 9:16 frame** — e.g. C02's photo grid becomes a full-height mosaic behind a centred title band, C04's single hero fills more vertical space, C05's listing rows get the extra room. The catalog's fixed pixel geometry (e.g. `936×670` body boxes) is 4:5-era guidance; scale it up to 1920 tall. See `apps/scraper/scripts/_render-2026-07-05-instagram-next-week-reel.mjs` `renderCover()` for a worked 9:16 cover (full-bleed 2×4 mosaic + centred ink title band).

The cover is NOT a P×S composition. It picks ONE template from the **C-template catalog** in `../_shared/single-image-templates.md` (`Layer 3 — Cover Templates`) — geometry, font sizes, palette-token mapping, and "best for / avoid when" notes live there. This step only covers (a) how to pick a C-template, (b) the Instagram-specific language matching, and (c) the date-range rule that applies to every C-template.

**Pick dynamically — there is NO default template.** Run the signal-driven selector documented at the top of `Layer 3 — Cover Templates` (`Cover selection — dynamic, signal-driven`): compute `nDistinct` / `nSimilar` / `hasMarqueeHero` / `lowPhotoAppeal` from THIS post's photos, then walk the ordered decision list. Do not fall back to C02 by habit — C02 is one branch of the test, not the default.

**C-template menu — the branch the selector lands on:**

| Slug | Visual signature | Best for | Avoid when |
|---|---|---|---|
| `C02-grid-overlay` | Full-bleed photo grid + centred title overlay | Photo-rich weeks with ≥ 6 genuinely distinct, varied hero photos (selector branch 6). | Photos visually similar (identical NLB posters → reads as a typo; use C06/C05). Photos clash with the centred-title contrast. |
| `C03-duotone-gradient` | Dark mono field + giant serif title with italic accent, NO photo | Quiet weeks, slow-news weeks, text-driven announcements, "no good photos this week" fallbacks. | Single strong hero (use C04). 4+ photogenic events (use C06). |
| `C04-editorial-masthead` | Newspaper masthead + serif title + ONE big feature photo (event-1) | Single marquee post — one exhibition opening, one big concert, one festival headliner. Editorial / cultural voice. | No single photo strong enough to fill 936×670. Carousel has ≥ 8 photogenic events. |
| `C05-listing-programme` | Saturated band header + paper body + 3-5 text-ONLY listing rows | Information-dense compilations (NLB programmes, library / lecture series). Calendar-actionable but visually unarresting. | Photo-led carousels (concerts, festivals, food). Single-hero posts. Saturday weekend-guide. |
| `C06-photo-grid-stacked` | Top 60% = 2×2 photo grid (event-1..4 only); bottom 40% = solid title panel | Photo-rich weeks where 4 hero photos beat 8 cluttered ones. C02's overlay would clash with photo content. | Fewer than 4 photogenic events. You want all 8 photos on display (use C02). |
| `C07-swiss-color-block` | Split canvas, big Swiss-style numeral + word top, bold sans title bottom | Count-driven headlines (`9 picks`, `12 free events`). Modernist / design-conscious weeks. Mixed-source photos that look bad gridded. | No clear count headline. Photo-driven post. Brand voice needs warmth (Swiss reads cool). |
| `C01-photo-mosaic` | Legacy 3×3 with info-badge cell — kept as fallback only | Don't pick by default. Use only when C02's grid fails on visually-identical photo sets. | Default new posts — use C02 instead. |

**Vary across the run.** A weekly batch (week-preview + family + weekend-essentials + next-week) where every theme uses C02 produces 4 visually identical covers in the same feed. **Pick a different C-template for each theme** when the energy permits — e.g. week-preview → C03 (quiet announcement), family → C06 (4 kid-friendly photos), weekend-essentials → C02 (full grid), next-week → C05 (listing). The hard rule: no two consecutive themes in the same run use the same C-template unless the photo content genuinely demands it.

**Latin sizing — applies across every C-template that carries a serif title.** Latin runs wider per character than the CJK em, so cap Latin title L1/L2 sizes at the *Latin* side of the C-template's per-line spec (C02: 140px, C03: 156px, C04: 140px, C05: 116px, C06: 116px, C07: 96px sans) and let `fitFontSizeExact` settle the final size against the actual string. Those caps are calibrated for ~12-char strings like `8 Free Picks` / `This Weekend`; jumping to the CJK side (156-172px) will overflow. Do **not** re-derive the cap from an em ratio — the 0.55 figure this line used to quote is a lowercase average and runs 30% short on bold caps.

**Universal title-block contract — applies to every C-template:**

- **Kicker** (small uppercase eyebrow) — letter-spaced sans in `palette.brand`. Example: `THIS WEEKEND · SG TODAY`.
- **Title L1** — roman serif (Playfair Display) in `palette.paper` or `palette.ink` per the template's geometry. The factual head — `9 Picks` / `This Weekend` / `12 Things to Do`.
- **Title L2** — italic serif in `palette.brand`. The emotive accent — `This Weekend` / `in Singapore` / `Worth Your Time`.
- **Schedule subtitle** — the cover-wide date range (see "Date range" rule below). Example: `Sat 16 — Sun 17 May 2026 · Singapore`.
- **Tags row** — 3-4 category meta words, ` · ` separated, in `palette.accent` (e.g. `FOOD · ART · MARKETS · OUTDOORS`). Title-case or upper-case, never lower-case.
- **Bottom URL band / token** — `palette.ink` band (C02 / C06) or `palette.accent` band (C07) or no band (C03 / C04 / C05) — the URL token `sgtoday.sg` ALWAYS gets `palette.accent` colour + bolder weight + 4px larger size than the surrounding "More on" prefix per Axis E.3.

Apply `paint-order="stroke fill"` on stroked title glyphs (C02 / C06 only) so the stroke draws behind the fill for cleaner glyph interiors.

**Language matching — MANDATORY for Instagram:**

- Kicker, title L1 & L2, schedule subtitle, tags, CTA prefix — **all in English** for Instagram covers. Example schedule: `Sat 16 — Sun 17 May 2026 · Singapore`. Example CTA prefix: `More on`.
- This mirrors the per-slide English-language rule. Latin year + brand URL stay Latin (they already are).

**Date range — MANDATORY (cover schedule must start on or after the publish date):**

The schedule subtitle's range MUST start on or after the post's publish date — never before. The publish date is the `YYYY-MM-DD` folder under `apps/scraper/output/social/`: e.g. `2026-05-20/instagram/family/cover.jpg` publishes on Wed 2026-05-20, so the cover schedule cannot include Tue 2026-05-19 or anything earlier. The cover's job is to anchor the viewer on what is **ahead**, not recap a window that has already partly closed.

| Folder | Publish day | ✅ Valid schedule subtitle | ❌ Invalid (starts in the past) |
|---|---|---|---|
| `2026-05-18/instagram/week-preview` | Mon 18 May | `Mon 18 — Fri 22 May 2026` | `Sun 17 — Fri 22 May 2026` |
| `2026-05-20/instagram/family` | Wed 20 May | `Wed 20 — Fri 22 May 2026` | `Tue 19 — Fri 22 May 2026` |
| `2026-05-22/instagram/weekend-guide` | Fri 22 May | `Fri 22 — Sun 24 May 2026` | `Thu 21 — Sun 24 May 2026` |
| `2026-05-24/instagram/next-week` | Sun 24 May | `Mon 25 — Sun 31 May 2026` | `Sun 24 — Sun 31 May 2026` (next-week excludes the publish day itself) |

**Why this matters.** A cover that shows yesterday's date in its schedule reads as stale at first glance — the IG feed thumbnail is the first signal, and an already-passed date in the subtitle reads as "old news" and depresses save-and-share.

**How to compute the range.**

1. The **start date** = the publish date (folder name). For `next-week` theme, start = publish date + 1 day (next-week is intentionally forward-looking past today).
2. The **end date** = the latest event date in the carousel, capped at the end of the theme's window (e.g. weekend-guide caps at Sunday).
3. If start == end (single-day post): render the single day instead of a range, e.g. `Sat 23 May 2026` rather than `Sat 23 — Sat 23 May 2026`.
4. Individual slides DEEPER in the carousel may still include earlier sessions of recurring events (e.g. a workshop whose first run was last Saturday) — that's fine for the slide. The cover-only rule is about the *cover subtitle*, which functions as the post's headline date stamp.

**Photo selection per C-template:**

| C-template | Photos consumed |
|---|---|
| `C02-grid-overlay` | All event-N.jpg in carousel order (N = max_events, default 9). Visually strongest at index 0 (seeds palette). |
| `C03-duotone-gradient` | None — typographic only. Still pass `event-1.jpg` to `derivePaletteFromImage` for palette seeding even though no image is rendered. |
| `C04-editorial-masthead` | `event-1.jpg` only — the single hero. Must be the visually strongest. If it isn't, re-rank the carousel BEFORE rendering. |
| `C05-listing-programme` | None in the body. Still seed palette from `event-1.jpg`. |
| `C06-photo-grid-stacked` | `event-1.jpg`..`event-4.jpg` — the 4 visually strongest. Order matters: cell (0,0) seeds palette. |
| `C07-swiss-color-block` | None — type-led. Seed palette from `event-1.jpg`. |
| `C01-photo-mosaic` (legacy) | First 8 events + 1 info-badge cell. |

The first photo always seeds `palette.ink / paper / brand / accent` via `derivePaletteFromImage`, so **put the visually strongest event at index 0 regardless of C-template** — even templates that don't render a photo need a good palette seed.

**Palette is per-render, not fixed.** Every C-template's colour fields (`palette.ink`, `palette.paper`, `palette.brand`, `palette.accent`) come from `derivePaletteFromImage(event-1.jpg)` at render time — the reference thumbnails in `_shared/template-thumbs/` show ONE colour realisation each (aubergine + amber for C03, cream + brick for C04, burgundy + gold for C05, forest + cream for C06, teal + orange for C07), but the same template lands in a different palette on a different week. If a palette derived from event-1 reads too low-contrast for the chosen template (e.g. C07's split block needs strong `ink ↔ paper` contrast; C03's italic accent needs a saturated `brand` against the `ink` field), either swap to a more contrast-friendly C-template or pin the palette manually for that one cover via the renderer's `paletteOverride` param.

**Persist `cover: "reel/00-cover.jpg"` on `post.json` AND `cover_template: "C0X-slug"`** to mark which template was used. The `cover_template` field lets retrospective audits compare engagement across C-templates.

**Reference**: `apps/scraper/scripts/_render-<date>-...-reel.mjs` (gitignored, one-shot per post run) — renders all `reel/*.jpg` (cover + event slides) at 1080×1920 in one file. `apps/scraper/scripts/_render-2026-07-05-instagram-next-week-reel.mjs` is the worked example.

### Step 2.G — Compose the reel

The event slides (Step 2) and cover (Step 2.F) are already rendered at 1080×1920 into `reel/`. This step stitches them into the video:

```
pnpm --filter @sg-today/scraper social:reel -- --date <d> --platform instagram --theme <theme>
```

`social:reel` (`apps/scraper/src/social/reel.ts`) uses the `reel/` set **verbatim** in numeric-sort order (`00-cover.jpg` → `01.jpg` → … → `NN.jpg`), static-crossfading them into `reel-{date}.mp4` (date = the `--date` publish date), then mixing in a royalty-free **audio bed** chosen for the theme.

**Audio** (`src/social/reel-audio.ts`, tracks in `assets/audio/`): a Meta Sound
Collection track, `-c:v copy` so the video bitstream is never re-encoded (~19KB
added). A track is used **at most 3 times**, least-used first, and a repeat use
starts from a later offset so it does not sound identical. Anything that fails —
exhausted pool, ffmpeg error, unreadable manifest — leaves the reel silent, but
**reports it explicitly**: `generateReel` returns an `audio` outcome whose
`expected: false` marks a silence that should NOT have happened, the log line is
prefixed `⚠️  AUDIO MISSING`, and `social:reel` **exits non-zero**. Deliberate
silence (RedNote, `--silent`, no theme) is `expected: true` and exits 0.

**Never ship a reel whose audio outcome is `expected: false`.** A silent reel is
publishable in principle, but an unnoticed one is the same failure shape as the
scraper's silent zeroes — a batch renders 8 posts and a lowercase warning
scrolls past.

**Licence:** the bed may ONLY ship to Instagram/Facebook (Meta forbids use
"separately from the Meta Company Products"), so `pickTrack` refuses every other
platform and RedNote stays silent. Trending in-app audio remains the manual
alternative when reach matters more than automation — it cannot be baked in
server-side, since it is licensed by reference, not for embedding.

Verify before reporting: every `reel/*.jpg` is exactly 1080×1920, emoji-stripped (the rasteriser has no colour-emoji font), and `reel-{date}.mp4` exists at 1080×1920 with no audio stream.

(`social:reel` has a legacy fallback that pads finished 4:5 `cover.jpg`/`event-*.jpg` with edge-sampled bars when no `reel/` set exists — but this skill always renders `reel/`, so that path never fires here.)

A royalty-free **audio bed is mixed in by `social:reel`** (Meta Sound Collection,
picked per theme — see `apps/scraper/assets/audio/README.md`). If it reports
`⚠️  AUDIO MISSING` the reel shipped silent and needs re-running; a silent reel is
publishable but not intended.

Trending in-app audio remains the manual alternative when reach matters more than
automation — it is licensed by reference, not for embedding, so it cannot be baked
in server-side. Choosing it means publishing that reel by hand instead of through
`/sg-today-ig-schedule`.

### Step 3 — Generate the English caption

Using the events captured in Step 1, write a fresh Instagram caption.

**Format — the length budget is a HARD constraint you write TO, not a check you
run after:**

- **`## Caption` body: 150–500 characters. Count as you draft.**
- Instagram's own ceiling is 2200, but **500 is a deliberate editorial cap**: a
  wall of text past the "…more" fold costs more attention than the extra detail
  buys. Do NOT treat 2200 as the target.
- **Only the first ~125 characters show before the fold.** The hook has to carry
  the post on its own.

**How to actually fit 500 (this is the part that was being ignored):**

Measured 2026-08-26, the last 17 captions ran **436–1395 chars** — every one over
budget. The cause was enumerating every event as its own line at ~132 chars each;
9 of those is ~1188 chars before the hook. So:

- **Do NOT list all 14 events.** The reel's 15 frames carry the full list — that is
  their job. The caption's job is to make someone watch it. (3 of the 4 most
  recent captions already enumerate zero events; the 9-slide floor applies to
  SLIDES, never to caption lines.)
- Name **at most 2–3 marquee picks**, and only as a teaser.
- One hook + 2–3 teasers + one CTA lands at ~350–450 chars naturally.

Verify with `pnpm --filter @sg-today/scraper social:caption-lint -- {date}` and `pnpm --filter @sg-today/scraper social:check-combos -- {date}`
before calling the caption done. A violation is a FAIL, but the linter is the
BACKSTOP — writing to budget the first time is the requirement, since a
rewrite loop wastes a whole render cycle.
- Numbered list with emoji prefixes per event.
- Each event: emoji + title — venue, time.
- End with CTA + "link in bio".

**Style — vary every time:**
- Write as a friendly local who loves discovering events.
- Pick a hook style for the opening line — question / exclamation / data / suspense — and rotate across runs.
- Vary the CTA each time.
- Identify what makes THIS set of events special and build the narrative around it.
- Include a personal tip or recommendation.

**Hashtags:** Select **up to 20** (hard platform cap is 30; the linter fails >30) from this pool, picking a different subset each time. Place in the first comment when posting. `#SGToday` IS allowed on Instagram (English-language brand tag, unlike rednote). Source of truth: `docs/marketing/strategy/overview.md` Tag strategy table.

```
#SGToday #SingaporeEvents #ThingsToDoSG #SGWeekend
#SingaporeLife #Singapore #ExploreSingapore
#SGFree #FreeEventsSG #FreeThingsToDo #BudgetSingapore
#SGMusic #SingaporeConcerts #LiveMusicSG
#SGArts #SingaporeExhibitions #ArtSG #MuseumsSG
#SGFood #SingaporeFood #FoodEventsSG
#SGFamily #SingaporeKids #FamilyFunSG
#ThingsToDoInSingapore #SingaporeTravel #VisitSingapore
#WhatToDoSG #SGWeekendPlans #SingaporeLocal
```

**Companion captions on other platforms (mandatory).** Whenever you write the Instagram `caption.md`, you ALSO produce companion captions for the other three platforms in the same release day. Each platform has its own voice — captions don't share text — but the underlying event list is shared. Outputs:

- `apps/scraper/output/social/{date}/instagram/{theme}/caption.md` — this skill's job.
- `apps/scraper/output/social/{date}/rednote/{theme}/caption.md` — Chinese, **300–1000 chars**, ≤10 tags, title ≤20 chars, never `#SGToday`. See `sg-today-rednote` SKILL and `_shared/caption-limits.md`.
- `apps/scraper/output/social/{date}/facebook/{theme}/caption.md` — **Reuses Instagram's image set** (no own images). Body opens with a **60–80 char hook** above the fold (linter FAILs outside that; a 202-char hook shipped 2026-08-26). UTM: `?utm_source=facebook&utm_medium=page&utm_campaign={theme}`. Also produce a group-cross-post variant (`utm_medium=group`) for parent/expat groups.
- `apps/scraper/output/social/{date}/threads/{theme}/caption.md` — Conversational, text-only, no hashtags (Threads convention). UTM: `?utm_source=threads&utm_medium=post`.
  - **Per-post char limit: 500 chars HARD** for `**Main thread:**` AND for each `**Variant X (...):**` block individually. Threads enforces 500c per post (each thread in a chain is its own post). When main > 500c, Threads silently sets `aria-disabled="true"` on the "Add to thread" button — the publish skill cannot chain the reply variants, only the main posts. Clamp aggressively in the prompt; never produce a main > 500c.
  - **Reply variants are required, not optional.** Produce 2-4 `**Variant X (label):**` blocks under a `**Reply-bait variants:**` marker. Each variant becomes a chained reply post via the publish skill's automated Add-to-thread loop. The variant body is itself ≤500c. Common flavors: `(curiosity)`, `(practical)`, `(personal)`, `(contrarian)`.

`mkdir -p` the `facebook/{theme}/` and `threads/{theme}/` directories if they don't exist. Skip a platform only on explicit opt-out ("instagram only"). Strategy reference: `docs/marketing/strategy/overview.md`.

**caption.md heading contract (MANDATORY — two downstream parsers depend on it).** `sg-today-social-publish` parses the RedNote caption via `parse_caption.py` (which still handles FB/Threads sections for manual posting), and `/sg-today-ig-schedule` reads the IG `## Caption` + `## Hashtags` sections to build the Graph API payload. Both key off `## H2` section names + `**Bold label:**` markers. Use these headings VERBATIM — any deviation makes the parser return empty and breaks the publish flow silently.

| Platform | Required headings | Required body markers |
|---|---|---|
| **instagram** | `## Caption` (body block) + `## Hashtags` (single line of `#tag #tag …`) | none |
| **facebook** | `## Page post` + `## Group post` (both required) | `**Body (Page post):**` and `**Body (Group post):**` immediately above each body |
| **threads** | `## Threads post` (single H2 holds main + variants) | `**Main thread:**` above main body; `**Reply-bait variants:**` separator; each variant as `**Variant A (curiosity):**` / `**Variant B (practical):**` |

Common mistakes the parser silently rejects (do NOT repeat):
- `## Caption (Page)` instead of `## Page post` → parser returns empty
- Instagram `caption.md` with body but no `## Caption` heading at all → parser returns empty
- Threads with `## Main thread` H2 instead of `## Threads post` + `**Main thread:**` marker → parser returns empty
- Facebook with `## Group variant` instead of `## Group post` → group body lost (only page body parsed)

**Pre-write verification (mandatory).** After writing all four `caption.md` files, run a quick sanity check from the skill itself by spot-greping for the headings:

```bash
for p in facebook instagram threads; do
  f="apps/scraper/output/social/{date}/$p/{theme}/caption.md"
  echo "=== $p ==="
  grep -E '^## (Page post|Group post|Caption|Hashtags|Threads post|Reply-bait)' "$f" || echo "✗ headings missing in $p"
done
```

A passing run shows the required headings for each platform. If any platform shows `✗`, fix the caption before reporting to the user — never leave a broken-heading `caption.md` for the publish skill to choke on.

**Threads-specific 500c length check (mandatory, run AFTER the heading check):**

```bash
python3 - <<'PY'
import re, sys
text = open("apps/scraper/output/social/{date}/threads/{theme}/caption.md").read()
m = re.search(r'^## Threads post\s*\n(.*?)(?=^## |\Z)', text, re.MULTILINE | re.DOTALL)
section = m.group(1) if m else ""
main_m = re.search(r'\*\*Main thread:\*\*\s*\n(.*?)(?=\*\*Reply-bait variants:\*\*|\Z)', section, re.DOTALL)
main = (main_m.group(1) if main_m else "").strip()
variants = [m.group(2).strip() for m in re.finditer(r'\*\*Variant\s+([A-Z])[^*\n]*\*\*\s*\n(.*?)(?=\*\*Variant\s+[A-Z]|\Z)', section, re.DOTALL)]
print(f'main: {len(main)}c ' + ('✓' if len(main) <= 500 else '✗ OVER 500 → publish skill cannot Add to thread'))
for i, v in enumerate(variants):
    print(f'variant {chr(65+i)}: {len(v)}c ' + ('✓' if len(v) <= 500 else '✗ OVER 500'))
sys.exit(0 if len(main) <= 500 and all(len(v) <= 500 for v in variants) else 1)
PY
```

If ANY check fails (main > 500c OR any variant > 500c), rewrite the offending block in the Threads caption — don't ship a caption.md that will break the publish chain.

### Step 4 — Write post.json

Write `apps/scraper/output/social/{date}/instagram/{theme}/post.json` matching the `PostOutput` shape in `apps/scraper/src/social/types.ts`. Required fields: `platform: "instagram"`, `theme`, `generated_at` (ISO), `date_range`, `title`, `text`, `tags`, `hook_style`, `highlight_event`, `cover: "reel/00-cover.jpg"`, `images: ["reel/01.jpg", …]` (the reel event slides in play order), `events: [...]`. On each `events[i]` entry persist: `source_url` (from the original `SelectedEvent` — **mandatory**, the cross-post dedup key), `image_file`, `photo_treatment` (P-slug or null), `style_example` (S-slug or null), `layout` (LAYOUTS key or null), `palette_preset`, `palette_brand`. This lets retrospective audits compare combos by engagement AND lets the next post's `loadRecentSelectedUrls` scan suppress weak repeats (see `apps/scraper/src/social/query.ts`).

**Why `source_url` is mandatory.** `queryEvents` auto-scans a 7-day rolling window of post.json files on the same platform (the release date directory itself plus the 6 prior days — `offset 0..6` in `loadRecentSelectedUrls`) and feeds the union of `events[].source_url` into `scoreEvent` as a `-5` penalty (cross-post dedup). Per-platform isolation: instagram's post.json files never affect rednote's dedup set and vice versa. A post.json that omits `source_url` is invisible to the dedup scan — the next post still happily reselects the same marquee event. The penalty is soft (a strong marquee survives) but the scan must HAVE the keys to make the decision. The `offset=0` inclusion is defence-in-depth for `/sg-today-weekly-batch`'s Phase A serial selection within the same calendar day (in normal weekly cadence each theme writes to a different publish date so cross-day scans pick up the prior themes).

### Step 5 — Self-audit every rendered slide

Before reporting success, audit each `reel/*.jpg` (cover + event slides, all 1080×1920) against the checklist in `../_shared/social-post-self-audit.md`. The checklist has two phases:

1. **Pre-flight (all BLOCKING)** — event-driven palette · `contain` photo with no `slice` · source-image identity · lead-time buffer · per-combo independent SVG · persona / cluster fit · editorial body slot.
2. **Six post-render axes (A–F)** — font size · collisions (incl. B.1 text-bbox ≠ photo-bbox) · empty space · spacing rhythm · salience of title / schedule / `sgtoday.sg` · line-height ≥ 1.4×.

Read each rendered PNG back (`Read` tool), then write the verdict to the user response in this exact format:

```
**Axis A — Font size**: …
**Axis B — Collisions**: …
**Axis C — Empty space**: …
**Axis D — Spacing rhythm**: …
**Axis E — Salience**: …
**Axis F — Line-height**: …
```

If any axis is ❌ or any pre-flight rule fails, fix the renderer (palette / context / pick a different combo / rewrite cursor with `gap(fs)`) and re-render. Loop until every slide reports ✅ across all six axes. **Don't proceed to Step 6 with a single ❌ slide.**

The same checklist applies whether the slide came from the P×S catalog path or the Step 2.E `LAYOUTS` fallback. For a P×S slide, also cross-check that the photo treatment was honoured (zero-crop `meet`, photo positioned per the treatment's spec) and the style example was honoured (typography family, palette accents, decoration density).

### Step 6 — Report to user

Display:
- Number of events selected and slides generated.
- Output directory absolute path.
- The full caption text (for pasting into Instagram).
- The hashtags (for pasting into the first comment).
- **Per slide**: which renderer produced it — `P×S: <P-slug> × <S-slug>` (default) or `LAYOUTS fallback: <key>` (image-unusable case) — so the user can request rerolls of either kind.
- The per-slide six-axis audit verdict (from Step 5).

## Requirements

- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env`.
- macOS: Hiragino Sans GB / Heiti TC are pre-installed. Linux/CI: install Noto CJK SC (`apt-get install fonts-noto-cjk`). The font stack in `layouts/types.ts` and `image.ts` falls through these in order.
- No external API keys, no browser automation, no AI image generation. The only network calls are to Supabase (event query) and source detail pages (image enrichment, ~N HTTP GETs per run).

## Notes

- **Sub-agent model: always `sonnet`.** Whenever this skill's generation work is delegated to sub-agents — parallel slide-render chunks, or the whole post as a Phase B renderer inside `/sg-today-weekly-batch` — every `Agent` call MUST set `model: "sonnet"`. Post generation is high-volume templated work; running it on the session's default Opus-class model exhausts the account session limit mid-run (2026-07-12: 4 of 10 weekly-batch renderers died on the session limit before writing any output).
- **Bases are official source posters/photos** from `events.image_url`. The image-enricher upgrades each to its hi-res variant before composition.
- **The render script is a one-shot per post** (`apps/scraper/scripts/_render-<date>-<theme>.mjs`, gitignored). Each run picks whatever combos this event list needs and writes only those renderers. The script is regenerated per post, not committed.
