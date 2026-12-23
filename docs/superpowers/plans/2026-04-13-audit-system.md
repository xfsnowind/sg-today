# Audit System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a reusable `/sg-today-audit` Claude Code skill that scrapes events, snapshots to SQLite, verifies date/time accuracy with 3 parallel subagents, and generates a Markdown report.

**Architecture:** Phase 1 script (`audit.ts`) runs existing scrapers then exports active events from Supabase to a local SQLite file. The Claude Code skill orchestrates Phase 1, spawns 3 verification subagents, merges their JSON results, and writes a final report to `docs/audit/`.

**Tech Stack:** TypeScript (ESM), better-sqlite3, vitest, Claude Code skills

---

## File Structure

| File | Responsibility |
|------|---------------|
| `apps/scraper/src/lib/audit/audit-db.ts` | SQLite CRUD: init, clear, import events, query by source, read/write verification results |
| `apps/scraper/src/audit.ts` | Phase 1 entry: run all scrapers, dedup, validate, export Supabase → SQLite |
| `.agents/skills/sg-today/sg-today-audit/SKILL.md` | Claude Code skill: orchestrate Phase 1 → Phase 2 (3 subagents) → Phase 3 (report) |
| `apps/scraper/tests/lib/audit-db.test.ts` | Unit tests for audit-db.ts |
| `apps/scraper/tests/audit.test.ts` | Unit tests for audit.ts |

---

### Task 1: Install better-sqlite3 dependency

**Files:**
- Modify: `apps/scraper/package.json`

- [ ] **Step 1: Install better-sqlite3**

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper add better-sqlite3 && pnpm --filter @sg-today/scraper add -D @types/better-sqlite3
```

- [ ] **Step 2: Verify installation**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && node -e "require('better-sqlite3')" 2>&1 || echo "ESM check next"; pnpm tsx -e "import Database from 'better-sqlite3'; const db = new Database(':memory:'); console.log('better-sqlite3 OK'); db.close();"
```

Expected: `better-sqlite3 OK`

- [ ] **Step 3: Add audit.db and audit result files to .gitignore**

Add these lines to `/Users/huili/Projects/sg-today/.gitignore`:

```
# Audit
audit.db
audit-result-*.json
```

- [ ] **Step 4: Add audit script to package.json**

In `apps/scraper/package.json`, add to the `"scripts"` object:

```json
"audit": "tsx --env-file=../../.env src/audit.ts"
```

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/package.json pnpm-lock.yaml .gitignore
git commit -m "chore: add better-sqlite3 dependency and audit script"
```

---

### Task 2: Implement audit-db.ts — SQLite operations

**Files:**
- Create: `apps/scraper/src/lib/audit/audit-db.ts`
- Test: `apps/scraper/tests/lib/audit-db.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `apps/scraper/tests/lib/audit-db.test.ts`:

