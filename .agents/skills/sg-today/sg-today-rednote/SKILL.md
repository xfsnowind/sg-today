---
name: sg-today-rednote
description: Generate Xiaohongshu (RedNote) posts by querying Supabase for events, generating event-slide backgrounds via Gemini (web-access skill) and cover / CTA via canvas-design, then composing final images with sharp text overlays.
---

# SG Today — Xiaohongshu Post Generator

Produces ready-to-publish Xiaohongshu posts: a cover image (1080×1440), one image per selected event, a CTA image, and a Chinese caption with tags.

**Pipeline at a glance:**

1. Fetch events from Supabase (Chinese-flavoured selection)
2. **Cover + CTA** — generate poster-style art via the **canvas-design** skill (typography-led, brand-coherent). Saved with text already baked in.
3. **Event slides** — generate one natural-looking photo background per event via **Gemini** (`https://gemini.google.com/app`) using the **web-access** skill, then overlay event text (title, venue, time, price) using the existing `sharp` / `@napi-rs/canvas` helpers in `apps/scraper/src/social/image.ts`.
4. Write `post.json` + all PNG slides into the standard output directory
5. Generate the Chinese caption + tags, write back into `post.json`, report to user

**Why this split:**

- canvas-design is strong on poster-style composition (massive typography, brand coherence, minimal-text design) — perfect for cover + CTA where the slide *is* the design.
- Gemini is strong on naturalistic photography ("phone photo a real person took") — perfect for event slides where the slide is *about an event happening at a real venue*.
- Mixing the two avoids the "all 10 slides feel like AI posters" problem and the "all 10 slides feel like stock photos" problem.

## Output Location

`apps/scraper/output/social/{YYYY-MM-DD}/rednote/{theme}/`

Files written: `cover.png`, `event-1.png` … `event-N.png`, `cta.png`, `post.json`.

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
- `--max-events N` — cap events per post (default: 8)
- `--date YYYY-MM-DD` — override the reference date for the date filter

## Event Selection — Chinese-flavoured, not an Instagram copy

Use `audience: "cn"` when calling `selectEvents()`. This stacks a **+2 Chinese-friendly bonus** on top of the base value-bias score, so the events Xiaohongshu sees are **not** the same set as Instagram for the same theme. Bonus triggers:

- **CJK title** — any event whose title contains Han characters (e.g. `余天告别演唱会`, `新春灯会`).
- **K-pop / world-tour markers** — IVE / BTS / BLACKPINK / TWICE / SEVENTEEN / NCT / EXO / NewJeans / ITZY / aespa / Stray Kids / RIIZE / ZeroBaseOne / LE SSERAFIM / (G)I-DLE, plus generic `k-pop` / `kpop` / `world tour`.
- **Chinese cultural keywords** — `penjing`, `calligraphy`, `tea ceremony`, `chinese opera`, `lion dance`, `dim sum`, `mooncake`.

The bonus is **orthogonal to value bias** — `weekend-guide` (value bias) on rednote favours K-pop concerts and signature-venue ticketed shows, while `weekend-guide` on instagram keeps the general-audience mix. Source of truth: `apps/scraper/src/social/query.ts` (`CN_FRIENDLY_KEYWORDS`, `chineseFriendlyBonus`, `selectEvents`).

If a generated rednote post looks too "western" (e.g. all English-titled jazz nights), grow the keyword list in `query.ts` rather than hand-curating events. ADD-only — don't remove existing keywords without tests.

## Workflow

### Step 1 — Fetch events from Supabase

Run a one-off tsx script to call the existing `queryEvents()` and `toSelectedEvent()` helpers with `audience: "cn"`. Do NOT run the full `generate.ts` CLI — it would also generate (then discard) the old gradient/photo images.

`queryEvents()` does two extra things on top of selecting events:

