# Social Media Post Generator — Design Spec

**Date:** 2026-04-24
**Status:** Approved
**Scope:** Two Claude Code skills (`sg-today-rednote`, `sg-today-instagram`) that query events from Supabase and generate ready-to-publish social media posts with auto-generated images and dynamic text.

---

## 1. Architecture

### File Structure

```
.agents/skills/sg-today/
├── sg-today-rednote/SKILL.md       # Xiaohongshu skill
└── sg-today-instagram/SKILL.md     # Instagram skill

apps/scraper/src/social/
├── generate.ts          # CLI entry point (parse args, orchestrate)
├── query.ts             # Query Supabase events + selection strategy
├── image.ts             # Image composition (sharp + @napi-rs/canvas)
├── text.ts              # Text generation (Claude API)
├── templates/
│   ├── rednote.ts       # Xiaohongshu layout (1080x1440, Chinese)
│   └── instagram.ts     # Instagram layout (1080x1350, English)
└── types.ts             # Social post type definitions

apps/scraper/output/social/          # Output directory (gitignored)
└── {YYYY-MM-DD}/
    ├── rednote/
    │   ├── cover.png
    │   ├── event-1.png ... event-N.png
    │   ├── cta.png
    │   └── post.json
    └── instagram/
        ├── cover.png
        ├── slide-1.png ... slide-N.png
        ├── cta.png
        └── post.json
```

### Dependencies

- **sharp** — image resizing, compositing, blur, overlay
- **@napi-rs/canvas** — text rendering with system fonts (Noto Sans CJK for Chinese, Outfit for English)
- **@anthropic-ai/sdk** — Claude API for dynamic text generation
- Existing: `@sg-today/types`, Supabase client from `apps/scraper/src/lib/store/supabase.ts`

---

## 2. CLI Interface

```bash
# Single post
pnpm tsx apps/scraper/src/social/generate.ts --platform <platform> --theme <theme>

# Batch (generates all 5 weekly posts for the platform)
pnpm tsx apps/scraper/src/social/generate.ts --platform <platform> --batch
```

### Parameters

| Param | Values | Required | Default |
|-------|--------|----------|---------|
| `--platform` | `rednote`, `instagram` | Yes | — |
| `--theme` | `week-preview`, `family`, `weekend-free`, `weekend-guide`, `next-week` | No (required if not `--batch`) | — |
| `--batch` | flag | No | false |
| `--date` | `YYYY-MM-DD` | No | today |
| `--max-events` | number | No | 8 |

### Theme Definitions

| Theme key | Rednote title angle | Instagram title angle | Date filter | Category filter |
|-----------|--------------------|-----------------------|-------------|-----------------|
| `week-preview` | 本周活动预览 | This Week in SG | `week` | `all` |
| `family` | 亲子活动推荐 | Family Events This Week | `week` | `family` |
| `weekend-free` | 周末免费活动 | Free This Weekend | `weekend` | `free` |
| `weekend-guide` | 周末活动攻略 | Weekend Top Picks | `weekend` | `all` |
| `next-week` | 下周值得期待 | Next Week Preview | `next-week` | `all` |

### Batch Schedule (maps to marketing guide)

| Day generated | Theme | Publish day |
|--------------|-------|-------------|
| Monday AM | `week-preview` | Monday 12 PM |
| Monday AM | `family` | Wednesday 12 PM |
| Monday AM | `weekend-free` | Friday 11 AM |
| Monday AM | `weekend-guide` | Saturday 10 AM |
| Monday AM | `next-week` | Sunday 6 PM |

### Skill Invocation

Skills parse user arguments and translate to CLI commands:

```
/sg-today-rednote weekend free   → --platform rednote --theme weekend-free
/sg-today-rednote batch          → --platform rednote --batch
/sg-today-instagram              → --platform instagram --theme weekend-guide (default)
/sg-today-instagram batch        → --platform instagram --batch
```

---

## 3. Event Query & Selection (`query.ts`)

