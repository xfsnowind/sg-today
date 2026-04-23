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

1. Run the CLI command
2. Wait for completion — the script queries Supabase, generates images via sharp, and generates text via Claude API
3. Report results to the user:
   - Post title and hook style
   - Number of events selected
   - Number of images generated
   - Output directory path
   - If any events had no image (used gradient placeholder)
4. Open the generated `post.json` and display the caption text and tags for easy copy-paste

## Output Location

`apps/scraper/output/social/{YYYY-MM-DD}/rednote/{theme}/`

## Requirements

- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env`
- `ANTHROPIC_API_KEY` in `.env` (optional — falls back to basic text if missing)
- Chinese font (Noto Sans CJK SC) installed for image text rendering
