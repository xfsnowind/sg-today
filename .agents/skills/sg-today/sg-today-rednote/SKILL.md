---
name: sg-today-rednote
description: Generate Xiaohongshu (RedNote) posts by querying Supabase for events, composing each event slide with the layouts/ module, and writing a Chinese caption — fully deterministic, no AI image generation.
---

# SG Today — Xiaohongshu Post Generator

Produces ready-to-publish Xiaohongshu carousel slides — one slide per selected event — and a Chinese caption with tags.

**Pipeline at a glance:**

1. Fetch events from Supabase (Chinese-flavoured selection, venue extraction, hi-res image enrichment).
2. **Auto-pick** layout + palette per event — the layout key from the decision matrix in Step 2, the palette from `derivePaletteFromImage(base)`. Compose via `LAYOUTS[layoutKey](base, ctx)`. Vary layouts across the carousel so no two adjacent slides share a layout.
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

Each event slide is rendered by `LAYOUTS[key](base, ctx)` from `apps/scraper/src/social/layouts/index.ts`. Seventeen styles ship — 16 photo-driven and 1 illustration-driven (no source photo required):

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

### Auto-picking layout per event — decision matrix

Don't hand-pick. Read each event's `category` / `title` / `venue` and walk the matrix top-to-bottom; first matching row wins. List candidates in priority order — pick the 1st choice unless that key was used on the previous slide (then fall through to the 2nd, etc.).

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

let prev: LayoutKey | null = null;
for (let i = 0; i < events.length; i++) {
  const e = events[i];
  const base = readFileSync(`./output/social/{date}/rednote/{theme}/raw/event-${i + 1}.jpg`);
  const layoutKey = pickLayout(e, prev);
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
  const buf = await LAYOUTS[layoutKey](base, ctx);
  writeFileSync(`./output/social/{date}/rednote/{theme}/event-${i + 1}.png`, buf);
  // Persist layoutKey + preset + brand on events[i] for post.json.
  prev = layoutKey;
}
```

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