### Query Strategy

1. Call `getEvents()` from `@sg-today/supabase-client` with date filter + category filter from theme
2. Filter results: exclude `is_sold_out`, exclude `status !== "active"`
3. Sort by selection score (see below)
4. Take top N events (default 8)

### Selection Scoring

Prefer events that make good social media content:

```
score = 0
+3  if has image_url (visual content)
+2  if is_free (high engagement topic)
+1  if venue.name is well-known (Esplanade, Gardens by the Bay, National Gallery, etc.)
+1  if category diversity bonus (no more than 2 events per category)
```

Events with images are strongly preferred. Only fall back to no-image events when there aren't enough with images.

---

## 4. Image Generation (`image.ts` + `templates/`)

### Three Image Types

#### Cover Image

| Property | Rednote | Instagram |
|----------|---------|-----------|
| Size | 1080 x 1440 | 1080 x 1350 |
| Background | First event's image (downloaded, resized, gaussian blur σ=20) + dark overlay (rgba 0,0,0,0.45) | Same |
| Fallback bg | Orange gradient (#FF6B35 → #FF8F5C) if no event image | Same |
| Title text | Chinese, 2 lines max, bold, white, centered | English, 2 lines max, bold, white, centered |
| Date text | Bottom center, smaller, white with 70% opacity | Same |
| Watermark | "sgtoday.sg" bottom-right corner, small, white 50% opacity | Same |
| Brand accent | Orange (#FF6B35) underline or highlight on key word | Same |

#### Event Slide

| Property | Rednote | Instagram |
|----------|---------|-----------|
| Size | 1080 x 1440 | 1080 x 1350 |
| Layout | Top 60%: event image / gradient placeholder. Bottom 40%: white info panel | Same |
| Number badge | Orange circle top-left "1/8" | Same |
| Event title | Chinese event name if available, fallback English, max 2 lines, bold | English, max 2 lines, bold |
| Info rows | 📍 venue, 🕐 time, 💰 price (or "免费"/"Free") | 📍 venue, 🕐 time, 💰 price |
| No-image fallback | Category gradient (from CATEGORY_GRADIENTS in types) + large emoji | Same |

#### CTA Image

| Property | Rednote | Instagram |
|----------|---------|-----------|
| Size | 1080 x 1440 | 1080 x 1350 |
| Background | Orange gradient (#FF6B35 → #FF8F5C) | Same |
| CTA text | "收藏这篇笔记！" / "关注 @SGToday" (white, large, centered) | "Save this post!" / "Follow @sgtoday.sg" |
| URL | "更多活动 👉 sgtoday.sg" | "More events → sgtoday.sg (link in bio)" |

### Image Composition Pipeline

```
1. Download event images (parallel, with timeout + fallback)
2. For each image type:
   a. Create base canvas via sharp (solid color or resized photo)
   b. Apply overlays (blur, dark layer) via sharp composite
   c. Render text layer via @napi-rs/canvas → export as PNG buffer
   d. Composite text layer onto base via sharp
   e. Save final PNG to output directory
```

### Font Strategy

- **Chinese text:** Noto Sans CJK SC (system font on macOS, install via `brew install font-noto-sans-cjk` if missing)
- **English text:** Outfit (load from `apps/web/node_modules/@next/font/` or system)
- **Fallback:** If fonts not found, use system default sans-serif
- **@napi-rs/canvas** `registerFont()` at startup

---

## 5. Text Generation (`text.ts`)

### Approach

Each invocation makes a fresh Claude API call. No fixed templates — the prompt gives Claude the event data, platform rules, and style guidelines, and lets it create freely.

### Prompt Structure

```
You are a social media content creator for SG Today (sgtoday.sg),
a Singapore event discovery platform.

PLATFORM: {rednote | instagram}
THEME: {theme description}
DATE RANGE: {start} — {end}

EVENTS:
{JSON array of selected events with title, venue, time, price, category, source_url}

PLATFORM RULES:
- {language, character count, tag count, format requirements from marketing guide}

STYLE GUIDELINES:
- Write as a friendly local who genuinely loves discovering events
- Each post should feel fresh — vary your hook style:
  * Question hooks ("你知道这周有几个免费活动吗？")
  * Exclamation hooks ("这个周末也太丰富了吧！")
  * Data hooks ("8个活动，5个免费，全在地铁站旁边")
  * Suspense hooks ("有一个活动99%的人都不知道...")
- Vary CTA style each time
- Highlight what makes THIS week's events special (a big concert, unusually many free events, a new exhibition, etc.)
- Include a personal tip or recommendation that feels authentic

OUTPUT FORMAT (JSON):
{
  "title": "cover image title text (short, punchy)",
  "text": "full post body text",
  "tags": ["tag1", "tag2", ...] (15-20 for rednote, 20-25 for instagram),
  "hook_style": "which style was used",
  "highlight_event": "which event was featured as the star"
}
```

### Variation Mechanisms

- **Hook style:** Prompt explicitly lists 4+ styles and asks Claude to pick one randomly
- **Tag selection:** Prompt provides the full tag pool; Claude selects a fresh subset each time
- **Angle:** Prompt asks Claude to identify the most interesting pattern in THIS week's events and build the narrative around it
- **No examples of complete posts in the prompt** — this prevents Claude from copying a template

### API Configuration

- Model: `claude-sonnet-4-20250514` (fast, cost-effective for content generation)
- Max tokens: 2000
- Temperature: 1.0 (maximum creativity)
- API key: `ANTHROPIC_API_KEY` env var (same pattern as `DEEPSEEK_API_KEY` in existing code)

---

## 6. Output Format (`post.json`)

```json
{
  "platform": "rednote",
  "theme": "weekend-free",
  "generated_at": "2026-04-24T10:00:00+08:00",
  "date_range": "2026-04-26 — 2026-04-27",
  "title": "...(cover image title)...",
  "text": "...(full post body)...",
  "tags": ["#新加坡", "#免费活动", "..."],
  "hook_style": "exclamation",
  "highlight_event": "Esplanade Free Jazz Concert",
  "images": ["cover.png", "event-1.png", "event-2.png", "...", "cta.png"],
  "events": [
    {
      "title": "Esplanade Free Jazz Concert",
      "venue": "Esplanade Outdoor Theatre",
      "time": "Sat, 7:30 PM",
      "price": "Free",
      "category": ["music", "free"],
      "source_url": "https://...",
      "image_file": "event-1.png",
      "has_original_image": true
    }
  ]
}
```

---

## 7. Skill Files

### `/sg-today-rednote` Skill

Parses user arguments, maps to CLI params, runs the generate script, and reports results. Handles:
- `weekend free` → `--platform rednote --theme weekend-free`
- `batch` → `--platform rednote --batch`
- No args → defaults to `--theme weekend-guide`
- After generation: displays the generated title, event count, and output path

### `/sg-today-instagram` Skill

Same structure as rednote skill but with `--platform instagram`. Handles identical argument patterns.

---

## 8. Error Handling

| Scenario | Behavior |
|----------|----------|
| No events found for filter | Log warning, exit with message "No events found for {theme}" |
| Event image download fails | Use gradient placeholder, log warning, continue |
| Claude API fails | Fallback: generate a simple structured text from event data without Claude (basic template) |
| Font not found | Use system default sans-serif, log warning |
| Output directory not writable | Error and exit |
| Supabase connection fails | Error and exit with message |

---

## 9. Gitignore

Add to project root `.gitignore`:
```
apps/scraper/output/
```

---

## 10. Future Extensions (Out of Scope)

- GitHub Actions cron to auto-generate weekly content
- Direct publishing to Xiaohongshu/Instagram via API
- A/B testing different hook styles based on engagement data
- QR code generation on CTA image
- Video/Reels generation
