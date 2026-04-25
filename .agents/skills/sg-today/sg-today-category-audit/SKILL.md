---
name: sg-today-category-audit
description: Audit event categories in the Supabase database. Use when the user wants to check, verify, or audit category accuracy, or says things like "check categories", "audit categories", "are events categorized correctly".
---

# SG Today — Category Audit

Audits all active events in the database to verify their categories are correct by re-running `categorizeEvent()` with current logic and comparing against stored values.

## Usage

No arguments needed. Just invoke the skill.

## Workflow

### Step 1: Export events from database

```bash
cd /Users/huili/Projects/sg-today && source .env.local && cd apps/scraper && pnpm exec tsx src/scripts/export-events.ts
```

This exports all active events to `/tmp/sg-today-events-audit.json`.

### Step 2: Run category comparison

Write a quick inline script or use a subagent to:

1. Read `/tmp/sg-today-events-audit.json`
2. Read `/Users/huili/Projects/sg-today/apps/scraper/src/lib/categorize.ts`
3. For each event, re-run `categorizeEvent(title, description, is_free, source, price_min, price_max)`
4. Compare the result with the stored `category` array
5. Report mismatches

### Step 3: Report results

Display a summary:
- Total events checked
- Events with correct categories
- Events with wrong categories (list each: title, current category, expected category)
- Category distribution (before vs after)
- Specific patterns of miscategorization

### Step 4: Suggest fix

If there are many mismatches, suggest running the scraper to re-populate:
```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper start:local
```

The scraper's `upsertEvents()` now recalculates categories on every upsert using the latest `categorizeEvent()` logic.

## How Categories Work

Categories are assigned by keyword matching in `apps/scraper/src/lib/categorize.ts`:

- **music**: concert, jazz, band, comedy, musical, world tour, etc.
- **arts**: exhibition, gallery, theatre, heritage, book club, etc.
- **food**: hawker, dining, cooking, pub crawl, etc.
- **sports**: run, yoga, fitness, tai chi, volleyball, etc.
- **family**: kids, children, storytelling, pokemon, etc.
- **workshops**: workshop, conference, summit, craft, etc.
- **free**: is_free=true OR (is_free unknown AND no prices)
- **others**: fallback when no category keyword matches

The `upsertEvents()` pipeline recalculates category and is_free on every scrape, ensuring the database always reflects the latest categorization logic.