```typescript
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import {
  initAuditDb,
  clearAuditDb,
  importEvents,
  getEventsBySource,
  getAllSources,
  saveVerificationResult,
  getVerificationResults,
  type AuditEvent,
  type VerificationResult,
} from "../../src/lib/audit/audit-db.js";

describe("audit-db", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initAuditDb(":memory:");
  });

  afterEach(() => {
    db.close();
  });

  describe("initAuditDb", () => {
    it("creates events and verification_results tables", () => {
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
        .all() as { name: string }[];
      const names = tables.map((t) => t.name);
      expect(names).toContain("events");
      expect(names).toContain("verification_results");
    });
  });

  describe("clearAuditDb", () => {
    it("removes all rows from both tables", () => {
      importEvents(db, [
        {
          id: "e1",
          title: "Test",
          source: "sistic",
          source_id: "s1",
          source_url: "https://example.com",
          start_time: "2026-04-13T12:00:00.000Z",
          end_time: null,
          raw_date_text: null,
          review_status: null,
          category: ["arts"],
          is_free: false,
          is_sold_out: false,
          image_url: null,
          description: null,
        },
      ]);
      saveVerificationResult(db, {
        event_id: "e1",
        source: "sistic",
        stored_start: "2026-04-13T12:00:00.000Z",
        stored_end: null,
        actual_start: "2026-04-13T12:00:00.000Z",
        actual_end: null,
        is_correct: true,
        issue: null,
        detail: null,
        verified_by: "agent_1",
      });

      clearAuditDb(db);

      expect(getAllSources(db)).toEqual([]);
      expect(getVerificationResults(db)).toEqual([]);
    });
  });

  describe("importEvents", () => {
    it("inserts events and returns count", () => {
      const count = importEvents(db, [
        {
          id: "e1",
          title: "Event A",
          source: "sistic",
          source_id: "s1",
          source_url: "https://example.com/a",
          start_time: "2026-04-13T12:00:00.000Z",
          end_time: "2026-04-13T14:00:00.000Z",
          raw_date_text: "13 Apr 2026",
          review_status: null,
          category: ["arts"],
          is_free: true,
          is_sold_out: false,
          image_url: null,
          description: "Desc A",
        },
        {
          id: "e2",
          title: "Event B",
          source: "meetup",
          source_id: "m1",
          source_url: "https://example.com/b",
          start_time: "2026-04-14T10:00:00.000Z",
          end_time: null,
          raw_date_text: null,
          review_status: "auto_resolved",
          category: ["music", "free"],
          is_free: false,
          is_sold_out: true,
          image_url: "https://img.com/b.jpg",
          description: null,
        },
      ]);

      expect(count).toBe(2);
    });

    it("stores category as JSON string", () => {
      importEvents(db, [
        {
          id: "e1",
          title: "Test",
          source: "sistic",
          source_id: "s1",
          source_url: null,
          start_time: "2026-04-13T12:00:00.000Z",
          end_time: null,
          raw_date_text: null,
          review_status: null,
          category: ["arts", "free"],
          is_free: true,
          is_sold_out: false,
          image_url: null,
          description: null,
        },
      ]);

      const events = getEventsBySource(db, "sistic");
      expect(events[0].category).toEqual(["arts", "free"]);
    });
  });

  describe("getEventsBySource", () => {
    it("returns only events for the given source", () => {
      importEvents(db, [
        {
          id: "e1",
          title: "Sistic Event",
          source: "sistic",
          source_id: "s1",
          source_url: null,
          start_time: "2026-04-13T12:00:00.000Z",
          end_time: null,
          raw_date_text: null,
          review_status: null,
          category: [],
          is_free: false,
          is_sold_out: false,
          image_url: null,
          description: null,
        },
        {
          id: "e2",
          title: "Meetup Event",
          source: "meetup",
          source_id: "m1",
          source_url: null,
          start_time: "2026-04-14T10:00:00.000Z",
          end_time: null,
          raw_date_text: null,
          review_status: null,
          category: [],
          is_free: false,
          is_sold_out: false,
          image_url: null,
          description: null,
        },
      ]);

      const sisticEvents = getEventsBySource(db, "sistic");
      expect(sisticEvents).toHaveLength(1);
      expect(sisticEvents[0].title).toBe("Sistic Event");
    });
  });

  describe("getAllSources", () => {
    it("returns source names with counts sorted by count descending", () => {
      importEvents(db, [
        {
          id: "e1",
          title: "A",
          source: "sistic",
          source_id: "s1",
          source_url: null,
          start_time: "2026-04-13T12:00:00.000Z",
          end_time: null,
          raw_date_text: null,
          review_status: null,
          category: [],
          is_free: false,
          is_sold_out: false,
          image_url: null,
          description: null,
        },
        {
          id: "e2",
          title: "B",
          source: "sistic",
          source_id: "s2",
          source_url: null,
          start_time: "2026-04-14T12:00:00.000Z",
          end_time: null,
          raw_date_text: null,
          review_status: null,
          category: [],
          is_free: false,
          is_sold_out: false,
          image_url: null,
          description: null,
        },
        {
          id: "e3",
          title: "C",
          source: "meetup",
          source_id: "m1",
          source_url: null,
          start_time: "2026-04-15T12:00:00.000Z",
          end_time: null,
          raw_date_text: null,
          review_status: null,
          category: [],
          is_free: false,
          is_sold_out: false,
          image_url: null,
          description: null,
        },
      ]);

      const sources = getAllSources(db);
      expect(sources).toEqual([
        { source: "sistic", count: 2 },
        { source: "meetup", count: 1 },
      ]);
    });
  });

  describe("saveVerificationResult / getVerificationResults", () => {
    it("saves and retrieves verification results", () => {
      const result: VerificationResult = {
        event_id: "e1",
        source: "sistic",
        stored_start: "2026-04-12T14:00:00+08:00",
        stored_end: "2026-04-12T16:00:00+08:00",
        actual_start: "2026-04-26T14:00:00+08:00",
        actual_end: "2026-04-26T16:00:00+08:00",
        is_correct: false,
        issue: "wrong_date",
        detail: "DB stores Apr 12, actual is Apr 26",
        verified_by: "agent_1",
      };

      saveVerificationResult(db, result);
      const results = getVerificationResults(db);

      expect(results).toHaveLength(1);
      expect(results[0]).toEqual(result);
    });

    it("overwrites on duplicate event_id (upsert)", () => {
      saveVerificationResult(db, {
        event_id: "e1",
        source: "sistic",
        stored_start: "2026-04-12T14:00:00+08:00",
        stored_end: null,
        actual_start: null,
        actual_end: null,
        is_correct: false,
        issue: "fetch_failed",
        detail: "HTTP 500",
        verified_by: "agent_1",
      });

      saveVerificationResult(db, {
        event_id: "e1",
        source: "sistic",
        stored_start: "2026-04-12T14:00:00+08:00",
        stored_end: null,
        actual_start: "2026-04-12T14:00:00+08:00",
        actual_end: null,
        is_correct: true,
        issue: null,
        detail: null,
        verified_by: "agent_1",
      });

      const results = getVerificationResults(db);
      expect(results).toHaveLength(1);
      expect(results[0].is_correct).toBe(true);
    });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- tests/lib/audit-db.test.ts
```

