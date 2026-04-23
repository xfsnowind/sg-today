---
name: sg-today-instagram
description: Generate Instagram posts with auto-composed images and dynamic English text from Supabase event data.
---

# SG Today — Instagram Post Generator

Generates ready-to-publish Instagram carousel posts: cover image (1080x1350), event slides, CTA image, and English caption with hashtags.

## Usage

Parse the user's arguments and map to CLI params:

| User input | CLI command |
|-----------|-------------|
| `weekend free` or `free weekend` | `cd apps/scraper && pnpm exec tsx --env-file=../../.env src/social/generate.ts --platform instagram --theme weekend-free` |
| `weekend` or `weekend guide` | `cd apps/scraper && pnpm exec tsx --env-file=../../.env src/social/generate.ts --platform instagram --theme weekend-guide` |
| `week` or `week preview` | `cd apps/scraper && pnpm exec tsx --env-file=../../.env src/social/generate.ts --platform instagram --theme week-preview` |
| `family` | `cd apps/scraper && pnpm exec tsx --env-file=../../.env src/social/generate.ts --platform instagram --theme family` |
| `next week` or `next-week` | `cd apps/scraper && pnpm exec tsx --env-file=../../.env src/social/generate.ts --platform instagram --theme next-week` |
| `batch` | `cd apps/scraper && pnpm exec tsx --env-file=../../.env src/social/generate.ts --platform instagram --batch` |
| (no args) | `cd apps/scraper && pnpm exec tsx --env-file=../../.env src/social/generate.ts --platform instagram --theme weekend-guide` |

Optional flags the user may specify:
- `--max-events N` — limit events per post (default: 8)
- `--date YYYY-MM-DD` — override the reference date

All commands must be run from `/Users/huili/Projects/sg-today`.

## Workflow

### Step 1: Generate images

Run the CLI command. It queries Supabase events, selects the best ones, and generates all images (cover, event slides, CTA). Text in post.json will be placeholder.

### Step 2: Read event data

Read the generated `post.json` from the output directory. Extract the `events` array — this is the data you'll use to write the caption.

### Step 3: Generate dynamic caption (YOU do this — not an API call)

Using the event data from post.json, write a fresh Instagram caption in English. Follow these rules:

**Format:**
- 200-500 characters (concise)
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
- Vary the CTA each time — don't always use the same ending
- Identify what makes THIS set of events special and build the narrative around it
- Include a personal tip or recommendation

**Hashtags:** Select 20-25 from this pool (pick a different subset each time, place in first comment):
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

### Step 4: Update post.json

Write the generated `title`, `text`, `tags`, `hook_style`, and `highlight_event` back into post.json, replacing the placeholder values.

### Step 5: Report to user

Display:
- Post title and hook style
- Number of events selected and images generated
- Output directory path
- The full caption text (for pasting into Instagram)
- The hashtags (for pasting into first comment)
- Note if any events used gradient placeholders (no original image)

## Output Location

`apps/scraper/output/social/{YYYY-MM-DD}/instagram/{theme}/`

## Requirements

- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env`