- **Venue extraction (`extractVenueFromDescription` in `query.ts`)** — many events have `venue_id = NULL` in the DB but encode the venue inside `events.description` in a recognisable shape. The helper falls back to source-aware extraction (sistic short-line, sportshub trailing parens, onepa CC parens, nlb `📍 Library —`) before giving up to "Singapore". You don't need to do anything; `toSelectedEvent` reads the result.
- **Image enrichment (`resolveBestImage` in `image-enricher.ts`)** — fetches each selected event's source detail page and pulls a higher-resolution hero (sistic 436×326 → 1194×556, eventbrite 1024 → 1880). Enabled by default. Set `enrichImages: false` only when you must skip the network (e.g. tests). On any failure the original `image_url` is preserved.

**Recommended invocation** (writes selected events as JSON to stdout — note the longer timeout since enrichment hits N+1 detail pages):

```bash
cd apps/scraper && pnpm exec tsx --env-file=../../.env -e '
  import("./src/social/types.js").then(async ({ THEMES }) => {
    const { queryEvents, toSelectedEvent } = await import("./src/social/query.js");
    const theme = process.argv[1];
    const maxEvents = parseInt(process.argv[2] ?? "8", 10);
    const { events, dateRange } = await queryEvents(THEMES[theme], maxEvents, "cn");
    console.log(JSON.stringify({ theme, dateRange, events: events.map(toSelectedEvent) }, null, 2));
  })
' weekend-guide 8
```

Capture stdout — that is the canonical event list for this run. Each `SelectedEvent` carries `title`, `venue` (already venue-extracted), `time`, `price`, `category`, `source_url`, `image_url` (already image-enriched), `is_free` (see `apps/scraper/src/social/types.ts`).

### Step 2 — Plan the slides

For each post you'll generate this many slides:

| index | role | how generated | text source |
|-------|------|---------------|-------------|
| 0 | cover | **canvas-design** (poster-style, text baked into the design) | post title + date range |
| 1..N | event | **Gemini → sharp text overlay** | title, venue, time, price |
| N+1 | cta | **canvas-design** (poster-style, text baked into the design) | "更多活动 👉 sgtoday.sg" |

N = events.length, capped by `--max-events` (default 8).

### Step 3a — Generate cover + CTA via canvas-design

Invoke the `canvas-design` skill twice — once for cover, once for CTA. Each invocation produces a `.md` philosophy file plus the final `.png`. Treat canvas-design as a sibling tool: feed it the **design brief**, not raw event data, and let it interpret.

**Brief for the cover:**

> Design a 1080×1440 portrait poster for a Xiaohongshu carousel cover. Brand: SG Today (Singapore events discovery). Required text on the canvas:
> - Title: `{post title}` (Chinese, large, primary)
> - Date range: `{dateRange}` (small accent)
> - Tiny brand mark: `SG Today · sgtoday.sg` (footer corner)
>
> Mood: {theme vibe — e.g. "weekend abundance", "family warmth", "free-and-discoverable"}. Brand orange `#FF6B35` available as accent (use sparingly). Use Chinese-language typography (Noto Sans CJK SC available in `./canvas-fonts` if needed). Audience is Chinese-speaking visitors and locals on Xiaohongshu — the design should feel curated, editorial, not stock-photo-with-text-slapped-on. No event photos required; the cover IS the typography.

**Brief for the CTA:**

> Design a 1080×1440 portrait poster as a closing slide for a Xiaohongshu carousel. Brand: SG Today. Required text:
> - Primary callout: `更多活动 👉 sgtoday.sg`
> - Sub-line: `收藏这篇笔记 · 每周更新` (or equivalent that varies)
>
> Mood: clean, confident, one strong CTA. Brand orange `#FF6B35` can be used more boldly here than on the cover. Minimal-text poster aesthetic. No event content. Audience is Xiaohongshu — the brand should land softly, not aggressively.

Save each output (canvas-design typically writes both `.md` and `.png`) into:

- `apps/scraper/output/social/{date}/rednote/{theme}/cover.png` (final cover, ready for publish)
- `apps/scraper/output/social/{date}/rednote/{theme}/cta.png` (final CTA, ready for publish)
- Move the philosophy `.md` files into `apps/scraper/output/social/{date}/rednote/{theme}/design/cover.md` and `.../design/cta.md` (kept for future iteration; not published).

