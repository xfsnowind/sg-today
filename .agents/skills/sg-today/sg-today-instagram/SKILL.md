---
name: sg-today-instagram
description: Generate Instagram posts by querying Supabase for events, generating event-slide backgrounds via Gemini (web-access skill) and cover / CTA via canvas-design, then composing final images with sharp text overlays.
---

# SG Today — Instagram Post Generator

Produces ready-to-publish Instagram carousel posts: a cover image (1080×1350), one image per selected event, a CTA image, and an English caption with hashtags.

**Pipeline at a glance:**

1. Fetch events from Supabase (general-audience selection)
2. **Cover + CTA** — generate poster-style art via the **canvas-design** skill (typography-led, brand-coherent). Saved with text already baked in.
3. **Event slides** — generate one natural-looking photo background per event via **Gemini** (`https://gemini.google.com/app`) using the **web-access** skill, then overlay event text (title, venue, time, price) using the existing `sharp` / `@napi-rs/canvas` helpers in `apps/scraper/src/social/image.ts`.
4. Write `post.json` + all PNG slides into the standard output directory
5. Generate the English caption + hashtags, write back into `post.json`, report to user

**Why this split:**

- canvas-design is strong on poster-style composition (massive typography, brand coherence, minimal-text design) — perfect for cover + CTA where the slide *is* the design.
- Gemini is strong on naturalistic photography ("phone photo a real person took") — perfect for event slides where the slide is *about an event happening at a real venue*.
- Mixing the two avoids the "all 10 slides feel like AI posters" problem and the "all 10 slides feel like stock photos" problem.

## Output Location

`apps/scraper/output/social/{YYYY-MM-DD}/instagram/{theme}/`

Files written: `cover.png`, `event-1.png` … `event-N.png`, `cta.png`, `post.json`.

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
- `--max-events N` — cap events per post (default: 8)
- `--date YYYY-MM-DD` — override the reference date for the date filter

## Event Selection — general audience

Use `audience: "general"` when calling `selectEvents()`. There is **no Chinese-friendly bonus** — picks are driven purely by the theme's value bias (weekend-free → free events, weekend-guide → marquee paid events at signature venues, etc.). For the symmetric Xiaohongshu behaviour see the `sg-today-rednote` skill. Source of truth: `apps/scraper/src/social/query.ts` (`selectEvents`).

## Workflow

### Step 1 — Fetch events from Supabase

Run a one-off tsx script to call the existing `queryEvents()` and `toSelectedEvent()` helpers with `audience: "general"`. Do NOT run the full `generate.ts` CLI — it would also generate (then discard) the old gradient/photo images.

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
    const { events, dateRange } = await queryEvents(THEMES[theme], maxEvents, "general");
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
| N+1 | cta | **canvas-design** (poster-style, text baked into the design) | "Discover more 👉 sgtoday.sg" |

N = events.length, capped by `--max-events` (default 8).

### Step 3a — Generate cover + CTA via canvas-design

Invoke the `canvas-design` skill twice — once for cover, once for CTA. Each invocation produces a `.md` philosophy file plus the final `.png`. Treat canvas-design as a sibling tool: feed it the **design brief**, not raw event data, and let it interpret.

**Brief for the cover:**

> Design a 1080×1350 portrait poster for an Instagram carousel cover. Brand: SG Today (Singapore events discovery). Required text on the canvas:
> - Title: `{post title}` (English, large, primary)
> - Date range: `{dateRange}` (small accent)
> - Tiny brand mark: `SG Today · sgtoday.sg` (footer corner)
>
> Mood: {theme vibe — e.g. "weekend abundance", "family warmth", "free-and-discoverable"}. Brand orange `#FF6B35` available as accent (use sparingly). Use editorial English typography. Audience is young locals, expats and tourists on Instagram — the design should feel curated, editorial, not stock-photo-with-text-slapped-on. No event photos required; the cover IS the typography.

**Brief for the CTA:**

