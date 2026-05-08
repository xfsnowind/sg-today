---
name: sg-today-instagram
description: Generate Instagram posts by querying Supabase for events, composing each event slide with the layouts/ module, and writing an English caption — fully deterministic, no AI image generation.
---

# SG Today — Instagram Post Generator

Produces ready-to-publish Instagram carousel slides — one slide per selected event — and an English caption with hashtags.

**Pipeline at a glance:**

1. Fetch events from Supabase (general-audience selection, venue extraction, hi-res image enrichment).
2. Compose each event slide via `apps/scraper/src/social/layouts/` — `LAYOUTS[layoutKey](base, ctx)`. Pick `collage` / `overlay` / `block` / `whitespace` / `card` per slide. Mixing layouts within one post is encouraged for visual rhythm.
3. Write the English caption + hashtags.
4. Write `post.json`.
5. Report file paths + caption + hashtags to the user.

**No AI image generation, no cover, no CTA.** A post is just N event slides. Bases are the official source posters/photos already stored in `events.image_url` (the image-enricher upgrades each to its hi-res variant before the layout sees it). Composition is fully deterministic, runs offline once events are fetched, and produces identical output across runs.

## Output Location

`apps/scraper/output/social/{YYYY-MM-DD}/instagram/{theme}/`

Files written: `event-1.png` … `event-N.png`, `post.json`.

## Themes

| User input | theme | dateFilter | categoryFilter | valueBias |
|-----------|-------|------------|----------------|-----------|
| `weekend free` / `free weekend` | `weekend-free` | weekend | free | free |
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

## Event Selection — general audience

Use `audience: "general"` when calling `selectEvents()`. There is **no Chinese-friendly bonus** — picks are driven purely by the theme's value bias (weekend-free → free events, weekend-guide → marquee paid events at signature venues, etc.). For the symmetric Xiaohongshu behaviour see `sg-today-rednote` SKILL.md. Source: `apps/scraper/src/social/query.ts` (`selectEvents`).

## Workflow

### Step 1 — Fetch events from Supabase

Run a one-off tsx script to call `queryEvents()` and `toSelectedEvent()` with `audience: "general"`. The query helper does three things:

1. **Selects events** by date filter / category / value bias.
2. **Extracts venue** (`extractVenueFromDescription`) — many events have `venue_id = NULL` but encode the venue inside `events.description` in a recognisable shape (sistic short-line, sportshub trailing parens, onepa CC parens, nlb `📍 Library —`). Falls back to `"Singapore"` only when no rule matches.
3. **Enriches image_url** (`resolveBestImage` in `image-enricher.ts`) — fetches each selected event's source detail page and pulls a higher-resolution hero (sistic 436×326 → 1194×556, etc.). On any failure the original `image_url` is preserved.

```bash
cd apps/scraper && pnpm exec tsx --env-file=../../.env -e '
  (async () => {
    const { THEMES } = await import("./src/social/types.js");
    const { queryEvents, toSelectedEvent } = await import("./src/social/query.js");
    const theme = process.argv[1];
    const maxEvents = parseInt(process.argv[2] ?? "8", 10);
    const { events, dateRange } = await queryEvents(THEMES[theme], maxEvents, "general");
    console.log(JSON.stringify({ theme, dateRange, events: events.map(toSelectedEvent) }, null, 2));
  })();
' weekend-guide 8
```

Capture stdout — that is the canonical event list for this run. Each `SelectedEvent` carries `title`, `venue` (already extracted), `time`, `price`, `category`, `source_url`, `image_url` (already enriched), `is_free`. See `apps/scraper/src/social/types.ts`.

### Step 2 — Pick a layout per slide and compose

Each event slide is rendered by `LAYOUTS[key](base, ctx)` from `apps/scraper/src/social/layouts/index.ts`. Five styles ship:

| Key | Visual | Best for |
|-----|--------|----------|
| `collage` | Magazine / scrapbook — circular cutout + cream paper + brand disc | Strongest hero shot. Default for marquee events (concerts, exhibitions). |
| `overlay` | Full-bleed image + bottom dark gradient + reversed text | Photo-led events with a clean composition. |
| `block` | Full-bleed image + frosted rounded card | When the photo is busy; the card isolates type. |
| `whitespace` | Full-bleed image + text in the photo's natural negative space | Photographic bases with a clean top region (sky / wall / glass roof). **Avoid for promotional poster bases** — posters have no natural negative space. |
| `card` | Legacy framed-card layout (image card on top, meta row below) | Safe fallback if other layouts misbehave on a particular base. |

**Mixing layouts within one post is encouraged.** A reasonable default for an 8-slide weekend-guide:

| Slide | Layout |
|-------|--------|
| Marquee event 1 (e.g. K-pop concert) | `collage` |
| Marquee event 2 | `overlay` |
| Workshop with poster art | `block` |
| Workshop with poster art | `block` |
| Photographic event (nature, food) | `whitespace` |
| Mid-tier event | `overlay` |
| Mid-tier event | `collage` |
| Closer event | `card` |

You decide the mapping per run — there is no auto-picker.

**Render skeleton** (one-shot script, not committed):

```ts
import { readFileSync, writeFileSync } from "node:fs";
import { LAYOUTS, type LayoutContext, type LayoutKey } from "../../src/social/layouts/index.js";

const events = /* the SelectedEvent[] from Step 1 */;
const layoutByIndex: LayoutKey[] = ["collage", "overlay", "block", "block", "whitespace", "overlay", "collage", "card"];

for (let i = 0; i < events.length; i++) {
  const e = events[i];
  // Download e.image_url (or use a previously-saved raw/event-N file).
  const base = readFileSync(`./output/social/{date}/instagram/{theme}/raw/event-${i + 1}.jpg`);
  const ctx: LayoutContext = {
    platform: "instagram",
    index: i + 1,
    total: events.length,
    titleZh: e.title,    // ignored on instagram by most layouts; keep raw English
    titleEn: e.title,
    venue: e.venue,
    timeZh: e.time,
    price: e.price,
    brandUrl: "sgtoday.sg",
    // Optional: palette override per slide for visual rhythm
    // palette: { brand: "#5b8def" },
  };
  const buf = await LAYOUTS[layoutByIndex[i]](base, ctx);
  writeFileSync(`./output/social/{date}/instagram/{theme}/event-${i + 1}.png`, buf);
}
```

**Palette overrides** (optional): each layout has its own `DEFAULT_PALETTE`. Pass `ctx.palette` (Partial) to override per-slide colours — useful for visual rhythm across an 8-slide carousel, or for branding a specific theme. See `apps/scraper/src/social/layouts/types.ts` for the palette shape.

### Step 3 — Generate the English caption

Using the events captured in Step 1, write a fresh Instagram caption.

**Format:**
- 200–500 characters (concise).
- Numbered list with emoji prefixes per event.
- Each event: emoji + title — venue, time.
- End with CTA + "link in bio".

**Style — vary every time:**
- Write as a friendly local who loves discovering events.
- Randomly pick a hook style for the opening line:
  - Question: "Did you know there are X free events this weekend?"
  - Exclamation: "This weekend is packed!"
  - Data: "8 events, 5 free, all near MRT"
  - Suspense: "Most people don't know about this..."
- Vary the CTA each time.
- Identify what makes THIS set of events special and build the narrative around it.
- Include a personal tip or recommendation.

**Hashtags:** Select 20–25 from this pool (pick a different subset each time, place in the first comment when posting):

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

### Step 4 — Write post.json

Write `apps/scraper/output/social/{date}/instagram/{theme}/post.json` matching the `PostOutput` shape in `apps/scraper/src/social/types.ts`. Required fields: `platform: "instagram"`, `theme`, `generated_at` (ISO), `date_range`, `title`, `text`, `tags`, `hook_style`, `highlight_event`, `images: ["event-1.png", …]`, `events: [...]` with each event's metadata and the local `image_file` filename. Also persist the layout key chosen per slide on each `events[i]` entry — useful for retrospective analysis when comparing CTR across layouts.

### Step 5 — Report to user

Display:
- Number of events selected and slides generated.
- Output directory absolute path.
- The full caption text (for pasting into Instagram).
- The hashtags (for pasting into the first comment).
- The layout key used per slide, so the user can request rerolls if a particular layout misbehaved on a particular base.

## Requirements

- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env`.
- macOS: Hiragino Sans GB / Heiti TC are pre-installed. Linux/CI: install Noto CJK SC (`apt-get install fonts-noto-cjk`). The font stack in `layouts/types.ts` and `image.ts` falls through these in order.
- No external API keys, no browser automation, no AI image generation. The only network calls are to Supabase (event query) and source detail pages (image enrichment, ~N HTTP GETs per run).

## Notes

- **Bases are official source posters/photos.** Most layouts (`collage`, `overlay`, `block`, `card`) work on both photographic bases and promotional poster bases. `whitespace` assumes the base has a clean top region — fine for greenhouse / sky / wall photos, poor for posters.
- **Existing CLI scripts kept** — `apps/scraper/src/social/generate.ts` and the legacy templates remain in the tree but are no longer the entry point for this skill. The `layouts/` module is the canonical composer.
- **Why no AI image generation** — early experiments wired Gemini (image-to-image, via web-access skill) and canvas-design (poster-style cover/CTA) into this pipeline. Both worked but added ~5–15 minutes per run (Gemini latency × N), required a logged-in browser session and CDP plumbing, and produced non-deterministic output. The deterministic `layouts/` path is faster, repeatable, and visually competitive with the AI variants for this use case.
