---
name: sg-today-rednote
description: Generate Xiaohongshu (RedNote) posts by querying Supabase, composing each event slide as a bespoke P×S catalog SVG (Photo Treatment × Style Example) from `_shared/single-image-templates.md`, with a deterministic LAYOUTS-module fallback only when the source image is unusable. Writes a Chinese caption — no AI image generation.
---

# SG Today — Xiaohongshu Post Generator

Produces ready-to-publish Xiaohongshu carousel slides — one slide per selected event — and a Chinese caption with tags.

**Pipeline at a glance:**

1. Fetch events from Supabase (Chinese-flavoured selection, venue extraction, hi-res image enrichment).
2. **Pick a P×S catalog composition per event (default path).** Photo Treatment `P01-P16` from the source photo's aspect/subject, Style Example `S01-S14` from the event's tone — both defined in `../_shared/single-image-templates.md`. Render each slide as a bespoke independent SVG honouring the treatment's frame rule and the style's chrome, with palette from `derivePaletteFromImage(base)`. Vary combos across the carousel.
3. **Fallback to the LAYOUTS module only when the source image is unusable** (null / 404 / placeholder / `< 1KB` / aspect outside `[0.4, 3.0]`). Compose via `LAYOUTS[layoutKey](base, ctx)`.
4. Write the Chinese caption + tags.
5. Write `post.json`.
6. Report file paths + caption + tags to the user.

**No AI image generation, no cover, no CTA on event slides.** A post is N event slides (plus an optional cover for multi-event compilations — see Step 2.5). Bases are the official source posters/photos already stored in `events.image_url` (the image-enricher upgrades each to its hi-res variant before composition). Each event slide is a deterministic SVG → PNG render — identical inputs produce identical output across runs.

## Output Location

`apps/scraper/output/social/{YYYY-MM-DD}/rednote/{theme}/`

Files written: `event-1.png` … `event-N.png`, `post.json`.

## Themes

| User input | theme | dateFilter | categoryFilter | valueBias |
|-----------|-------|------------|----------------|-----------|
| `weekend free` | `weekend-free` | weekend | free | free |
| `weekend` / `weekend guide` | `weekend-guide` | weekend | all | value |
| `week` / `week preview` | `week-preview` | week | all | balanced |
| `family` | `family` | week | family | balanced |
| `next week` / `next-week` | `next-week` | next-week | all | balanced |
| `batch` | runs all five | — | — | — |
| (no args) | `weekend-guide` | — | — | — |

Source of truth: `apps/scraper/src/social/types.ts` (`THEMES`).

Optional flags the user may specify:
- `--max-events N` — cap events per post (default: 8).
- `--date YYYY-MM-DD` — override the reference date for the date filter.

## Event Selection — persona-driven (Chinese student / visitor / PRC immigrant)

### Audience persona

**Who reads rednote posts about Singapore?** Three overlapping groups:

1. **Chinese students** (NUS / NTU / SMU / SUTD / SIM / local poly), ages 18–28.
2. **Short-term visitors** from mainland China, ages 25–45, here for 3–10 day trips, looking for "must-photograph" spots.
3. **PRC new immigrants** working in SG (tech, finance, EP/PR holders) + their dependents — including **陪读妈妈** (mothers accompanying school-age children).

They search 小红书 for: `新加坡周末` / `新加坡免费` / `新加坡亲子` / `新加坡演唱会` / `新加坡打卡` / `小众景点` / `薅羊毛新加坡`.

### What this persona is drawn to (boost score)

| Signal | Example events | Why |
|---|---|---|
| **CJK title** | `余天告别演唱会`, `新春灯会`, `亲子旅游手帐` | Reads like "home"; instant trust |
| **K-pop / 华语 marquee concerts** | IVE / BTS / BLACKPINK world tours; G.E.M., Mayday, JJ Lin SG legs | Highly photo-worthy + 群发笔记 reflex |
| **Photogenic landmark events** | Gardens by the Bay light show, MBS art-science exhibitions, Sentosa beach festival, ArtScience Museum specials, teamLab | "Must photograph for the feed" |
| **Chinese cultural events** | CNY 灯会, Mid-Autumn / mooncake fairs, Lion dance, 茶道, 书法 workshop, Chinese opera | Cultural anchor in a foreign city |
| **Affordable / free wins** | Free museum days, NLB free events, library workshops, "薅羊毛" deals | Deal-hunter mindset on 小红书 |
| **Parent-child / 妈妈拍娃** | NLB Chinese storytime, kid art workshops, family museum days, handcraft | Large 陪读妈妈 segment |
| **Trendy / immersive / IG-able** | Pop-up cafes, themed cafes, art markets, sensory experiences | "Did you go?" social proof |

### What this persona is NOT drawn to (skip or de-prioritise)

