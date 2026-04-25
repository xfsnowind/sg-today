---
name: sg-today-category-audit
description: Audit event categories in the Supabase database using AI subagents to verify each event's category is correct. Use when the user wants to check, verify, or audit category accuracy, or says things like "check categories", "audit categories", "are events categorized correctly".
---

# SG Today — Category Audit

> **Warning:** This skill uses AI subagents to review every event and consumes significant tokens. Expect 3 parallel agents processing ~300 events each.

Uses parallel subagents to review ALL events in the database and verify their categories are correct based on the event's actual content (title + description), not just keyword matching.

## Valid Categories

| Category | Description |
|----------|-------------|
| music | Concerts, live music, DJ sets, comedy shows, musicals |
| arts | Exhibitions, galleries, theatre, heritage tours, book clubs, film |
| food | Food festivals, dining, cooking classes, pub crawls |
| sports | Running, yoga, fitness, martial arts, tai chi, esports |
| family | Kids events, storytelling, playground, toddler activities |
| workshops | Workshops, seminars, conferences, craft sessions, courses |
| free | Event is free (is_free=true or no pricing info) |
| others | Events that don't fit any specific category above |

An event can have multiple categories (e.g., ["music", "free"]).

## Workflow

### Step 1: Export events from database

```bash
cd /Users/huili/Projects/sg-today && pnpm exec tsx --env-file=.env.local apps/scraper/src/scripts/export-events.ts
```

This exports all active events to `/tmp/sg-today-events-audit.json` and prints category distribution.

### Step 2: Partition events for subagents

Read `/tmp/sg-today-events-audit.json`. Split events into roughly equal batches (target ~300-350 events per agent, max 3 agents).

### Step 3: Spawn subagents (all in one message)

Spawn up to 3 subagents in parallel. Each agent reviews its batch of events and judges whether the stored category is correct.

**Subagent prompt template:**

````
You are a category audit agent for SG Today, a Singapore event discovery platform.

Your task: review each event below and judge whether its stored category is correct.

**Valid categories:** music, arts, food, sports, family, workshops, others, free
- "free" should only be present if the event is genuinely free (is_free=true, or both price_min and price_max are null)
- "others" is the fallback when no specific category fits
- An event can have multiple categories (e.g., a free kids workshop = ["workshops", "family", "free"])

**For each event, decide:**
1. Is the current category array correct? (yes/no)
2. If no, what should it be? Consider:
   - The event title (primary signal)
   - The event description (secondary signal, may be null)
   - is_free / price_min / price_max (for "free" category)
   - Common sense: "Stretch Band Workout" is sports not music, "Comedy Show" is music/arts not others, "Book Club" is arts not others

**Events to review (JSON):**
EVENTS_JSON_ARRAY

**Output format — write a JSON file to OUTPUT_PATH:**
```json
{
  "agent_id": AGENT_ID,
  "total_reviewed": <number>,
  "total_correct": <number>,
  "total_wrong": <number>,
  "issues": [
    {
      "id": "<event id>",
      "title": "<event title>",
      "source": "<source>",
      "current_category": ["..."],
      "suggested_category": ["..."],
      "reason": "<brief explanation>"
    }
  ]
}
```

Only include events with WRONG categories in the `issues` array. Events with correct categories should only be counted in `total_correct`.

Be strict but practical:
- "others" is acceptable for genuinely uncategorizable events (networking, social meetups, flea markets)
- Don't flag minor ambiguities (e.g., a dance fitness class tagged as both "sports" and "arts" is fine)
- DO flag clear errors (e.g., paid event tagged "free", comedy show tagged "others", tai chi tagged "others")
````

### Step 4: Merge results

After all agents complete, read all output JSON files. Merge the issues into a single report.

### Step 5: Report to user

Display:
- Total events reviewed
- Total correct / total wrong
- Wrong events grouped by issue type:
  - **Missing category**: should have a category but has "others"
  - **Wrong category**: has a specific category but it's wrong
  - **Wrong "free"**: marked free but has prices, or not free but should be
- Full list of all wrong events with: title, current → suggested category, reason
- Suggestions for keywords to add to `categorize.ts` if patterns emerge

### Step 6: Suggest fix

If many events have wrong categories, suggest:
1. Update keywords in `apps/scraper/src/lib/categorize.ts`
2. Re-run the scraper to recalculate categories:
```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper start:local
```