> Design a 1080×1350 portrait poster as a closing slide for an Instagram carousel. Brand: SG Today. Required text:
> - Primary callout: `Discover more 👉 sgtoday.sg`
> - Sub-line: `Save this post · Updated weekly` (or equivalent that varies)
>
> Mood: clean, confident, one strong CTA. Brand orange `#FF6B35` can be used more boldly here than on the cover. Minimal-text poster aesthetic. No event content. Audience is Instagram — the brand should land softly, not aggressively.

Save each output (canvas-design typically writes both `.md` and `.png`) into:

- `apps/scraper/output/social/{date}/instagram/{theme}/cover.png` (final cover, ready for publish)
- `apps/scraper/output/social/{date}/instagram/{theme}/cta.png` (final CTA, ready for publish)
- Move the philosophy `.md` files into `apps/scraper/output/social/{date}/instagram/{theme}/design/cover.md` and `.../design/cta.md` (kept for future iteration; not published).

**Do NOT post-process the canvas-design PNG** — its text is part of the art. Don't re-overlay text via sharp on the cover/CTA.

### Step 3b — Generate event slide backgrounds via Gemini (web-access skill)

Use the `web-access` skill to drive `https://gemini.google.com/app`. Do NOT use the dola URL for this skill — Gemini is the chosen model. Do not modify either URL.

**Constraints baked into every prompt** (append to all event-slide prompts):

> Photorealistic, natural lighting, candid documentary style. Looks like a phone photo a real person took. Avoid AI-illustration look, avoid plastic skin, avoid hyper-saturated colors, avoid surreal composition. No text, no captions, no watermarks, no logos in the image. Aspect ratio 4:5 portrait, 1080×1350.

**Per-event prompt template** — fill in `{...}` from the event data; keep it concrete and grounded in the real Singapore venue so Gemini doesn't hallucinate fantasy scenes:

> A photograph that depicts {event.title}. Setting: {event.venue}, Singapore. Capture the type of activity ({event.category[0]} — e.g. live concert / art exhibition / family workshop / nature walk / food market). Natural lighting matching {weekday/weekend evening or daytime per event.time}. People are present but not the focus. {append constraints}

**Driving Gemini through web-access:**