Expected: FAIL — module `../../src/lib/audit/audit-db.js` not found.

- [ ] **Step 3: Implement audit-db.ts**

Create `apps/scraper/src/lib/audit/audit-db.ts`:

```typescript
import Database from "better-sqlite3";

export interface AuditEvent {
  id: string;
  title: string;
  source: string;
  source_id: string;
  source_url: string | null;
  start_time: string;
  end_time: string | null;
  raw_date_text: string | null;
  review_status: string | null;
  category: string[];
  is_free: boolean;
  is_sold_out: boolean;
  image_url: string | null;
  description: string | null;
}

export interface VerificationResult {
  event_id: string;
  source: string;
  stored_start: string | null;
  stored_end: string | null;
  actual_start: string | null;
  actual_end: string | null;
  is_correct: boolean;
  issue: string | null;
  detail: string | null;
  verified_by: string;
}

const CREATE_EVENTS_TABLE = `
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_url TEXT,
  start_time TEXT NOT NULL,
  end_time TEXT,
  raw_date_text TEXT,
  review_status TEXT,
  category TEXT,
  is_free INTEGER,
  is_sold_out INTEGER,
  image_url TEXT,
  description TEXT
)`;

const CREATE_RESULTS_TABLE = `
CREATE TABLE IF NOT EXISTS verification_results (
  event_id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  stored_start TEXT,
  stored_end TEXT,
  actual_start TEXT,
  actual_end TEXT,
  is_correct INTEGER NOT NULL,
  issue TEXT,
  detail TEXT,
  verified_by TEXT
)`;

export function initAuditDb(dbPath: string): Database.Database {
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(CREATE_EVENTS_TABLE);
  db.exec(CREATE_RESULTS_TABLE);
  return db;
}

export function clearAuditDb(db: Database.Database): void {
  db.exec("DELETE FROM verification_results");
  db.exec("DELETE FROM events");
}

export function importEvents(db: Database.Database, events: AuditEvent[]): number {
  const insert = db.prepare(`
    INSERT OR REPLACE INTO events
      (id, title, source, source_id, source_url, start_time, end_time,
       raw_date_text, review_status, category, is_free, is_sold_out, image_url, description)
    VALUES
      (@id, @title, @source, @source_id, @source_url, @start_time, @end_time,
       @raw_date_text, @review_status, @category, @is_free, @is_sold_out, @image_url, @description)
  `);

  const insertMany = db.transaction((rows: AuditEvent[]) => {
    for (const row of rows) {
      insert.run({
        ...row,
        category: JSON.stringify(row.category),
        is_free: row.is_free ? 1 : 0,
        is_sold_out: row.is_sold_out ? 1 : 0,
      });
    }
    return rows.length;
  });

  return insertMany(events);
}

interface RawEventRow {
  id: string;
  title: string;
  source: string;
  source_id: string;
  source_url: string | null;
  start_time: string;
  end_time: string | null;
  raw_date_text: string | null;
  review_status: string | null;
  category: string;
  is_free: number;
  is_sold_out: number;
  image_url: string | null;
  description: string | null;
}

function rowToAuditEvent(row: RawEventRow): AuditEvent {
  return {
    ...row,
    category: JSON.parse(row.category) as string[],
    is_free: row.is_free === 1,
    is_sold_out: row.is_sold_out === 1,
  };
}

export function getEventsBySource(db: Database.Database, source: string): AuditEvent[] {
  const rows = db.prepare("SELECT * FROM events WHERE source = ?").all(source) as RawEventRow[];
  return rows.map(rowToAuditEvent);
}

export function getAllSources(db: Database.Database): { source: string; count: number }[] {
  return db
    .prepare("SELECT source, COUNT(*) as count FROM events GROUP BY source ORDER BY count DESC")
    .all() as { source: string; count: number }[];
}

interface RawResultRow {
  event_id: string;
  source: string;
  stored_start: string | null;
  stored_end: string | null;
  actual_start: string | null;
  actual_end: string | null;
  is_correct: number;
  issue: string | null;
  detail: string | null;
  verified_by: string;
}

export function saveVerificationResult(db: Database.Database, result: VerificationResult): void {
  db.prepare(`
    INSERT OR REPLACE INTO verification_results
      (event_id, source, stored_start, stored_end, actual_start, actual_end,
       is_correct, issue, detail, verified_by)
    VALUES
      (@event_id, @source, @stored_start, @stored_end, @actual_start, @actual_end,
       @is_correct, @issue, @detail, @verified_by)
  `).run({
    ...result,
    is_correct: result.is_correct ? 1 : 0,
  });
}

export function getVerificationResults(db: Database.Database): VerificationResult[] {
  const rows = db.prepare("SELECT * FROM verification_results").all() as RawResultRow[];
  return rows.map((row) => ({
    ...row,
    is_correct: row.is_correct === 1,
  }));
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- tests/lib/audit-db.test.ts
```

