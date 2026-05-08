---
name: sg-today-rednote
description: Generate Xiaohongshu (RedNote) posts by querying Supabase for events, composing each event slide with the layouts/ module, and writing a Chinese caption — fully deterministic, no AI image generation.
---

# SG Today — Xiaohongshu Post Generator

Produces ready-to-publish Xiaohongshu carousel slides — one slide per selected event — and a Chinese caption with tags.

**Pipeline at a glance:**

1. Fetch events from Supabase (Chinese-flavoured selection, venue extraction, hi-res image enrichment).
2. Compose each event slide via `apps/scraper/src/social/layouts/` — `LAYOUTS[layoutKey](base, ctx)`. Pick `collage` / `overlay` / `block` / `whitespace` / `card` per slide. Mixing layouts within one post is encouraged for visual rhythm.
3. Write the Chinese caption + tags.
4. Write `post.json`.
5. Report file paths + caption + tags to the user.

**No AI image generation, no cover, no CTA.** A post is just N event slides. Bases are the official source posters/photos already stored in `events.image_url` (the image-enricher upgrades each to its hi-res variant before the layout sees it). Composition is fully deterministic, runs offline once events are fetched, and produces identical output across runs.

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

## Event Selection — Chinese-flavoured, not an Instagram copy

Use `audience: "cn"` when calling `selectEvents()`. This stacks a **+2 Chinese-friendly bonus** on top of the base value-bias score, so the events Xiaohongshu sees are **not** the same set as Instagram for the same theme. Bonus triggers:

- **CJK title** — any event whose title contains Han characters (e.g. `余天告别演唱会`, `新春灯会`).
- **K-pop / world-tour markers** — IVE / BTS / BLACKPINK / TWICE / SEVENTEEN / NCT / EXO / NewJeans / ITZY / aespa / Stray Kids / RIIZE / ZeroBaseOne / LE SSERAFIM / (G)I-DLE, plus generic `k-pop` / `kpop` / `world tour`.
- **Chinese cultural keywords** — `penjing`, `calligraphy`, `tea ceremony`, `chinese opera`, `lion dance`, `dim sum`, `mooncake`.

The bonus is **orthogonal to value bias** — `weekend-guide` (value bias) on rednote favours K-pop concerts and signature-venue ticketed shows, while `weekend-guide` on instagram keeps the general-audience mix. Source of truth: `apps/scraper/src/social/query.ts` (`CN_FRIENDLY_KEYWORDS`, `chineseFriendlyBonus`, `selectEvents`).

If a generated rednote post looks too "western" (e.g. all English-titled jazz nights), grow the keyword list in `query.ts` rather than hand-curating events. ADD-only — don't remove existing keywords without tests.

## Workflow

### Step 1 — Fetch events from Supabase

Run a one-off tsx script to call `queryEvents()` and `toSelectedEvent()` with `audience: "cn"`. The query helper does three things:

1. **Selects events** by date filter / category / value bias / Chinese-flavour bonus.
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
  const base = readFileSync(`./output/social/{date}/rednote/{theme}/raw/event-${i + 1}.jpg`);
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
    // Optional: palette override per slide for visual rhythm
    // palette: { brand: "#5b8def" },
  };
  const buf = await LAYOUTS[layoutByIndex[i]](base, ctx);
  writeFileSync(`./output/social/{date}/rednote/{theme}/event-${i + 1}.png`, buf);
}
```

Use existing helpers from `apps/scraper/src/social/translate.ts` (`resolveTitleZh`, `localizeTimeZh`) for the `titleZh` and `timeZh` fields.

**Palette overrides** (optional): each layout has its own `DEFAULT_PALETTE`. Pass `ctx.palette` (Partial) to override per-slide colours — useful for visual rhythm across an 8-slide carousel, or for branding a specific theme. See `apps/scraper/src/social/layouts/types.ts` for the palette shape.

### Step 3 — Generate the Chinese caption

Using the events captured in Step 1, write a fresh Xiaohongshu caption.

**Format:**
- 300–800 Chinese characters.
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

**Tags:** Select 15–20 from this pool (pick a different subset each time):

```
#新加坡 #新加坡生活 #新加坡旅游 #新加坡攻略 #SGToday
#新加坡活动 #新加坡周末 #新加坡展览 #新加坡演唱会
#免费活动 #新加坡免费 #薅羊毛新加坡 #省钱攻略
#新加坡亲子 #新加坡遛娃 #亲子活动 #新加坡带娃
#周末去哪玩 #新加坡探店 #新加坡打卡 #小众景点
#新加坡周末好去处 #今天做什么 #下雨天去哪
```

### Step 4 — Write post.json

Write `apps/scraper/output/social/{date}/rednote/{theme}/post.json` matching the `PostOutput` shape in `apps/scraper/src/social/types.ts`. Required fields: `platform: "rednote"`, `theme`, `generated_at` (ISO), `date_range`, `title`, `text`, `tags`, `hook_style`, `highlight_event`, `images: ["event-1.png", …]`, `events: [...]` with each event's metadata and the local `image_file` filename. Also persist the layout key chosen per slide on each `events[i]` entry — useful for retrospective analysis when comparing CTR across layouts.

### Step 5 — Report to user

Display:
- Number of events selected and slides generated.
- Output directory absolute path.
- The full caption text (for copy-paste into Xiaohongshu).
- The tags (for copy-paste).
- The layout key used per slide, so the user can request rerolls if a particular layout misbehaved on a particular base.

## Requirements

- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env`.
- macOS: Hiragino Sans GB / Heiti TC are pre-installed. Linux/CI: install Noto CJK SC (`apt-get install fonts-noto-cjk`). The font stack in `layouts/types.ts` and `image.ts` falls through these in order.
- No external API keys, no browser automation, no AI image generation. The only network calls are to Supabase (event query) and source detail pages (image enrichment, ~N HTTP GETs per run).

## Notes

- **Bases are official source posters/photos.** Most layouts (`collage`, `overlay`, `block`, `card`) work on both photographic bases and promotional poster bases. `whitespace` assumes the base has a clean top region — fine for greenhouse / sky / wall photos, poor for posters.
- **Existing CLI scripts kept** — `apps/scraper/src/social/generate.ts` and the legacy templates remain in the tree but are no longer the entry point for this skill. The `layouts/` module is the canonical composer.
- **Why no AI image generation** — early experiments wired Gemini (image-to-image, via web-access skill) and canvas-design (poster-style cover/CTA) into this pipeline. Both worked but added ~5–15 minutes per run (Gemini latency × N), required a logged-in browser session and CDP plumbing, and produced non-deterministic output. The deterministic `layouts/` path is faster, repeatable, and visually competitive with the AI variants for this use case.
