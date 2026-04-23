---
name: sg-today-rednote
description: Generate Xiaohongshu (RedNote) posts with auto-composed images and dynamic Chinese text from Supabase event data.
---

# SG Today — Xiaohongshu Post Generator

Generates ready-to-publish Xiaohongshu posts: cover image (1080x1440), event slides, CTA image, and Chinese caption with tags.

## Usage

Parse the user's arguments and map to CLI params:

| User input | CLI command |
|-----------|-------------|
| `weekend free` | `cd apps/scraper && pnpm exec tsx --env-file=../../.env src/social/generate.ts --platform rednote --theme weekend-free` |
| `weekend` or `weekend guide` | `cd apps/scraper && pnpm exec tsx --env-file=../../.env src/social/generate.ts --platform rednote --theme weekend-guide` |
| `week` or `week preview` | `cd apps/scraper && pnpm exec tsx --env-file=../../.env src/social/generate.ts --platform rednote --theme week-preview` |
| `family` | `cd apps/scraper && pnpm exec tsx --env-file=../../.env src/social/generate.ts --platform rednote --theme family` |
| `next week` or `next-week` | `cd apps/scraper && pnpm exec tsx --env-file=../../.env src/social/generate.ts --platform rednote --theme next-week` |
| `batch` | `cd apps/scraper && pnpm exec tsx --env-file=../../.env src/social/generate.ts --platform rednote --batch` |
| (no args) | `cd apps/scraper && pnpm exec tsx --env-file=../../.env src/social/generate.ts --platform rednote --theme weekend-guide` |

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

Using the event data from post.json, write a fresh Xiaohongshu caption in Chinese. Follow these rules:

**Format:**
- 300-800 Chinese characters
- Use numbered emoji list for events (1️⃣ 2️⃣ etc.)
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
- Vary the CTA each time — don't always use the same ending
- Identify what makes THIS set of events special and build the narrative around it
- Include a personal tip or recommendation

**Tags:** Select 15-20 from this pool (pick a different subset each time):
```
#新加坡 #新加坡生活 #新加坡旅游 #新加坡攻略 #SGToday
#新加坡活动 #新加坡周末 #新加坡展览 #新加坡演唱会
#免费活动 #新加坡免费 #薅羊毛新加坡 #省钱攻略
#新加坡亲子 #新加坡遛娃 #亲子活动 #新加坡带娃
#周末去哪玩 #新加坡探店 #新加坡打卡 #小众景点
#新加坡周末好去处 #今天做什么 #下雨天去哪
```

### Step 4: Update post.json

Write the generated `title`, `text`, `tags`, `hook_style`, and `highlight_event` back into post.json, replacing the placeholder values.

### Step 5: Report to user

Display:
- Post title and hook style
- Number of events selected and images generated
- Output directory path
- The full caption text (for copy-paste)
- The tags (for copy-paste)
- Note if any events used gradient placeholders (no original image)

## Output Location

`apps/scraper/output/social/{YYYY-MM-DD}/rednote/{theme}/`

## Requirements

- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env`
- Chinese font (Noto Sans CJK SC) installed for image text rendering (`brew install font-noto-sans-cjk-sc`)
