# SG Today

Event discovery platform for Singapore — aggregates events from 15 sources and presents them in a visual, filterable interface.

**Live:** https://sgtoday.sg

## Tech Stack

- **Frontend:** Next.js 15 (App Router, Turbopack) + React 19 + Tailwind v4
- **Backend/DB:** Supabase (PostgreSQL + PostGIS)
- **Scraper:** Node.js + tsx
- **Monorepo:** Turborepo + pnpm
- **Linting/Formatting:** oxlint + oxfmt

## Project Structure

```
sg-today/
├── apps/
│   ├── web/              # Next.js frontend
│   │   ├── app/          # App Router pages
│   │   └── components/   # UI components
│   └── scraper/          # Event data scrapers
│       └── src/
│           ├── sources/  # Per-source scrapers (eventbrite, meetup, etc.)
│           ├── lib/      # Shared utils (supabase, categorize, upsert)
│           └── runner.ts # Scraper execution framework
├── packages/
│   ├── types/            # Shared TypeScript types (Event, Venue, etc.)
│   ├── supabase-client/  # Supabase query wrappers
│   └── analytics/        # GA4 tracking abstraction
├── supabase/
│   └── migrations/       # Database migrations
└── docs/                 # Design specs, mockups, marketing plans
```

## Data Sources

| Source                    | Method           | Status |
| ------------------------- | ---------------- | ------ |
| Eventbrite                | REST API         | Active |
| Meetup                    | GraphQL (gql2)   | Active |
| Visit Singapore (STB)     | HTML scraping    | Active |
| Gardens by the Bay        | HTML scraping    | Active |
| National Gallery          | HTML scraping    | Active |
| OnePA (Community Centres) | HTML scraping    | Active |
| SISTIC                    | API + scraping   | Active |
| NParks                    | HTML scraping    | Active |
| Sports Hub                | HTML scraping    | Active |
| NLB (public libraries)    | Events API       | Active |
| Luma                      | Page data (JSON) | Active |
| Esplanade                 | HTML scraping    | Active |
| Sentosa                   | Sitemap + pages  | Active |
| Mandai                    | HTML scraping    | Active |
| ActiveSG                  | Stub, reads none | Idle   |

## Getting Started

### Prerequisites

- Node.js 20+
- pnpm 10+
- Supabase project (free tier works)

### Setup

```bash
# Clone
git clone git@github.com:xfsnowind/sg-today.git
cd sg-today

# Install dependencies
pnpm install

# Configure environment
cp .env.example .env
# Fill in your Supabase and API keys

# Run database migration
# (apply supabase/migrations/20260403000000_initial_schema.sql to your Supabase project)

# Start development
pnpm dev
```

### Environment Variables

| Variable                         | Required | Description                              |
| -------------------------------- | -------- | ---------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`       | Yes      | Supabase project URL                     |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`  | Yes      | Supabase anonymous key                   |
| `SUPABASE_SERVICE_ROLE_KEY`      | Yes      | Supabase service role key (scraper only) |
| `EVENTBRITE_API_KEY`             | No       | Eventbrite API key                       |
| `NEXT_PUBLIC_GA4_MEASUREMENT_ID` | No       | Google Analytics 4 measurement ID        |

### Commands

```bash
pnpm dev          # Start all apps in dev mode
pnpm build        # Build all apps
pnpm lint         # Lint all apps (oxlint)
pnpm test         # Run all tests
```

### Run a specific scraper

```bash
cd apps/scraper
pnpm tsx src/sources/eventbrite.ts
```

## License

Private
