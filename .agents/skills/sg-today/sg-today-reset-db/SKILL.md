---
name: sg-today-reset-db
description: Delete all events and occurrences from the Supabase database. Use this skill when the user wants to clear, reset, or wipe the events database, or says things like "delete all events", "empty the database", "clean the DB", or "start fresh".
---

# SG Today — Reset Database (Delete All Events)

Deletes all rows from `event_occurrences` and `events` tables in Supabase. This is a destructive, irreversible operation — the scraper must be re-run afterwards to repopulate data.

## Usage

No arguments needed. Just invoke the skill.

## Workflow

### Step 1: Confirm with user

This is a destructive operation. Before running, always ask:

> "This will permanently delete ALL events and occurrences from the database. You'll need to re-run the scraper to repopulate. Proceed?"

Only continue if the user explicitly confirms.

### Step 2: Run the delete script

```bash
set -a && source .env && set +a && cd apps/scraper && pnpm exec tsx src/scripts/delete-all-events.ts
```

### Step 3: Report results

The script outputs before/after counts. It exits 1 and prints `Failed to …` when a count or a delete fails or a row is left: stop there and tell the user. On success the last line is `After: 0 events, 0 occurrences` or `Database is already empty. Nothing to delete.` Relay the counts to the user, e.g.:

> Deleted 1033 events and 2337 occurrences. Database is now empty.

### Step 4: Suggest next step

After deletion, remind the user they can repopulate by running the scraper:

```bash
pnpm --filter @sg-today/scraper start:local
```