Expected: All 7 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/audit/audit-db.ts apps/scraper/tests/lib/audit-db.test.ts
git commit -m "feat: add audit-db SQLite operations for audit system"
```

---

### Task 3: Implement audit.ts — Phase 1 entry script

**Files:**
- Create: `apps/scraper/src/audit.ts`
- Test: `apps/scraper/tests/audit.test.ts`

This file reuses the scraper orchestration from `index.ts` but runs once and exports to SQLite.

- [ ] **Step 1: Write the failing test**

Create `apps/scraper/tests/audit.test.ts`:

```typescript
import { describe, it, expect, vi, beforeEach } from "vitest";
import { partitionSources } from "../src/audit.js";

describe("audit", () => {
  describe("partitionSources", () => {
    it("distributes sources into 3 balanced groups by greedy bin-packing", () => {
      const sources = [
        { source: "sistic", count: 313 },
        { source: "nlb", count: 182 },
        { source: "eventbrite", count: 179 },
        { source: "meetup", count: 135 },
        { source: "onepa", count: 58 },
        { source: "nparks", count: 49 },
        { source: "gbtb", count: 24 },
        { source: "visitsg", count: 24 },
        { source: "sportshub", count: 23 },
        { source: "mandai", count: 10 },
        { source: "natgallery", count: 6 },
        { source: "esplanade", count: 5 },
        { source: "sentosa", count: 4 },
        { source: "activesg", count: 3 },
      ];

      const groups = partitionSources(sources, 3);

      expect(groups).toHaveLength(3);

      // Every source appears exactly once
      const allSources = groups.flatMap((g) => g.sources);
      expect(allSources.sort()).toEqual(sources.map((s) => s.source).sort());

      // Groups are roughly balanced (no group > 40% of total)
      const total = sources.reduce((sum, s) => sum + s.count, 0);
      for (const group of groups) {
        expect(group.total).toBeLessThan(total * 0.4);
        expect(group.total).toBeGreaterThan(0);
      }
    });

    it("handles fewer sources than groups", () => {
      const sources = [
        { source: "sistic", count: 100 },
        { source: "nlb", count: 50 },
      ];

      const groups = partitionSources(sources, 3);

      // Should produce 2 non-empty groups (not 3)
      const nonEmpty = groups.filter((g) => g.sources.length > 0);
      expect(nonEmpty.length).toBe(2);
    });

    it("handles single source", () => {
      const sources = [{ source: "sistic", count: 300 }];
      const groups = partitionSources(sources, 3);
      const nonEmpty = groups.filter((g) => g.sources.length > 0);
      expect(nonEmpty).toHaveLength(1);
      expect(nonEmpty[0].sources).toEqual(["sistic"]);
    });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- tests/audit.test.ts
```

Expected: FAIL — module `../src/audit.js` not found.

- [ ] **Step 3: Implement audit.ts**

Create `apps/scraper/src/audit.ts`:

```typescript
import { runScraper } from "./runner.js";
import { scrapeEventbrite } from "./sources/eventbrite.js";
import { scrapeVisitSG } from "./sources/stb.js";
import { scrapeMeetup } from "./sources/meetup.js";
import { scrapeGBTB } from "./sources/gardens-by-the-bay.js";
import { scrapeNatGallery } from "./sources/national-gallery.js";
import { scrapeOnePA } from "./sources/onepa.js";
import { scrapeSentosa } from "./sources/sentosa.js";
import { scrapeNParks } from "./sources/nparks.js";
import { scrapeSportsHub } from "./sources/sports-hub.js";
import { scrapeEsplanade } from "./sources/esplanade.js";
import { scrapeSistic } from "./sources/sistic.js";
import { scrapeNLB } from "./sources/nlb.js";
import { scrapeMandai } from "./sources/mandai.js";
import { scrapeActiveSG } from "./sources/activesg.js";
import { dedup } from "./dedup.js";
import { supabase } from "./lib/store/supabase.js";
import { validateExtraction } from "./lib/audit/validator.js";
import { processAutoFix } from "./lib/autofix/auto-fix.js";
import { clearRuleCache } from "./lib/rules/rule-engine.js";
import { initAuditDb, clearAuditDb, importEvents, getAllSources, type AuditEvent } from "./lib/audit/audit-db.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AUDIT_DB_PATH = path.resolve(__dirname, "..", "audit.db");

// ---------------------------------------------------------------------------
// Scraper groups (mirrored from index.ts)
// ---------------------------------------------------------------------------

async function runSlowScrapers(): Promise<void> {
  console.log("\n[audit] Running slow scrapers...");
  await Promise.allSettled([
    runScraper("visitsg", scrapeVisitSG),
    runScraper("gbtb", scrapeGBTB),
    runScraper("natgallery", scrapeNatGallery),
    runScraper("sentosa", scrapeSentosa),
    runScraper("nparks", scrapeNParks),
    runScraper("sportshub", scrapeSportsHub),
    runScraper("esplanade", scrapeEsplanade),
    runScraper("nlb", scrapeNLB),
    runScraper("mandai", scrapeMandai),
    runScraper("activesg", scrapeActiveSG),
  ]);
  console.log("[audit] Slow scrapers complete.");
}

async function runFastScrapers(): Promise<void> {
  console.log("\n[audit] Running fast scrapers...");
  await Promise.allSettled([
    runScraper("eventbrite", scrapeEventbrite),
    runScraper("meetup", scrapeMeetup),
    runScraper("sistic", scrapeSistic),
    runScraper("onepa", scrapeOnePA),
  ]);
  console.log("[audit] Fast scrapers complete.");
}

async function runValidationAndAutoFix(): Promise<void> {
  console.log("\n[audit] Running validation and auto-fix...");
  clearRuleCache();

  const { data: events } = await supabase
    .from("events")
    .select("id, title, start_time, end_time, source, raw_date_text, review_status")
    .eq("status", "active")
    .is("review_status", null)
    .not("raw_date_text", "is", null);

  if (!events || events.length === 0) {
    console.log("[audit] No events to validate");
    return;
  }

  for (const event of events) {
    const validation = validateExtraction({
      start_time: event.start_time,
      end_time: event.end_time,
      source: event.source,
    });

    if (validation.valid) continue;

    const fix = await processAutoFix(event.source, event.raw_date_text);

    if (fix.resolved && fix.startTime) {
      await supabase
        .from("events")
        .update({
          start_time: fix.startTime,
          end_time: fix.endTime,
          review_status: "auto_resolved",
          deepseek_response: fix.deepseekResponse,
        })
        .eq("id", event.id);
    } else {
      await supabase
        .from("events")
        .update({
          review_status: "needs_review",
          deepseek_response: fix.deepseekResponse,
        })
        .eq("id", event.id);
    }
  }

  console.log("[audit] Validation and auto-fix complete.");
}

// ---------------------------------------------------------------------------
// Snapshot: export Supabase → SQLite
// ---------------------------------------------------------------------------

async function snapshotToSQLite(): Promise<{ total: number; sources: { source: string; count: number }[] }> {
  console.log("\n[audit] Exporting active events to SQLite...");

  const db = initAuditDb(AUDIT_DB_PATH);
  clearAuditDb(db);

  // Fetch all active events from Supabase (paginated — Supabase max 1000 per request)
  const allEvents: AuditEvent[] = [];
  const PAGE_SIZE = 1000;
  let offset = 0;

  while (true) {
    const { data, error } = await supabase
      .from("events")
      .select("id, title, source, source_id, source_url, start_time, end_time, raw_date_text, review_status, category, is_free, is_sold_out, image_url, description")
      .eq("status", "active")
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) {
      console.error(`[audit] Supabase fetch error: ${error.message}`);
      break;
    }

    if (!data || data.length === 0) break;

    allEvents.push(...(data as AuditEvent[]));
    if (data.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  const count = importEvents(db, allEvents);
  const sources = getAllSources(db);

  db.close();

  console.log(`[audit] Exported ${count} events to ${AUDIT_DB_PATH}`);
  for (const s of sources) {
    console.log(`  ${s.source}: ${s.count}`);
  }

  return { total: count, sources };
}

// ---------------------------------------------------------------------------
// Source partitioning (exported for testing)
// ---------------------------------------------------------------------------

export interface SourceGroup {
  sources: string[];
  total: number;
}

export function partitionSources(
  sources: { source: string; count: number }[],
  numGroups: number,
): SourceGroup[] {
  const groups: SourceGroup[] = Array.from({ length: numGroups }, () => ({
    sources: [],
    total: 0,
  }));

  // Greedy bin-packing: sort descending, assign each to smallest group
  const sorted = [...sources].sort((a, b) => b.count - a.count);

  for (const { source, count } of sorted) {
    const smallest = groups.reduce((min, g) => (g.total < min.total ? g : min), groups[0]);
    smallest.sources.push(source);
    smallest.total += count;
  }

  return groups;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  console.log("=== SG Today Audit ===");
  console.log(`Started at ${new Date().toISOString()}\n`);

  // Phase 1a: Run all scrapers
  await runSlowScrapers();
  await runFastScrapers();

  // Phase 1b: Dedup
  console.log("\n[audit] Running deduplication...");
  await dedup();
  console.log("[audit] Deduplication complete.");

  // Phase 1c: Validation + auto-fix
  await runValidationAndAutoFix();

  // Phase 1c2: Category fix (DeepSeek)
  await runCategoryFixStep();

  // Phase 1d: Snapshot to SQLite
  const { total, sources } = await snapshotToSQLite();

  console.log(`\n=== Audit Phase 1 Complete ===`);
  console.log(`Total events exported: ${total}`);
  console.log(`Sources: ${sources.length}`);
  console.log(`SQLite path: ${AUDIT_DB_PATH}`);
  console.log(`\nReady for Phase 2: subagent verification`);
}

// Only run main when executed directly (not imported for testing)
const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url).includes(process.argv[1].replace(/\.ts$/, ""));
if (isDirectRun) {
  main()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("[audit] Fatal error:", err);
      process.exit(1);
    });
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- tests/audit.test.ts
```

Expected: All 3 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/audit.ts apps/scraper/tests/audit.test.ts
git commit -m "feat: add audit.ts Phase 1 script for scrape + SQLite snapshot"
```

---

### Task 4: Add audit.ts to vitest coverage exclusions

**Files:**
- Modify: `apps/scraper/vitest.config.ts`

The `audit.ts` entry point (like `index.ts`) has side effects and should be excluded from coverage.

- [ ] **Step 1: Update vitest.config.ts**

In `apps/scraper/vitest.config.ts`, add `"src/audit.ts"` to the `exclude` array:

```typescript
exclude: ["src/scripts/**", "src/index.ts", "src/lib/store/supabase.ts", "src/audit.ts"],
```

- [ ] **Step 2: Verify all tests still pass**

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test
```

Expected: All tests PASS.

- [ ] **Step 3: Commit**

```bash
git add apps/scraper/vitest.config.ts
git commit -m "chore: exclude audit.ts from vitest coverage"
```

---

### Task 5: Create the Claude Code skill — `/sg-today-audit`

**Files:**
- Create: `.agents/skills/sg-today/sg-today-audit/SKILL.md`

- [ ] **Step 1: Create the skills directory**

```bash
mkdir -p .agents/skills/sg-today
```

- [ ] **Step 2: Create the skill file**

Create `.agents/skills/sg-today/sg-today-audit/SKILL.md`:

````markdown
---
name: sg-today-audit
description: Run a full date/time accuracy audit — scrapes all sources, snapshots to SQLite, verifies events with 3 parallel subagents, and generates a report.
---

# SG Today Date/Time Accuracy Audit

Run a full audit of event date/time accuracy across all sources.

## Phase 1: Scrape + Snapshot

Run the audit script to scrape all sources and export active events to SQLite:

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper tsx --env-file=../../.env src/audit.ts
```

Wait for this to complete. Confirm `apps/scraper/audit.db` exists and has events.

Then read the SQLite stats to plan subagent groups. Run this to get per-source event counts:

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm tsx -e "
import Database from 'better-sqlite3';
const db = new Database('audit.db');
const sources = db.prepare('SELECT source, COUNT(*) as count FROM events GROUP BY source ORDER BY count DESC').all();
console.log(JSON.stringify(sources, null, 2));
const total = db.prepare('SELECT COUNT(*) as total FROM events').get();
console.log('Total:', JSON.stringify(total));
db.close();
"
```

## Phase 2: Partition Sources and Spawn 3 Subagents

Partition the sources into 3 balanced groups using greedy bin-packing: sort by event count descending, assign each source to the group with the smallest total.

Then spawn **exactly 3 Agent subagents in a single message** (all 3 tool calls in one response). Each agent receives its assigned sources and writes results to a separate JSON file.

Use this prompt template for each subagent (fill in `AGENT_ID`, `SOURCES_LIST`, and `SOURCES_JSON_ARRAY`):

```
You are audit verification agent AGENT_ID for the SG Today project.

Your task: verify the date/time accuracy of events from these sources: SOURCES_LIST.

**Setup:**
1. Read the SQLite database at /Users/huili/Projects/sg-today/apps/scraper/audit.db
2. For each source in SOURCES_JSON_ARRAY, query all events from that source

**For each event:**
1. Read the event's source_url from the database
2. If source_url is null, mark as "no_source_url" and skip
3. Use WebFetch to fetch the source_url page content
4. Extract the actual event date/time from the page:
   - For SISTIC events: the detail API at https://cms.sistic.com.sg/sistic/docroot/api/event-detail/{source_id} returns structured JSON with event_date, event_date_notes. Fetch this API instead of the web page.
   - For Eventbrite events: the API at https://www.eventbriteapi.com/v3/events/{source_id}/ returns start.local and end.local fields. This requires the EVENTBRITE_API_KEY env var. If unavailable, fall back to the web page.
   - For Meetup events: fetch the source_url web page and look for datetime elements or JSON-LD structured data.
   - For all other HTML sources: look for date/time in the page text, structured data (JSON-LD), meta tags, or visible date elements.
5. Compare stored start_time and end_time with what you extracted
6. Classify: "correct" if dates match (within 1-day tolerance for recurring/multi-session events), "wrong_date" if date differs, "wrong_time" if date matches but time differs by more than 30 minutes, "unverifiable" if page has no clear date info, "fetch_failed" if HTTP error

**Output:**
Write a JSON file to /Users/huili/Projects/sg-today/apps/scraper/audit-result-AGENT_ID.json with this format:
{
  "agent_id": AGENT_ID,
  "sources": SOURCES_JSON_ARRAY,
  "completed_at": "<ISO timestamp>",
  "total_checked": <number>,
  "total_correct": <number>,
  "total_wrong": <number>,
  "total_unverifiable": <number>,
  "results": [
    {
      "event_id": "<uuid>",
      "title": "<title>",
      "source": "<source>",
      "source_url": "<url>",
      "stored_start": "<ISO>",
      "stored_end": "<ISO or null>",
      "actual_start": "<ISO or null>",
      "actual_end": "<ISO or null>",
      "is_correct": true/false,
      "issue": "correct|wrong_date|wrong_time|unverifiable|no_source_url|fetch_failed",
      "detail": "<explanation of what's wrong, or null if correct>"
    }
  ]
}

To read from SQLite, use this pattern:
```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm tsx -e "
import Database from 'better-sqlite3';
const db = new Database('audit.db');
const events = db.prepare(\"SELECT * FROM events WHERE source IN ('source1','source2')\").all();
console.log(JSON.stringify(events));
db.close();
"
```

Process events in batches. For large sources (100+ events), sample up to 50 representative events rather than checking all. Prefer events with raw_date_text and source_url. Write progress to the JSON file incrementally if possible.
```

## Phase 3: Generate Report

After all 3 subagents complete, read the 3 result JSON files:

```bash
cat /Users/huili/Projects/sg-today/apps/scraper/audit-result-1.json
cat /Users/huili/Projects/sg-today/apps/scraper/audit-result-2.json
cat /Users/huili/Projects/sg-today/apps/scraper/audit-result-3.json
```

Merge the results and generate a Markdown report at `docs/audit/date-accuracy-report-YYYY-MM-DD.md` (use today's date).

### Report Format

```markdown
# Event Date/Time Accuracy Report — DD Mon YYYY

**Method:** /sg-today-audit skill — scrapers ran full pipeline, 3 subagents
verified each event's source URL against DB stored values.
**Total DB events:** N active
**Events verified:** N (N correct, N wrong, N unverifiable)

---

## Overall Accuracy

| Source | DB Count | Verified | Correct | Wrong Date | Wrong Time | Unverifiable | Accuracy |
|--------|----------|----------|---------|------------|------------|--------------|----------|
(one row per source, sorted by accuracy ascending — worst first)

---

## Issues by Source

(For each source with errors, create a section with the source name, error count, and error rate.
Group wrong events by common root cause patterns — e.g., "today fallback", "inverted date range", "missing raw_date_text".
Within each group, show a table with: Title (as link to source_url), DB start_time, Actual start, Error detail.)

---

## Sources with 100% Accuracy

| Source | Verified | Notes |
|--------|----------|-------|
(list sources with 0 errors)

---

## Summary Statistics

- Total events: N
- Verified: N (X%)
- Correct: N (X%)
- Wrong date: N
- Wrong time: N
- Unverifiable: N
- Sources with issues: N/15
```

Use the reference report at `docs/audit/date-accuracy-report-2026-04-12.md` for formatting examples.
````

- [ ] **Step 3: Verify skill is recognized**

Start a new Claude Code session and check that `/sg-today-audit` appears in the skill list. Alternatively, verify the file is valid Markdown with proper YAML frontmatter:

```bash
head -5 /Users/huili/Projects/sg-today/.agents/skills/sg-today/sg-today-audit/SKILL.md
```

Expected output:
```
---
name: sg-today-audit
description: Run a full date/time accuracy audit — scrapes all sources, snapshots to SQLite, verifies events with 3 parallel subagents, and generates a report.
---
```

- [ ] **Step 4: Commit**

```bash
git add .agents/skills/sg-today/sg-today-audit/SKILL.md
git commit -m "feat: add /sg-today-audit Claude Code skill for date accuracy audits"
```

---

### Task 6: End-to-end manual test

This is a validation task — no code changes, just confirm everything works.

- [ ] **Step 1: Verify all unit tests pass**

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test
```

Expected: All tests PASS including the new `audit-db.test.ts` and `audit.test.ts`.

- [ ] **Step 2: Verify audit.ts can be imported without errors**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm tsx --env-file=../../.env -e "import { partitionSources } from './src/audit.js'; console.log(partitionSources([{source:'a',count:10},{source:'b',count:5}], 2));"
```

Expected: Prints 2 groups with the sources distributed.

- [ ] **Step 3: Verify audit-db works with a real file**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm tsx -e "
import { initAuditDb, importEvents, getAllSources } from './src/lib/audit/audit-db.js';
const db = initAuditDb('/tmp/test-audit.db');
const count = importEvents(db, [{id:'t1',title:'Test',source:'test',source_id:'t1',source_url:null,start_time:'2026-01-01T00:00:00Z',end_time:null,raw_date_text:null,review_status:null,category:['arts'],is_free:false,is_sold_out:false,image_url:null,description:null}]);
console.log('imported:', count);
console.log('sources:', getAllSources(db));
db.close();
import fs from 'fs'; fs.unlinkSync('/tmp/test-audit.db');
console.log('OK');
"
```

Expected: `imported: 1`, sources list, `OK`.

- [ ] **Step 4: Confirm .gitignore entries**

```bash
grep -n "audit" /Users/huili/Projects/sg-today/.gitignore
```

Expected: Lines showing `audit.db` and `audit-result-*.json`.

- [ ] **Step 5: Final commit with all files**

If any files were missed in prior commits:

```bash
cd /Users/huili/Projects/sg-today && git status
```

If clean, no action needed. If there are unstaged audit-related files, add and commit them.