**Do NOT post-process the canvas-design PNG** — its text is part of the art. Don't re-overlay text via sharp on the cover/CTA.

### Step 3b — Generate event slide backgrounds via Gemini (web-access skill)

Use the `web-access` skill to drive `https://gemini.google.com/app`. Do NOT use the dola URL for this skill — Gemini is the chosen model. Do not modify either URL.

**Constraints baked into every prompt** (append to all event-slide prompts):

> Photorealistic, natural lighting, candid documentary style. Looks like a phone photo a real person took. Avoid AI-illustration look, avoid plastic skin, avoid hyper-saturated colors, avoid surreal composition. No text, no captions, no watermarks, no logos in the image. Aspect ratio 3:4 portrait, 1080×1440.

**Per-event prompt template** — fill in `{...}` from the event data; keep it concrete and grounded in the real Singapore venue so Gemini doesn't hallucinate fantasy scenes:

> A photograph that depicts {event.title}. Setting: {event.venue}, Singapore. Capture the type of activity ({event.category[0]} — e.g. live concert / art exhibition / family workshop / nature walk / food market). Natural lighting matching {weekday/weekend evening or daytime per event.time}. People are present but not the focus. {append constraints}

**Driving Gemini through web-access:**

1. Invoke the web-access skill (`/web-access:web-access`). It will run the dependency check and start the CDP proxy.
2. Open `https://gemini.google.com/app` in a new background tab via `/new`.
3. Find the prompt input (typically `div[contenteditable]` or `textarea` near the bottom of the chat). Use `execCommand("insertText", ...)` followed by an `InputEvent("input")` so Gemini's React state registers the text — `value=` alone often won't activate the submit button.
4. Submit (press Enter or click the send button). Wait for the image to render — Gemini streams; poll with `/eval` for the `<img>` element appearing inside the response bubble.
5. Extract the image URL from the rendered `<img src>` (it'll usually be a `googleusercontent.com` URL or a base64 blob).
6. Download the image to a temp path with `curl` (or, if it's base64, decode it directly to disk). Save as `apps/scraper/output/social/{date}/rednote/{theme}/raw/event-{N}.png`.
7. Repeat for each event. Reuse the same Gemini tab for the whole batch — keeps context warm and avoids opening N tabs.
8. Close the Gemini tab when all event backgrounds are downloaded.

**Quality gate** — after each download, open the image and confirm:
- ✅ No visible AI-text artifacts (no garbled letters)
- ✅ No watermark / logo
- ✅ Looks like a real photo, not an illustration
- ❌ If it looks AI-generated (plastic skin, surreal lighting, melted faces), regenerate with a slightly tweaked prompt — emphasis on "documentary, candid, phone photo" tends to help.

### Step 4 — Compose event slides with sharp text overlays

This step **only applies to event slides** (cover + CTA already finalised in Step 3a).

Use the existing helpers in `apps/scraper/src/social/image.ts` and the templates in `apps/scraper/src/social/templates/rednote.ts` — **do NOT rewrite the text-rendering logic**. The flow per event slide:

1. Read `raw/event-{N}.png` into a `Buffer`.
2. Resize to 1080×1440 if Gemini returned a different size (sharp `.resize()`).
3. Apply a soft dark gradient overlay at the bottom (existing helper) so white text stays legible.
4. Render the text overlay via `renderText()` (uses `@napi-rs/canvas` with Noto Sans CJK SC for Chinese).
5. `compositeOnBase()` to merge the gradient + text overlay onto the Gemini base.
6. Write the final PNG to `apps/scraper/output/social/{date}/rednote/{theme}/event-{N}.png`.

The simplest path is a small tsx script that imports the existing template helpers and calls them with the Gemini PNG as the `base` instead of `createGradientBuffer()` / event `image_url`. Aim to **reuse**, not duplicate, the rendering pipeline.

### Step 5 — Generate dynamic Chinese caption

Using the event data captured in step 1, write a fresh Xiaohongshu caption in Chinese.

**Format:**
- 300–800 Chinese characters
- Numbered emoji list for events (1️⃣ 2️⃣ etc.)
- Each event: title, 📍 venue, 🕐 time, 💰 price
- End with a CTA encouraging saves (收藏)
- Mention "更多活动 👉 sgtoday.sg"

**Style — vary every time:**
- Write as a friendly local who loves discovering events
- Randomly pick a hook style for the opening line:
  - Question: "你知道这周有几个免费活动吗？"
  - Exclamation: "这个周末也太丰富了吧！"
  - Data: "8个活动，5个免费，全在地铁站旁边"
  - Suspense: "有一个活动99%的人都不知道..."
- Vary the CTA each time
- Identify what makes THIS set of events special and build the narrative around it
- Include a personal tip or recommendation

**Tags:** Select 15–20 from this pool (pick a different subset each time):

```
#新加坡 #新加坡生活 #新加坡旅游 #新加坡攻略 #SGToday
#新加坡活动 #新加坡周末 #新加坡展览 #新加坡演唱会
#免费活动 #新加坡免费 #薅羊毛新加坡 #省钱攻略
#新加坡亲子 #新加坡遛娃 #亲子活动 #新加坡带娃
#周末去哪玩 #新加坡探店 #新加坡打卡 #小众景点
#新加坡周末好去处 #今天做什么 #下雨天去哪
```

### Step 6 — Write post.json

Write `apps/scraper/output/social/{date}/rednote/{theme}/post.json` matching the `PostOutput` shape in `apps/scraper/src/social/types.ts`. Required fields: `platform: "rednote"`, `theme`, `generated_at` (ISO), `date_range`, `title`, `text`, `tags`, `hook_style`, `highlight_event`, `images: ["cover.png", "event-1.png", ..., "cta.png"]`, `events: [...]` with each event's metadata + the local `image_file` filename.

### Step 7 — Report to user

Display:

- Post title and hook style
- Number of events selected and slides generated
- Output directory absolute path
- The full caption text (for copy-paste into Xiaohongshu)
- The tags (for copy-paste)
- A note if any Gemini generation needed retry, and what was tweaked

## Requirements

- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env`
- Chinese font (Noto Sans CJK SC) installed for sharp text rendering on event slides: `brew install font-noto-sans-cjk-sc`
- **canvas-design skill** available (used for cover + CTA). Lives at `~/.claude/skills/canvas-design/`. Has its own `canvas-fonts/` directory the skill will pull from.
- **web-access skill** dependencies satisfied (Node 22+, Chrome with `chrome://inspect/#remote-debugging` enabled, CDP proxy reachable on `localhost:3456`). Run `/web-access:web-access` once before starting if unsure.
- A logged-in Gemini account in the user's Chrome (the web-access skill reuses the user's day-to-day browser session).

## Notes

- **Existing CLI scripts are kept** — `apps/scraper/src/social/generate.ts` and the templates remain untouched. They are no longer the entry point for this skill, but `query.ts`, `types.ts`, `image.ts`, and the helpers inside the templates ARE reused so we don't duplicate text-rendering logic.
- **Why Gemini for events, canvas-design for cover/CTA** — chosen by the user. Cover and CTA are brand surfaces (typography-led, "the design IS the message"); event slides are about real-world events at real venues (need photographic naturalism). Mixing the two avoids both "all 10 slides feel like AI posters" and "all 10 slides feel like stock photos". Don't collapse them onto one tool without confirmation.
- **Why Gemini and not Dola for the photo half** — chosen by the user. Do not switch to dola.com without confirmation. Do not modify the URLs `https://gemini.google.com/app` or `https://www.dola.com/chat/create-image`.
- **Why "no text in the Gemini image" but "text baked into the canvas-design image"** — image-generation models render text unreliably (especially Chinese), so Gemini outputs naked photo backgrounds and sharp owns the text on event slides. canvas-design is code-driven and renders typography precisely, so its text on cover/CTA is reliable and the design wouldn't make sense without it.
