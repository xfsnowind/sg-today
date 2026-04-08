# CLAUDE.md

## Project Overview

SG Today is a Singapore event discovery platform. It scrapes events from 20+ sources and displays them via a Next.js web app. Monorepo managed by Turborepo + pnpm.

## Commands

```bash
pnpm dev              # Start all apps (web + scraper watch)
pnpm build            # Build all apps
pnpm lint             # oxlint across all apps
pnpm test             # vitest across all apps

# Web app
cd apps/web && pnpm dev           # Next.js dev (Turbopack)
cd apps/web && pnpm build         # Next.js production build

# Scraper
cd apps/scraper && pnpm test      # Run scraper tests
cd apps/scraper && pnpm tsx src/sources/eventbrite.ts  # Run single scraper
```

## Architecture

- `apps/web` — Next.js 15 App Router frontend, Tailwind v4, client-side Supabase
- `apps/web/app/admin/` — Admin panel (Supabase Auth): review flagged events, manage rules
- `apps/scraper` — TypeScript scrapers (tsx), one file per source in `src/sources/`
- `apps/scraper/src/lib/` — Shared utilities: date parsing, rule engine, validation, DeepSeek
- `apps/scraper/src/lib/handlers/` — Source-specific edge case handlers
- `packages/types` — Shared types: `Event`, `Venue`, `EventInsert`, `DateFormatRule`, `DeepSeekResponse`
- `packages/supabase-client` — `getEvents()` query wrapper with date/category/search filters
- `packages/analytics` — GA4 tracking abstraction (`trackEvent()`)

## Code Conventions

- **Package manager:** pnpm only. Never use npm or npx.
- **Linting:** oxlint (not eslint)
- **Formatting:** oxfmt (not prettier)
- **Module type:** `apps/scraper` uses ESM (`"type": "module"`), imports need `.js` extension
- **Commit style:** Conventional commits (`feat:`, `fix:`, `docs:`, `refactor:`)
- **No AI attribution:** Never include Co-Authored-By or Claude/AI mentions in commits
- **Language:** TypeScript throughout, strict mode

## Key Patterns

- Scrapers follow a common pattern: fetch → pass raw data to handler → `upsertEvents()`
- Scrapers are thin — they fetch data only. All date/time parsing is in `lib/`
- `upsertEvents()` in `apps/scraper/src/lib/upsert.ts` handles dedup via `UNIQUE(source, source_id)`
- `categorizeEvent()` in `apps/scraper/src/lib/categorize.ts` assigns categories by keyword matching
- `runScraper()` in `apps/scraper/src/runner.ts` wraps scraper execution with logging and `scraper_runs` tracking
- Web app uses CSS custom properties for theming (defined in `globals.css`)
- Supabase client is initialized client-side with `NEXT_PUBLIC_` env vars

## Date/Time Extraction (Self-Healing System)

Handler chain for date/time extraction (in priority order):

1. **DB Rules** (`rule-engine.ts`) — 10 dynamic rules in `date_format_rules` table
2. **Shared Parsers** (`schedule-parser.ts`, `date-utils.ts`) — recurring schedules, multi-session, grouped dates
3. **Source Handlers** (`lib/handlers/{source}.ts`) — SISTIC detail API, Sports Hub DOORS OPEN, etc.
4. **DeepSeek Inline** — integrated into SISTIC/Eventbrite/OnePA scrapers for arbitrary formats
5. **DeepSeek Post-Scrape** (`auto-fix.ts`) — catches remaining failures, generates new DB rules

DeepSeek is called during scraping when:

- SISTIC: `event_date_notes` parsers all fail (step 4 in `fetchDetailTime`)
- Eventbrite: multi-day events (>2 days) with recurring keywords in title
- OnePA: multi-day events (>7 days) span

Frontend features:

- "Open Today" section for exhibitions with live open/closed status based on museum hours
- Sold-out cards shown at 70% opacity with gray badge (not hidden)
- "Ended" badge on past time sections
- Same-source venue-suffix dedup (e.g., "Workshop @ Tampines" vs "Workshop @ Novena")

## Database

- **Supabase PostgreSQL** with PostGIS extension
- Main tables: `events`, `venues`, `categories`, `scraper_runs`, `date_format_rules`
- `date_format_rules` — dynamic extraction rules per source (regex + JS logic)
- `events.raw_date_text` — stores original date text for re-processing
- `events.review_status` — null | needs_review | auto_resolved | confirmed
- Events deduplicated by `UNIQUE(source, source_id)`
- Migrations in `supabase/migrations/`

## Environment

- `.env` at project root (not committed)
- Required: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- Optional: `EVENTBRITE_API_KEY`, `NEXT_PUBLIC_GA4_MEASUREMENT_ID`, `DEEPSEEK_API_KEY`, `RESEND_API_KEY`, `ADMIN_EMAIL`

## Deployment

- **Web**: Cloudflare Pages — auto-deploys from GitHub `main` branch
  - Build: `pnpm --filter @sg-today/web build:cf`
  - Config: `wrangler.toml` at project root
  - Env: `apps/web/.env.production` for `NEXT_PUBLIC_*` (baked at build time)
- **Scraper**: GitHub Actions — runs every 6 hours via cron
  - Workflow: `.github/workflows/scraper.yml`
  - Manual trigger: Actions tab → "Scraper" → "Run workflow"
  - Secrets: set in GitHub repo Settings → Secrets → Actions
- **Local scraper**: `pnpm --filter @sg-today/scraper start:local` (loads `.env`)
- **Local web**: `pnpm --filter @sg-today/web dev` (Turbopack)
