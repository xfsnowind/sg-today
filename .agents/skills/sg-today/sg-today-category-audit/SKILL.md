---
name: sg-today-category-audit
description: Audit event categories in the Supabase database using AI subagents to verify each event's category is correct. Use when the user wants to check, verify, or audit category accuracy, or says things like "check categories", "audit categories", "are events categorized correctly".
---

# SG Today — Category Audit

> **Warning:** This skill uses AI subagents to review every event and consumes significant tokens. Spawns up to 5 parallel agents processing ~250–350 events each.

Uses parallel subagents to review ALL events in the database and verify their categories are correct based on the event's actual content (title + description), not just keyword matching. After all agents finish, the skill merges their issues and **writes a Markdown report** to `docs/audits/category/YYYY-MM-DD.md`.

## Valid Categories

| Category  | Description                                                       |
| --------- | ----------------------------------------------------------------- |
| music     | Concerts, live music, DJ sets, comedy shows, musicals             |
| arts      | Exhibitions, galleries, theatre, heritage tours, book clubs, film |
| food      | Food festivals, dining, cooking classes, pub crawls               |
| sports    | Running, yoga, fitness, martial arts, tai chi, esports            |
| family    | Kids events, storytelling, playground, toddler activities         |
| workshops | Workshops, seminars, conferences, craft sessions, courses         |
| free      | Event is free (is_free=true or no pricing info)                   |
| others    | Events that don't fit any specific category above                 |

An event can have multiple categories (e.g., ["music", "free"]).

## Workflow

### Step 1: Export events from database

```bash
cd /Users/huili/Projects/sg-today && pnpm exec tsx --env-file=.env apps/scraper/src/scripts/export-events.ts
```

This exports all active events to `/tmp/sg-today-events-audit.json` and prints category distribution.

### Step 2: Partition events for subagents

Read `/tmp/sg-today-events-audit.json`. Split events into roughly equal batches.

- Target **~250–350 events per agent**.
- `num_agents = min(5, ceil(total_events / 300))`.
- Minimum 3 agents, **maximum 5 agents**.

For ~1300 events, 4 agents of ~325 or 5 agents of ~265 both work — pick whichever yields the cleaner partition. Write each batch to `/tmp/cat-batch-{N}.json` so agents read only their slice from disk.

### Step 3: Spawn subagents (all in one message)

Spawn up to 5 subagents in parallel. Each agent reviews its batch of events and judges whether the stored category is correct.

**Implementation hint to give each agent:** loading hundreds of events into LLM context per call is wasteful. Tell each agent to write a small `mjs`/`tsx` script that reads its input JSON, applies keyword/regex rules in code, and writes the output file in one pass — then run that script once. Agents that loop with per-event LLM calls will time out.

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

After all agents complete, read every `apps/scraper/category-audit-{N}.json` and combine into one merged result. Resolve `source_url` per event by joining issues against the audit DB (or `/tmp/sg-today-events-audit.json`) so report tables can use clickable markdown links.

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm tsx -e "
import { readFileSync, writeFileSync } from 'fs';
import Database from 'better-sqlite3';

let total_reviewed = 0, total_correct = 0, total_wrong = 0;
const issues = [];
for (let i = 1; i <= 5; i++) {
  let d; try { d = JSON.parse(readFileSync(\`category-audit-\${i}.json\`, 'utf8')); } catch { continue; }
  total_reviewed += d.total_reviewed || 0;
  total_correct += d.total_correct || 0;
  total_wrong += d.total_wrong || 0;
  for (const it of d.issues || []) issues.push({ ...it, batch: i });
}

// Attach source_url and per-source totals
const db = new Database('audit.db');
const urlMap = new Map(db.prepare('SELECT id, source_url FROM events').all().map(r => [r.id, r.source_url]));
const totalsBySrc = {};
for (const e of db.prepare('SELECT id, source FROM events').all()) {
  totalsBySrc[e.source] = totalsBySrc[e.source] || { db: 0, wrong: 0, correct: 0 };
  totalsBySrc[e.source].db++;
}
db.close();
for (const it of issues) it.source_url = urlMap.get(it.id) || '';
for (const it of issues) totalsBySrc[it.source].wrong++;
for (const k of Object.keys(totalsBySrc)) totalsBySrc[k].correct = totalsBySrc[k].db - totalsBySrc[k].wrong;

writeFileSync('category-audit-merged.json', JSON.stringify({ total_reviewed, total_correct, total_wrong, totalsBySrc, issues }, null, 2));
console.log('Merged:', { total_reviewed, total_correct, total_wrong, accuracy: ((total_correct/total_reviewed)*100).toFixed(2)+'%' });
"
```

### Step 5: Generate Markdown report

Write a report to `docs/audits/category/YYYY-MM-DD.md` (use today's date).

**Report structure** (reference: `docs/audits/category/2026-04-28.md`):

```markdown
# Event Category Accuracy Report — DD Mon YYYY

**Method:** /sg-today-category-audit skill — exported all N active events to JSON,
partitioned into M batches of ~K events each, and ran M parallel subagents that judged
whether each event's stored `category` array matches its actual content (title +
description + price flags).

**Total DB events:** N active
**Events reviewed:** N — 100% coverage (X correct, Y wrong)
**Overall accuracy:** **Z%** (compared to previous round)

---

## Overall Accuracy

| Source | DB Count | Correct | Wrong | Accuracy |
| ------ | -------- | ------- | ----- | -------- |

(One row per source, sorted by accuracy ascending — worst first.)

---

## Issues by Source

(For each source with errors: heading with source name + error count + error rate.
Group wrong events by common root-cause patterns — heritage tours, comedy shows, conferences, etc.
Each row: Title as a clickable markdown link to source_url, current → suggested category, brief reason.
IMPORTANT: List ALL wrong events individually — never summarise with "N more". Every title MUST be a clickable link.)

---

## Sources with 100% Accuracy

| Source | Reviewed | Notes |
| ------ | -------- | ----- |

---

## Suggested Fixes for `apps/scraper/src/lib/categorize.ts`

(Numbered list of keyword additions / source-default tweaks grouped by category.
Each item names: which category, what keywords to add or remove, how many events the change resolves.)

---

## Summary Statistics

- Total events: N
- Reviewed: N (100%)
- Correct: N (X%)
- Wrong: N
- Missing category (`others` → specific): N
- Wrong specific category: N
- Wrong free flag: N
- Sources with issues: M/total
- Sources at 100%: M/total

### Comparison vs. previous round

| Round | Date | Accuracy | Notes |
| ----- | ---- | -------- | ----- |

### Re-running the scraper

After applying the `categorize.ts` keyword updates, re-run:

\`\`\`bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper start:local
\`\`\`

This recalculates the category for every event on upsert (no DB migration needed).
```

### Step 6: Report to user

Print a short summary to the terminal (full detail lives in the Markdown report):

- Total events reviewed; total correct / wrong; overall accuracy
- Issue-type counts: **Missing category** / **Wrong category** / **Wrong "free"**
- Per-source accuracy table (worst-first)
- Path to the generated report file

### Step 7: Suggest fix

If many events have wrong categories, suggest:

1. Update keywords in `apps/scraper/src/lib/categorize.ts` per the report's "Suggested Fixes" section.
2. Re-run the scraper to recalculate categories:

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper start:local
```
