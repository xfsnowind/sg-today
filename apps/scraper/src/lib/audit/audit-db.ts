import Database from "better-sqlite3";

export interface AuditEvent {
  id: string;
  title: string;
  source: string;
  source_id: string;
  source_url: string | null;
  ticket_url: string | null;
  start_time: string;
  end_time: string | null;
  raw_date_text: string | null;
  review_status: string | null;
  category: string[];
  is_free: boolean;
  is_sold_out: boolean;
  price_min: number | null;
  price_max: number | null;
  currency: string | null;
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
  ticket_url TEXT,
  start_time TEXT NOT NULL,
  end_time TEXT,
  raw_date_text TEXT,
  review_status TEXT,
  category TEXT,
  is_free INTEGER,
  is_sold_out INTEGER,
  price_min REAL,
  price_max REAL,
  currency TEXT,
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
      (id, title, source, source_id, source_url, ticket_url, start_time, end_time,
       raw_date_text, review_status, category, is_free, is_sold_out,
       price_min, price_max, currency, image_url, description)
    VALUES
      (@id, @title, @source, @source_id, @source_url, @ticket_url, @start_time, @end_time,
       @raw_date_text, @review_status, @category, @is_free, @is_sold_out,
       @price_min, @price_max, @currency, @image_url, @description)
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
  ticket_url: string | null;
  start_time: string;
  end_time: string | null;
  raw_date_text: string | null;
  review_status: string | null;
  category: string;
  is_free: number;
  is_sold_out: number;
  price_min: number | null;
  price_max: number | null;
  currency: string | null;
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