1. Invoke the web-access skill (`/web-access:web-access`). It will run the dependency check and start the CDP proxy.
2. Open `https://gemini.google.com/app` in a new background tab via `/new`.
3. Find the prompt input (typically `div[contenteditable]` or `textarea` near the bottom of the chat). Use `execCommand("insertText", ...)` followed by an `InputEvent("input")` so Gemini's React state registers the text — `value=` alone often won't activate the submit button.
4. Submit (press Enter or click the send button). Wait for the image to render — Gemini streams; poll with `/eval` for the `<img>` element appearing inside the response bubble.
5. Extract the image URL from the rendered `<img src>` (it'll usually be a `googleusercontent.com` URL or a base64 blob).
6. Download the image to a temp path with `curl` (or, if it's base64, decode it directly to disk). Save as `apps/scraper/output/social/{date}/instagram/{theme}/raw/event-{N}.png`.
7. Repeat for each event. Reuse the same Gemini tab for the whole batch — keeps context warm and avoids opening N tabs.
8. Close the Gemini tab when all event backgrounds are downloaded.

**Quality gate** — after each download, open the image and confirm:
- ✅ No visible AI-text artifacts (no garbled letters)
- ✅ No watermark / logo
- ✅ Looks like a real photo, not an illustration
- ❌ If it looks AI-generated (plastic skin, surreal lighting, melted faces), regenerate with a slightly tweaked prompt — emphasis on "documentary, candid, phone photo" tends to help.

### Step 4 — Compose event slides with sharp text overlays

This step **only applies to event slides** (cover + CTA already finalised in Step 3a).

Use the existing helpers in `apps/scraper/src/social/image.ts` and the templates in `apps/scraper/src/social/templates/instagram.ts` — **do NOT rewrite the text-rendering logic**. The flow per event slide:

1. Read `raw/event-{N}.png` into a `Buffer`.
2. Resize to 1080×1350 if Gemini returned a different size (sharp `.resize()`).
3. Apply a soft dark gradient overlay at the bottom (existing helper) so white text stays legible.
4. Render the text overlay via `renderText()` (uses `@napi-rs/canvas`).
5. `compositeOnBase()` to merge the gradient + text overlay onto the Gemini base.
6. Write the final PNG to `apps/scraper/output/social/{date}/instagram/{theme}/event-{N}.png`.

The simplest path is a small tsx script that imports the existing template helpers and calls them with the Gemini PNG as the `base` instead of `createGradientBuffer()` / event `image_url`. Aim to **reuse**, not duplicate, the rendering pipeline.

### Step 5 — Generate dynamic English caption

Using the event data captured in step 1, write a fresh Instagram caption in English.

**Format:**
- 200–500 characters (concise)
- Numbered list with emoji prefixes per event
- Each event: emoji + title — venue, time
- End with CTA + "link in bio"

**Style — vary every time:**
- Write as a friendly local who loves discovering events
- Randomly pick a hook style for the opening line:
  - Question: "Did you know there are X free events this weekend?"
  - Exclamation: "This weekend is packed!"
  - Data: "8 events, 5 free, all near MRT"
  - Suspense: "Most people don't know about this..."
- Vary the CTA each time
- Identify what makes THIS set of events special and build the narrative around it
- Include a personal tip or recommendation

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

### Step 6 — Write post.json

Write `apps/scraper/output/social/{date}/instagram/{theme}/post.json` matching the `PostOutput` shape in `apps/scraper/src/social/types.ts`. Required fields: `platform: "instagram"`, `theme`, `generated_at` (ISO), `date_range`, `title`, `text`, `tags`, `hook_style`, `highlight_event`, `images: ["cover.png", "event-1.png", ..., "cta.png"]`, `events: [...]` with each event's metadata + the local `image_file` filename.

### Step 7 — Report to user

Display:

- Post title and hook style
- Number of events selected and slides generated
- Output directory absolute path
- The full caption text (for pasting into Instagram)
- The hashtags (for pasting into the first comment)
- A note if any Gemini generation needed retry, and what was tweaked

## Requirements

- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env`
- **canvas-design skill** available (used for cover + CTA). Lives at `~/.claude/skills/canvas-design/`. Has its own `canvas-fonts/` directory the skill will pull from.
- **web-access skill** dependencies satisfied (Node 22+, Chrome with `chrome://inspect/#remote-debugging` enabled, CDP proxy reachable on `localhost:3456`). Run `/web-access:web-access` once before starting if unsure.
- A logged-in Gemini account in the user's Chrome (the web-access skill reuses the user's day-to-day browser session).

## Notes

- **Existing CLI scripts are kept** — `apps/scraper/src/social/generate.ts` and the templates remain untouched. They are no longer the entry point for this skill, but `query.ts`, `types.ts`, `image.ts`, and the helpers inside the templates ARE reused so we don't duplicate text-rendering logic.
- **Why Gemini for events, canvas-design for cover/CTA** — chosen by the user. Cover and CTA are brand surfaces (typography-led, "the design IS the message"); event slides are about real-world events at real venues (need photographic naturalism). Mixing the two avoids both "all 10 slides feel like AI posters" and "all 10 slides feel like stock photos". Don't collapse them onto one tool without confirmation.
- **Why Gemini and not Dola for the photo half** — chosen by the user. Do not switch to dola.com without confirmation. Do not modify the URLs `https://gemini.google.com/app` or `https://www.dola.com/chat/create-image`.
- **Why "no text in the Gemini image" but "text baked into the canvas-design image"** — image-generation models render text unreliably, so Gemini outputs naked photo backgrounds and sharp owns the text on event slides. canvas-design is code-driven and renders typography precisely, so its text on cover/CTA is reliable and the design wouldn't make sense without it.
