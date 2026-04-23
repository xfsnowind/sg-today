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

1. Run the CLI command
2. Wait for completion — the script queries Supabase, generates images via sharp, and generates text via Claude API
3. Report results to the user:
   - Post title and hook style
   - Number of events selected
   - Number of images generated (cover + slides + CTA)
   - Output directory path
   - If any events had no image (used gradient placeholder)
4. Open the generated `post.json` and display:
   - Caption text (for pasting into Instagram)
   - Hashtags (for pasting into first comment)

## Output Location

`apps/scraper/output/social/{YYYY-MM-DD}/instagram/{theme}/`

## Requirements

- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env`
- `ANTHROPIC_API_KEY` in `.env` (optional — falls back to basic text if missing)