- Local civic / community policing events (`Coffee with a Cop`, neighbourhood watch, residents' committee mixers).
- Pure English networking / business mixers without cultural draw.
- Local hawker / wet market discovery posts (PRC visitors don't see these as exotic — they've seen better in China).
- Local league sports (S-League, Lions, SPL) — no following.

### How to apply during selection

Use `audience: "cn"` when calling `selectEvents()`. The query helper applies a **+2 Chinese-friendly keyword bonus** (see `CN_FRIENDLY_KEYWORDS` in `apps/scraper/src/social/query.ts`). Beyond that automated bonus, when you have a tie or are picking the highlight event, **apply the persona table above** as a tiebreaker — pick the one that's more photogenic / more culturally Chinese / more "deal-hunt rewarding".

If a generated rednote post looks too "western" (e.g. all English-titled jazz nights at heartland community centres), the fix is in TWO places: (a) grow the keyword list in `query.ts` so future runs catch more CJK-flavoured events automatically; (b) re-pick during composition using the persona table.

ADD-only — don't remove existing keywords without tests.

## Workflow

### Step 1 — Fetch events from Supabase

**Future-events-only rule (mandatory).** A post published on release date `R` must include only events whose `event_date >= R`. Past events (`event_date < R`) are excluded even if they would otherwise score highly. This aligns with the user-facing website which already hides past events (see `docs/marketing/strategy/overview.md`: "Weekend on Sunday only shows future events"). Concrete checks before composing slides:

- The output directory `apps/scraper/output/social/{YYYY-MM-DD}/` IS the release date `R`. Use that date as the cutoff.
- For each event, compute `weekday(event_date)` from the real ISO date — **never** infer the weekday from a free-form string like `"Mon, 1:30 pm"`. The free-form string can lie (event-8 once said `Mon` but the actual occurrence was on a Wednesday).
- If after filtering you have fewer than `max_events` events, lower the cap or expand the date window — never backfill with past events.

**Lead-time buffer (mandatory).** Future is not enough — the event must also be **far enough in the future for the reader to act**. Treat the release datetime as `R = YYYY-MM-DD 09:00 SGT` (typical morning publish time, derived from the directory date). For each candidate:

```
event.start_time >= R + 12 hours
```

Reject events with `< 12h` of lead time even if their `start_time` is technically after `R`. A reader who sees the post in the morning needs time to plan, save, and decide before the event. Past 11pm-of-release-day events typically fail this test (`Wed 8 PM` from a Wed-morning post = +11h, too close).

**Exceptions:**

- **Multi-day events / exhibitions / running tours**: use `end_time >= R + 12h` instead. Frame the schedule as the date range, not a single moment that's already passed.
- **Recurring series**: pick the next future occurrence whose `start_time >= R + 12h`. Query Supabase for the next session, not the series-first start. Display that occurrence's date on the slide.

See `../_shared/social-post-self-audit.md` Pre-flight #4 for full anti-pattern catalog.

Run a one-off tsx script to call `queryEvents()` and `toSelectedEvent()` with `audience: "cn"`. The query helper does three things:

1. **Selects events** by date filter / category / value bias / Chinese-flavour bonus. The `dateFilter` (e.g. `week`, `weekend`, `next-week`) already enforces "future relative to today", but **double-check** that no returned event has `event_date < release_date`.
2. **Extracts venue** (`extractVenueFromDescription`) — many events have `venue_id = NULL` but encode the venue inside `events.description` in a recognisable shape (sistic short-line, sportshub trailing parens, onepa CC parens, nlb `📍 Library —`). Falls back to `"Singapore"` only when no rule matches.
3. **Enriches image_url** (`resolveBestImage` in `image-enricher.ts`) — fetches each selected event's source detail page and pulls a higher-resolution hero (sistic 436×326 → 1194×556, etc.). On any failure the original `image_url` is preserved.

```bash
cd apps/scraper && pnpm exec tsx --env-file=../../.env -e '
  (async () => {
    const { THEMES } = await import("./src/social/types.js");
    const { queryEvents, toSelectedEvent } = await import("./src/social/query.js");
    const theme = process.argv[1];
    const maxEvents = parseInt(process.argv[2] ?? "8", 10);
    const { events, dateRange } = await queryEvents(THEMES[theme], maxEvents, "cn");
    console.log(JSON.stringify({ theme, dateRange, events: events.map(toSelectedEvent) }, null, 2));
  })();
' weekend-guide 8
```

Capture stdout — that is the canonical event list for this run. Each `SelectedEvent` carries `title`, `venue` (already extracted), `time`, `price`, `category`, `source_url`, `image_url` (already enriched), `is_free`. See `apps/scraper/src/social/types.ts`.

### Step 2 — Compose each slide as a P×S catalog composition (default path)

**The P×S catalog is the default rendering path for every event slide — it is not a "preferred" or "Tier 1" option, it is THE renderer.** Walk Step 2.A → Step 2.B → Step 2.C below for every event, render the bespoke SVG, then move on. The `LAYOUTS` module in Step 2.4 is a **last-resort fallback** that fires only when the source image is unusable or has a pathological aspect (`> 3.0` panorama or `< 0.4` very-tall) — those gates are concrete numeric thresholds, not subjective "feels unusual" calls.

Source: `../_shared/single-image-templates.md` (16 photo treatments `P01-P16` + 14 style examples `S01-S14`). Thumbnails live under `../_shared/template-thumbs/<slug>.jpg` — that directory is the canonical visual reference.

A P×S composition applies when:

- the source `image_url`'s aspect ratio and subject density matches a Photo Treatment's frame rule (each `Pn` entry in the catalog lists explicit "Best when / Avoid when" criteria), AND
- the event tone matches a Style Example's "what to borrow" line, AND
- the resulting composition can honour the salience anchors (where the title / schedule / `sgtoday.sg` go) for this event's actual data.

**Two layers, two picks.** First pick the Photo Treatment from the event's image signals; then pick the Style Example from the event's tone signals.

##### Step 2.A — Photo Treatment (`P01-P16`) — driven by the source photo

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
| Image is unusable (`image_url` null, HTTP 4xx/5xx on fetch, file `< 1KB`, or filename matches `/placeholder\|default\|missing/i`) | Fall through to Step 2.4 (`LAYOUTS.bubble` — illustration-driven, photo argument ignored) |
| Aspect ratio is pathological (`> 3.0` ultra-wide panorama, `< 0.4` ultra-tall) | Fall through to Step 2.4 |
| Aspect is merely "unusual but within `[0.4, 3.0]`" (e.g. 16:9 widescreen, 2:3 portrait) | **Stay in P×S.** Pick `P10-centered` or `P01-flat` — both contain any aspect inside the frame |

P-treatments never fight the photo. If the only fit is `P04` / `P05` / `P15` but the photo is portrait or the subject is asymmetric, fall through to the next row rather than force-fit. When in doubt, `P10-centered` is the safest universal choice; `P01-flat` is the second safest.

##### Step 2.B — Style Example (`S01-S14`) — driven by event tone

Pick the aesthetic reference based on category / title keywords / venue. List candidates in priority order — pick the 1st unless that style was used on the previous slide.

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

##### Step 2.C — Compatibility check before rendering

Some `P × S` combos clash. Reject and reroll if any of these apply (see catalog "How to combine: cross-check compatibility"):

- `P02-edge-bleed × S05-mega-letter-frame` — four corner glyphs fight the bleed.
- `P04-strip-cut × S05-mega-letter-frame` — both want corner real estate.
- `P03-dual × S05 / S06 / S07` — anchors expect a single-frame photo.
- `P07-full-bleed-text × S03-quiet-grid` — saturation fights minimalism.
- `P13-scattered × S01-cover-classic` — scattered layout fights dense chrome rails.
- `P15-diagonal × S05-mega-letter-frame` — diagonal motion breaks the corner-glyph frame.
- `P16-curve × S04-color-block` — saturated block fights organic flow.

**Canonical pairings** (use these unless an explicit reason to vary): `P06-stacked-dual-tone × S14-dual-tone-stack`; `P08-triptych × S05-mega-letter-frame`; `P09-mirror-symmetry × S13-industrial-top-text` for civic / museum tone.

If the picked `P × S` is rejected, fall through to the 2nd-priority entry on whichever side caused the conflict.

**Vary compositions across the 8-slide carousel.** Even when 3 events hit the same row, pick the 2nd / 3rd choice on the duplicates so no two adjacent slides share BOTH the same P and the same S. Visual rhythm matters more than perfect 1st-choice fidelity.

Render the chosen P×S as a bespoke SVG → PNG. The photo-treatment frame rule (match the photo's aspect for `contain` zero-crop / zero-letterbox) and the salience anchors are mandatory; the five-axis self-audit in Step 5 still applies.

#### Step 2.4 — Fallback: deterministic LAYOUTS module (image-unusable case only)

**Fire this path only when the Step 2.A table sent the slide here** — i.e. `image_url` is null / 404 / placeholder / `< 1KB`, OR aspect is outside `[0.4, 3.0]`. Do NOT fall through here because "the photo doesn't fit a P treatment perfectly" or "the event tone is too generic" — P10-centered + S01-cover-classic is a valid universal P×S choice and always wins over a LAYOUTS render aesthetically.

`LAYOUTS[key](base, ctx)` from `apps/scraper/src/social/layouts/index.ts`. Seventeen styles ship — 16 photo-driven and 1 illustration-driven (no source photo required):

**Photo-driven (use the event's `image_url` as the base):**

| Key | Visual | Font | Best for |
|-----|--------|------|----------|
| `collage` | Magazine / scrapbook — circular cutout + cream paper + brand disc + brand-tinted secondary cutout | Baoli SC (clerical) | Strongest hero shot. Default for marquee events (concerts, exhibitions). |
| `overlay` | Full-bleed image (auto fit + blur letterbox) + bottom dark gradient + reversed text + Memphis confetti + edge tape on margins | Hiragino Sans (modern sans) | Photo-led events with a clean composition. |
| `block` | Top brand masthead + image (auto fit) + bottom frosted rounded card | Hiragino Sans | When the photo is busy; the card isolates type. |
| `whitespace` | Full-bleed image + text in the photo's natural negative space + brand-coloured stars + botanical sprig in margins | Yuanti SC (rounded) | Photographic bases with a clean top region (sky / wall / glass roof). **Avoid for promotional poster bases**. |
| `card` | Legacy framed-card layout — image card + decorative halo (corner ribbon, hairline grid, micro accents) + meta row below | Hiragino Sans | Safe fallback if other layouts misbehave on a particular base. |
| `polaroid` | Centred polaroid card on paper bg with 4 washi tape strips + star + heart sticker decorations, `-3°` rotation, handwriting-style date | Hannotate SC (handwritten) | Single strong photographic event (food, candid scenes). |
| `editorial` | Magazine cover — huge ⅓-of-canvas headline left, image window bottom-right, oversize translucent "04" + ISSUE slug + decorative quote glyph | Songti SC (serif) | "Quiet" cultural events (talks, exhibitions, literature, theatre). |
| `frame` | Non-rotated polaroid: thick white frame around the full photo, title + meta in the paper margin + scattered margin stars + corner fleurette clusters | Songti SC | Cleaner / more usable polaroid alternative. Works for posters too. |
| `tape` | Photo "taped" to paper bg with two washi strips + scattered stars + heart doodles + squiggle underline, italic title above | Hannotate SC | Workshops, family events, casual outdoor activities — handmade journal feel. |
| `duotone` | Photo posterised to two colours (palette.surface shadows + palette.brand highlights) + Memphis confetti scatter + left-edge "TITLE" tape | Hiragino Sans | Strong unified colour identity. **Avoid for posters with on-poster type**. |
| `quote` | Darkened photo + giant brand-coloured Latin `"` + mirrored closing quote + VOL · 04 · 2026 badge + italic pull-quote title + side dot column | Songti SC | Cultural / talks / literature / theatre — events with a "voice". |
| `magazine` | Brand-coloured top masthead bar + huge editorial headline + photo bottom 60% + white info card | Songti SC | Generalist formal magazine cover. Works across event types. |
| `stamp` | Photo + giant rotated VISITED passport stamp + smaller DESTINATION stamp + dotted route line with airplane | Baoli SC | Travel / outdoor / "destination" events (Sentosa, parks, sailing). |
| `notebook` | Lined-notebook page (cream + ruled lines + red margin + binder holes) + photo "taped" diagonally + scattered star/heart/check stickers + plant doodle + washi tape | Hannotate SC | Journaling vibe — workshops, casual outings, family activities. |
| `ribbon` | Full-bleed photo + diagonal brand-coloured ribbon banner (rotated -15°) + sparkle clusters at ribbon corners | Baoli SC | Marquee events that want immediate visual impact (concerts, festivals). |
| `clipping` | Newspaper-clipping aesthetic — aged paper + tilted photo + two-column body + 4-corner printer's-mark ornaments + ISSUE 04 / CLIPPED ARCHIVE stamps | Songti SC | Heritage, talks, literature, traditional crafts. **Avoid for K-pop / contemporary events**. |

**Illustration-driven (the photo argument is ignored — use these for product announcements, launches, or events without a usable source image):**

| Key | Visual | Font | Best for |
|-----|--------|------|----------|
| `bubble` | Soft saturated bg + sticker-bubble title (white fill + thick dark outline + drop shadow) + balloon bouquet illustration + yellow info card + LIMITED EVENT ribbon + QR sticker + scattered daisies/stars | Smiley Sans (trendy) | Warm / playful events — markets, family days, casual workshops, product launches. **Avoid for formal events**. |

**Layouts deliberately not shipped:** `ticket` (concert-ticket stub) and `grid` (2×2 contact-sheet) were tried and removed — `ticket` was too literal a metaphor (only worked for concerts), `grid` produced repetitive crops of the same source image (we don't have multi-photo events). `pinned`, `festival`, `split` were retired in 2026-05 — the heavy Smiley Sans / brush headlines and saturated solid-colour backgrounds read as kitschy compared to the photo-led layouts; the user judged them "still not good" after several density refreshes. Don't reintroduce without a strong new reason.

#### Step 2.4 decision matrix — LAYOUTS auto-pick (fallback only)

Reached only when Step 2.A's "Image is unusable" or "Aspect is pathological" row triggered. Don't hand-pick. Read each event's `category` / `title` / `venue` and walk the matrix top-to-bottom; first matching row wins. List candidates in priority order — pick the 1st choice unless that key was used on the previous slide (then fall through to the 2nd, etc.).

| Event signal | Layout candidates (in order) |
|--------------|------------------------------|
| Image unusable (broken / placeholder / `image_url` null / very low-res) — only `bubble` is illustration-driven now | `bubble` (only option — leaves nothing to fall through to, so query.ts pre-filter on `image_url` is the real safety net) |
| K-pop / world tour / marquee concert (`category=music` + K-pop name in title or `world tour` keyword) | `collage` → `ribbon` → `magazine` |
| Local concert / live music (`category=music`, no K-pop markers) | `magazine` → `overlay` → `collage` |
| Heritage / talks / literature / quiet cultural (`category=arts` + keywords like `heritage`, `lecture`, `talk`, `literature`, `winding`) | `editorial` → `quote` → `clipping` |
| Exhibition / museum / gallery (`category=arts` + `exhibition` / `gallery` / `museum` in title or venue) | `frame` → `editorial` → `magazine` |
| Workshop / class / hands-on (`category=workshops`) | `notebook` → `tape` → `polaroid` |
| Family / kids / casual (`category=family`, or `is_free=true` + `kids` / `family` keywords) | `bubble` → `notebook` → `tape` |
| Food / tasting / culinary tour (`category=food`) | `polaroid` → `frame` → `tape` |
| Outdoor / nature / sailing / destination (`category=sports` or venue contains `Sentosa` / `Gardens` / `Park` / `Bay`) | `stamp` → `whitespace` → `frame` |
| Marquee promo / sale / launch / festival (`festival` / `sale` / `launch` / `celebration` in title) | `magazine` → `ribbon` → `collage` |
| Generalist / fallback (no clear signal) | `card` → `block` → `overlay` |

**Vary layouts across the 8-slide carousel.** Even when 3 events all hit the same row, pick the 2nd / 3rd choice on the duplicates so no two adjacent slides share a layout. Visual rhythm matters more than perfect 1st-choice fidelity.

**Auto-pick the palette too.** Default to `derivePaletteFromImage(base)` per slide — saturation-weighted dominant hue from the photo plus a coherent preset for the rest of the keys. Lock the whole post to a single preset (e.g. all `mono` / all `ink`) only when there's a strong thematic reason; the auto-derived palette will always look more "of the photo" than a manually chosen one.

**Render skeleton** (one-shot script, not committed):

```ts
import { readFileSync, writeFileSync } from "node:fs";
import {
  LAYOUTS,
  derivePaletteFromImage,
  type LayoutContext,
  type LayoutKey,
} from "../../src/social/layouts/index.js";
import type { SelectedEvent } from "../../src/social/types.js";

const events = /* the SelectedEvent[] from Step 1 */;

const KPOP_RE = /\b(ive|bts|blackpink|twice|seventeen|nct|exo|newjeans|itzy|aespa|stray kids|riize|le sserafim|gi-?dle|k-?pop|world tour)\b/i;

function imageIsUnusable(e: SelectedEvent): boolean {
  return !e.image_url || /placeholder|default|missing/i.test(e.image_url);
}

function pickLayout(e: SelectedEvent, prev: LayoutKey | null): LayoutKey {
  const cats = e.category;
  const t = (e.title ?? "").toLowerCase();
  const v = (e.venue ?? "").toLowerCase();
  let candidates: LayoutKey[];

  if (imageIsUnusable(e)) {
    // Only `bubble` is illustration-driven — falls through to "card/block/overlay"
    // if bubble was just used.
    candidates = ["bubble", "card", "block"];
  } else if (cats.includes("music") && KPOP_RE.test(t)) {
    candidates = ["collage", "ribbon", "magazine"];
  } else if (cats.includes("music")) {
    candidates = ["magazine", "overlay", "collage"];
  } else if (cats.includes("arts") && /heritage|lecture|talk|literature|winding|history/.test(t)) {
    candidates = ["editorial", "quote", "clipping"];
  } else if (cats.includes("arts") && /exhibition|gallery|museum/.test(t + " " + v)) {
    candidates = ["frame", "editorial", "magazine"];
  } else if (cats.includes("workshops")) {
    candidates = ["notebook", "tape", "polaroid"];
  } else if (cats.includes("family") || (e.is_free && /kids|family/.test(t))) {
    candidates = ["bubble", "notebook", "tape"];
  } else if (cats.includes("food")) {
    candidates = ["polaroid", "frame", "tape"];
  } else if (cats.includes("sports") || /sentosa|gardens|park|bay/.test(v)) {
    candidates = ["stamp", "whitespace", "frame"];
  } else if (/festival|sale|launch|celebration/.test(t)) {
    candidates = ["magazine", "ribbon", "collage"];
  } else {
    candidates = ["card", "block", "overlay"];
  }

  return candidates.find((c) => c !== prev) ?? candidates[0];
}

// Default path: pick a catalog composition (P × S). Returns null ONLY when the source image
// is unusable (null / 404 / placeholder / < 1KB) or aspect is outside [0.4, 3.0].
type PhotoTreatment =
  | "P01-flat" | "P02-edge-bleed" | "P03-dual" | "P04-strip-cut" | "P05-staggered"
  | "P06-stacked-dual-tone" | "P07-full-bleed-text" | "P08-triptych"
  | "P09-mirror-symmetry" | "P10-centered" | "P11-left-right"
  | "P12-grid-split" | "P13-scattered" | "P14-encircled"
  | "P15-diagonal" | "P16-curve";
type StyleExample =
  | "S01-cover-classic" | "S02-oval-frame" | "S03-quiet-grid" | "S04-color-block"
  | "S05-mega-letter-frame" | "S06-crossing-type" | "S07-edge-anchored"
  | "S08-edge-anchored-alt" | "S09-collage-strips" | "S10-handwriting-note"
  | "S11-handwriting-note-alt" | "S12-side-edge-photo"
  | "S13-industrial-top-text" | "S14-dual-tone-stack";

interface Composition {
  treatment: PhotoTreatment;
  style: StyleExample;
}

// Combos that clash — never render these. See catalog "cross-check compatibility".
function isIncompatible(p: PhotoTreatment, s: StyleExample): boolean {
  if (p === "P02-edge-bleed" && s === "S05-mega-letter-frame") return true;
  if (p === "P04-strip-cut" && s === "S05-mega-letter-frame") return true;
  if (p === "P03-dual" && (s === "S05-mega-letter-frame" || s === "S06-crossing-type" || s === "S07-edge-anchored")) return true;
  if (p === "P07-full-bleed-text" && s === "S03-quiet-grid") return true;
  if (p === "P13-scattered" && s === "S01-cover-classic") return true;
  if (p === "P15-diagonal" && s === "S05-mega-letter-frame") return true;
  if (p === "P16-curve" && s === "S04-color-block") return true;
  return false;
}

function pickTreatment(
  e: SelectedEvent,
  aspect: number,                         // width / height of the source image
  hasDualImages: boolean,                 // true when image_url_a + image_url_b both present
  prev: PhotoTreatment | null,
): PhotoTreatment | null {
  if (imageIsUnusable(e)) return null;    // fall through to LAYOUTS fallback (only LAYOUTS.bubble handles no-image)
  let candidates: PhotoTreatment[] = [];

  const cats = e.category;
  const t = (e.title ?? "").toLowerCase();
  const v = (e.venue ?? "").toLowerCase();
  const multiSubject = /family|group|ensemble|class|panorama|festival/.test(t);
  const experimental = /experimental|fringe|underground|film|cinema/.test(t);
  const moodyPhoto = cats.includes("arts") && /photography|cinema|film|exhibition/.test(t + " " + v);
  const symmetric = /porcelain|calligraphy|temple|ceremony|classical|symphony/.test(t);
  const energetic = KPOP_RE.test(t) || /concert|festival|launch|celebration|anniversary|sport/.test(t);
  const lyrical = /tea|zen|garden|literature|poetry|reading/.test(t);
  const tribute = /tribute|memorial|in memoriam|anniversary|retrospective/.test(t);
  const dense = /weekly|guide|round.?up|this week|10 events|top \d+/.test(t);
  const wellness = /yoga|wellness|mindfulness|spring|garden tour/.test(t);
  const biographical = /portrait|profile|interview|conversation with|featuring/.test(t);

  // High-priority specific intents first; aspect-based defaults last.
  if (hasDualImages) {
    candidates = ["P03-dual", "P11-left-right"];
  } else if (moodyPhoto) {
    candidates = ["P06-stacked-dual-tone", "P10-centered", "P01-flat"];
  } else if (symmetric) {
    candidates = ["P09-mirror-symmetry", "P10-centered", "P01-flat"];
  } else if (tribute) {
    candidates = ["P12-grid-split", "P15-diagonal", "P01-flat"];
  } else if (dense) {
    candidates = ["P07-full-bleed-text", "P12-grid-split", "P01-flat"];
  } else if (energetic) {
    candidates = ["P15-diagonal", "P07-full-bleed-text", "P10-centered"];
  } else if (lyrical) {
    candidates = ["P13-scattered", "P16-curve", "P01-flat"];
  } else if (wellness) {
    candidates = ["P16-curve", "P10-centered", "P01-flat"];
  } else if (biographical) {
    candidates = ["P14-encircled", "P08-triptych", "P10-centered"];
  } else if (aspect >= 1.33 && multiSubject) {
    candidates = ["P04-strip-cut", "P12-grid-split", "P01-flat"];
  } else if (aspect >= 1.33 && experimental) {
    candidates = ["P05-staggered", "P04-strip-cut", "P01-flat"];
  } else if (aspect >= 1.33) {
    candidates = ["P01-flat", "P02-edge-bleed", "P10-centered"];
  } else if (aspect >= 0.8 && aspect <= 1.25) {
    candidates = ["P10-centered", "P01-flat", "P02-edge-bleed"];
  } else if (aspect < 0.8) {
    candidates = ["P10-centered", "P01-flat", "P02-edge-bleed"];
  } else {
    return null;                          // unusual aspect — fall through
  }

  return candidates.find((c) => c !== prev) ?? candidates[0];
}

function pickStyle(e: SelectedEvent, prev: StyleExample | null): StyleExample {
  const cats = e.category;
  const t = (e.title ?? "").toLowerCase();
  const v = (e.venue ?? "").toLowerCase();
  let candidates: StyleExample[];

  if (cats.includes("workshops")) {
    candidates = ["S10-handwriting-note", "S11-handwriting-note-alt", "S09-collage-strips"];
  } else if (cats.includes("food")) {
    candidates = ["S10-handwriting-note", "S02-oval-frame", "S09-collage-strips"];
  } else if (cats.includes("family") || (e.is_free && /kids|family/.test(t))) {
    candidates = ["S02-oval-frame", "S10-handwriting-note", "S01-cover-classic"];
  } else if (cats.includes("arts") && /heritage|lecture|talk|literature|history|civic/.test(t)) {
    candidates = ["S13-industrial-top-text", "S05-mega-letter-frame", "S07-edge-anchored", "S12-side-edge-photo"];
  } else if (cats.includes("arts") && /photography|cinema|film/.test(t + " " + v)) {
    candidates = ["S14-dual-tone-stack", "S03-quiet-grid", "S04-color-block"];
  } else if (cats.includes("arts") && /exhibition|gallery|museum/.test(t + " " + v)) {
    candidates = ["S03-quiet-grid", "S13-industrial-top-text", "S12-side-edge-photo", "S07-edge-anchored"];
  } else if (cats.includes("music") && KPOP_RE.test(t)) {
    candidates = ["S04-color-block", "S06-crossing-type", "S01-cover-classic"];
  } else if (cats.includes("music")) {
    candidates = ["S06-crossing-type", "S04-color-block", "S01-cover-classic"];
  } else if (cats.includes("sports") || /sentosa|gardens|park|bay/.test(v)) {
    candidates = ["S12-side-edge-photo", "S03-quiet-grid", "S02-oval-frame"];
  } else if (/festival|sale|launch|celebration/.test(t)) {
    candidates = ["S04-color-block", "S06-crossing-type", "S09-collage-strips"];
  } else {
    candidates = ["S01-cover-classic", "S03-quiet-grid", "S07-edge-anchored"];
  }

  return candidates.find((c) => c !== prev) ?? candidates[0];
}

function pickComposition(
  e: SelectedEvent,
  aspect: number,
  hasDualImages: boolean,
  prev: Composition | null,
): Composition | null {
  const treatment = pickTreatment(e, aspect, hasDualImages, prev?.treatment ?? null);
  if (!treatment) return null;
  let style = pickStyle(e, prev?.style ?? null);
  // If combo clashes, walk the style candidates until a compatible one is found.
  if (isIncompatible(treatment, style)) {
    const styleFallbacks: StyleExample[] = ["S01-cover-classic", "S03-quiet-grid", "S09-collage-strips"];
    style = styleFallbacks.find((s) => !isIncompatible(treatment, s)) ?? "S01-cover-classic";
  }
  return { treatment, style };
}

let prevComp: Composition | null = null;
let prevLayout: LayoutKey | null = null;
for (let i = 0; i < events.length; i++) {
  const e = events[i];
  const base = readFileSync(`./output/social/{date}/rednote/{theme}/raw/event-${i + 1}.jpg`);
  const aspect = await getImageAspect(base);          // width / height via sharp().metadata()
  const hasDualImages = Boolean(e.image_url_a && e.image_url_b);
  const { palette, preset, brand } = await derivePaletteFromImage(base);

  const ctx: LayoutContext = {
    platform: "rednote",
    index: i + 1,
    total: events.length,
    titleZh: /* zh-translated title */,
    titleEn: e.title,
    venue: e.venue,
    timeZh: /* zh-localised time */,
    price: e.price,
    brandUrl: "sgtoday.sg",
    palette,
  };

  // Default path — P×S catalog composition.
  const comp = pickComposition(e, aspect, hasDualImages, prevComp);
  let layoutKey: LayoutKey | null = null;
  let buf: Buffer;
  if (comp) {
    buf = await renderCatalogComposition(comp.treatment, comp.style, base, ctx);
    prevComp = comp;
  } else {
    // Fallback — deterministic LAYOUTS module (only fires when pickComposition returned null).
    layoutKey = pickLayout(e, prevLayout);
    buf = await LAYOUTS[layoutKey](base, ctx);
    prevLayout = layoutKey;
  }

  writeFileSync(`./output/social/{date}/rednote/{theme}/event-${i + 1}.png`, buf);
  // Persist on events[i] in post.json:
  //   photo_treatment: comp?.treatment ?? null
  //   style_example:   comp?.style ?? null
  //   layout:          layoutKey ?? null
  //   palette_preset:  preset
  //   palette_brand:   brand
}
```

`renderCatalogComposition(treatment, style, base, ctx)` is a thin SVG composer keyed on `treatment` (decides where/how the photo sits) and `style` (decides typography / palette accents / decorations). The treatment is structural and mandatory; the style is aesthetic and informs the chrome. Each composer (a) reads the photo aspect, (b) sets the frame per the treatment's frame-ratio rule so contain produces zero crop / zero letterbox, (c) places title / schedule pill / sgtoday.sg CTA in the salience anchors, (d) emits an SVG with the base64-embedded photo, (e) rasterises via rsvg-convert / sharp.

Use existing helpers from `apps/scraper/src/social/translate.ts` (`resolveTitleZh`, `localizeTimeZh`) for the `titleZh` and `timeZh` fields. The decision matrix above is the source of truth — keep `pickLayout()` in sync with it when extending.

**Palette overrides** (optional): each layout has its own `DEFAULT_PALETTE`. Pass `ctx.palette` (Partial) to override per-slide colours — useful for visual rhythm across an 8-slide carousel, or for branding a specific theme. See `apps/scraper/src/social/layouts/types.ts` for the palette shape.

**Palette presets** — `apps/scraper/src/social/layouts/palettes.ts` ships 14 named presets so you don't have to hand-pick hex values. Pick by mood / setting:

| Name | Vibe | Good for |
|------|------|----------|
| `sunset` | Warm orange/red (default brand) | Marquee events, signature venues |
| `oceanic` | Deep blues | Concerts, nightlife, photography |
| `forest` | Forest green | Nature, wildlife, parks, gardens |
| `mono` | Black + white | Photography exhibitions, modern art |
| `neon` | Magenta + cyan glow | K-pop, EDM, gaming, street culture |
| `pastel` | Soft pink/peach | Family, weddings, brunch, wellness |
| `ink` | Indigo + bone | Literature, film, theatre, classical |
| `coral` | Coral + cream | Food, summer, beach, festivals |
| `lemon` | Citrus yellow | Family, brunch, food markets, sunny outdoor events |
| `plum` | Wine purple | Theatre, opera, wine tastings, late-night performances |
| `sage` | Muted green-grey | Wellness, yoga, mindfulness, herbal / nature workshops |
| `terracotta` | Earthy red-brown | Heritage, pottery, archaeology, traditional crafts |
| `cobalt` | Royal blue | Sports, tech, urban / civic events, business panels |
| `gold` | Warm metallic gold | Premium / signature events, gala, awards, fine dining |

Usage:

```ts
import { LAYOUTS, PALETTES } from "../../src/social/layouts/index.js";

const buf = await LAYOUTS.collage(base, {
  // …other ctx fields…
  palette: PALETTES.oceanic, // pass a full preset
});
```

You can mix presets across slides for visual variety (e.g. alternate `sunset` and `ink` across the 8-slide carousel) or override individual keys on top of a preset (`palette: { ...PALETTES.oceanic, brand: "#ff0066" }`).

**Image-driven palette (recommended default)** — `apps/scraper/src/social/layouts/auto-color.ts` exposes `derivePaletteFromImage(base)` which extracts the saturation-weighted dominant hue from the base image and returns a complete palette: `brand` set to the extracted colour, the rest of the keys copied from the closest semantic preset (so `paper` / `surface` / text colours stay internally coherent rather than fighting the new brand colour).

```ts
import { LAYOUTS, derivePaletteFromImage } from "../../src/social/layouts/index.js";

const base = readFileSync(`./output/social/{date}/rednote/{theme}/raw/event-${i + 1}.jpg`);
const { palette, preset, brand } = await derivePaletteFromImage(base);
// preset / brand are returned for logging — useful in post.json for retrospective analysis.

const buf = await LAYOUTS.collage(base, {
  // …other ctx fields…
  palette,
});
```

Use this as the default unless a slide is deliberately off-theme (e.g. you want the whole post in `mono` regardless of imagery). The algorithm is saturation-weighted so a small but vivid focal element (a red lantern, a green bonsai, a hot-pink stage light) wins over big greyish backgrounds — which is what you want for accent colour. Persist the chosen `preset` + `brand` per slide on `events[i]` in `post.json` so future runs can reproduce the look or audit colour drift.

### Step 2.5 — (Optional) Render a cover slide

If the post is a **multi-event compilation** (week-preview, weekend-guide, family, next-week themes — anything where you want a "tease all events at once" lead slide), render an extra `cover.png` as **slide 0** of the carousel.

The cover is NOT a P×S composition. It uses the dedicated **C-template** from `../_shared/single-image-templates.md` (`Layer 3 — Cover Templates`). Currently `C01-photo-mosaic` is the canonical cover layout:

- Hero photo upper-left (~720×720, marquee / strongest event)
- 4 supporting photos in a right column (380×170 each)
- 3 supporting photos in a bottom row (270×380 each)
- Title overlay on the hero — `本周 SG · 8 大精选` style, 120px white reversed on dark gradient + 64px accent italic subtitle
- Dark callout panel in the bottom-right (240×380 ink-coloured) carrying badge + secondary headline + meta
- Bottom dark CTA strip with `详情请访问 sgtoday.sg` (URL token accent-coloured, same Axis E.3 rules)
- Bottom footer strip with SG Today branding + issue number

Photo cells use `preserveAspectRatio="xMidYMid slice"` (cropping is acceptable on a cover — the goal is unified mosaic look, not faithful representation of each event). Pick a hero photo that survives square cropping.

Persist `cover: "cover.png"` on `post.json` to mark its presence. Skip the cover for single-event posts.

Worked example: `apps/scraper/output/social/2026-05-13/rednote/family/cover.png`.

### Step 3 — Generate the Chinese caption

Using the events captured in Step 1, write a fresh Xiaohongshu caption.

**Format:**
- **Up to 900 Chinese characters** (working ceiling — the platform's hard limit is 1000, but between 900–1000 the rednote web composer empirically drops paragraph breaks during paste, producing a wall-of-text rendering with no line spacing. Field-verified 2026-05-13 via `/sg-today-social-publish`.). Aim for 400–800 for readability; **never exceed 900** — the downstream publish skill will trim from the tail before saving the draft, dropping `📌 收藏…` / `更多活动 👉` lines first to stay below the ceiling. Above 1000 the platform truncates outright.
- **No markdown formatting in the body.** Rednote renders captions as plain text — `**bold**` shows literally as asterisks around the word, `# heading` shows the `#` character, `[link](url)` shows the bracket syntax raw. Use only:
  - Emoji (✅ render natively)
  - Line breaks (✅)
  - Plain punctuation including `·` `《》` `「」` etc (✅)
  - Hashtags at the end of the body (✅ — these are platform-native, not markdown)
- **Two file-structure headers only, and never more:** the `caption.md` file uses `## 标题` and `## 正文` as pipeline markers — both get stripped when pasting into the rednote composer. **Do NOT** add `## 标签` / `## tags` / any third header. Hashtags follow the body directly after one blank line — no section header, no separator above them. The rednote app shows tags inline at the very end of the post, not under a "Tags:" heading.
- **No `——` or `---` separators between sections.** Rednote captions read as a continuous list — line breaks alone are enough white space. The horizontal-rule pattern `——` we used earlier looked like markdown styling and broke the natural scroll rhythm. Use `1️⃣` `2️⃣` numbered emoji and blank lines between events; that's the structure.
- Numbered emoji list for events (1️⃣ 2️⃣ etc.).
- Each event: title, 📍 venue, 🕐 time, 💰 price.
- End with a CTA encouraging saves (收藏).
- Mention "更多活动 👉 sgtoday.sg".

**Style — vary every time:**
- Write as a friendly local who loves discovering events.
- Randomly pick a hook style for the opening line:
  - Question: "你知道这周有几个免费活动吗？"
  - Exclamation: "这个周末也太丰富了吧！"
  - Data: "8个活动，5个免费，全在地铁站旁边"
  - Suspense: "有一个活动99%的人都不知道..."
- Vary the CTA each time.
- Identify what makes THIS set of events special and build the narrative around it.
- Include a personal tip or recommendation.

**Tags:** Select **up to 10** (NOT 15-20 — the previous wording was wrong) from this pool, picking a different subset each time. Source of truth: `docs/marketing/strategy/overview.md` Tag strategy table, updated 2026-05-11.

```
#新加坡 #新加坡生活 #新加坡旅游 #新加坡攻略
#新加坡活动 #新加坡周末 #新加坡展览 #新加坡演唱会
#免费活动 #新加坡免费 #薅羊毛新加坡 #省钱攻略
#新加坡亲子 #新加坡遛娃 #亲子活动 #新加坡带娃
#周末去哪玩 #新加坡探店 #新加坡打卡 #小众景点
#新加坡周末好去处 #今天做什么 #下雨天去哪
```

**Never use `#SGToday`** on rednote captions. `#SGToday` is an English brand tag with 0 search volume in 小红书's Chinese-language index — spending a tag slot on it costs reach without delivering discovery. Brand presence on the platform comes from the image watermark + bio link, not the tag. Replace any SGToday slot with a `#新加坡{vertical}` Chinese tag (e.g. `#新加坡打卡`, `#新加坡探店`, `#新加坡省钱`). This rule does NOT apply to instagram — `#SGToday` is fine there because it's an English-language search index.

**Companion captions on other platforms (mandatory).** Whenever you write the rednote `caption.md`, you ALSO produce companion captions for the other three platforms in the same release day. Captions don't share text — each platform has its own voice — but the underlying event list is shared. Outputs:

- `apps/scraper/output/social/{date}/rednote/{theme}/caption.md` — this skill's job.
- `apps/scraper/output/social/{date}/instagram/{theme}/caption.md` — Instagram English (200-500 chars, ≤20 hashtags, `#SGToday` OK). See `sg-today-instagram` SKILL.
- `apps/scraper/output/social/{date}/facebook/{theme}/caption.md` — Facebook English. **Reuses Instagram's image set** (no own images). Body opens with a 60-80 char hook visible above the fold; OG preview card carries visuals. UTM: `?utm_source=facebook&utm_medium=page&utm_campaign={theme}`. Also produce a group-cross-post variant (`utm_medium=group`) targeted at parent/expat groups (Singapore Mums, Expats in Singapore, etc).
- `apps/scraper/output/social/{date}/threads/{theme}/caption.md` — Threads English. Conversational, text-only, no hashtags (Threads convention). Treat as the "Reddit-comment-style version of the IG caption". UTM: `?utm_source=threads&utm_medium=post`.

`mkdir -p` the `facebook/{theme}/` and `threads/{theme}/` directories if they don't exist. Skip a platform only on explicit opt-out ("rednote only"). Strategy reference: `docs/marketing/strategy/overview.md` Facebook (P2) + Threads (P3) sections.

### Step 4 — Write post.json

Write `apps/scraper/output/social/{date}/rednote/{theme}/post.json` matching the `PostOutput` shape in `apps/scraper/src/social/types.ts`. Required fields: `platform: "rednote"`, `theme`, `generated_at` (ISO), `date_range`, `title`, `text`, `tags`, `hook_style`, `highlight_event`, `images: ["event-1.png", …]`, `events: [...]` with each event's metadata and the local `image_file` filename. Also persist the layout key chosen per slide on each `events[i]` entry — useful for retrospective analysis when comparing CTR across layouts.

### Step 5 — Self-audit every rendered slide

Before reporting success, audit each `event-N.png` against the five-axis checklist in `../_shared/social-post-self-audit.md`. The checklist enforces three blocking pre-flight rules (event-driven palette, `contain` photo, source-image identity) **and** the five post-render axes (font size, collisions, empty space, spacing rhythm, salience of title / schedule / `sgtoday.sg`).

Read each rendered PNG back (`Read` tool), then write the audit verdict to the user response in the exact five-axis format:

```
**Axis A — Font size**: …
**Axis B — Collisions**: …
**Axis C — Empty space**: …
**Axis D — Spacing rhythm**: …
**Axis E — Salience**: …
```

If any axis is ❌, fix the layout call (palette override / context tweak / pick a different layout key) and re-render the offending slide. Loop until every slide reports ✅ on all five axes. **Don't proceed to Step 6 with a single ❌ slide.**

The same checklist applies whether the slide came from the default P×S catalog path or the Step 2.4 LAYOUTS fallback. The catalog `../_shared/single-image-templates.md` documents per-treatment frame rules and per-style chrome conventions — when auditing a P×S slide, cross-check the photo treatment was honoured (frame ratio = source ratio, zero crop / zero letterbox, photo positioned per the treatment's spec) and the style example was honoured (typography family, palette accents, decoration density). When auditing a LAYOUTS fallback slide, fall back to the generic axis tests. Persist `photo_treatment`, `style_example`, and `layout` slugs on `events[i]` in `post.json` so future runs can see which combo rendered each slide and compare visual performance over time.

### Step 6 — Report to user

Display:
- Number of events selected and slides generated.
- Output directory absolute path.
- The full caption text (for copy-paste into Xiaohongshu).
- The tags (for copy-paste).
- **Per slide**: which renderer produced it — `P×S: <P-slug> × <S-slug>` (default) or `LAYOUTS fallback: <key>` (image-unusable case) — so the user can request rerolls of either kind.
- The per-slide five-axis audit verdict (from Step 5).

## Requirements

- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env`.
- macOS: Hiragino Sans GB / Heiti TC are pre-installed. Linux/CI: install Noto CJK SC (`apt-get install fonts-noto-cjk`). The font stack in `layouts/types.ts` and `image.ts` falls through these in order.
- No external API keys, no browser automation, no AI image generation. The only network calls are to Supabase (event query) and source detail pages (image enrichment, ~N HTTP GETs per run).

## Notes

- **Bases are official source posters/photos.** Most layouts (`collage`, `overlay`, `block`, `card`) work on both photographic bases and promotional poster bases. `whitespace` assumes the base has a clean top region — fine for greenhouse / sky / wall photos, poor for posters.
- **Existing CLI scripts kept** — `apps/scraper/src/social/generate.ts` and the legacy templates remain in the tree but are no longer the entry point for this skill. The `layouts/` module is the canonical composer.
- **Why no AI image generation** — early experiments wired Gemini (image-to-image, via web-access skill) and canvas-design (poster-style cover/CTA) into this pipeline. Both worked but added ~5–15 minutes per run (Gemini latency × N), required a logged-in browser session and CDP plumbing, and produced non-deterministic output. The deterministic `layouts/` path is faster, repeatable, and visually competitive with the AI variants for this use case.
