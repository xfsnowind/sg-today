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

function makeEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id: "e1",
    title: "Test Event",
    source: "sistic",
    source_id: "s1",
    source_url: null,
    ticket_url: null,
    start_time: "2026-04-13T12:00:00.000Z",
    end_time: null,
    raw_date_text: null,
    review_status: null,
    category: [],
    is_free: false,
    is_sold_out: false,
    price_min: null,
    price_max: null,
    currency: null,
    image_url: null,
    description: null,
    ...overrides,
  };
}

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
      importEvents(db, [makeEvent()]);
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
        makeEvent({ id: "e1", source: "sistic", source_id: "s1" }),
        makeEvent({ id: "e2", title: "Event B", source: "meetup", source_id: "m1" }),
      ]);
      expect(count).toBe(2);
    });

    it("stores category as JSON string and round-trips correctly", () => {
      importEvents(db, [makeEvent({ category: ["arts", "free"] })]);
      const events = getEventsBySource(db, "sistic");
      expect(events[0].category).toEqual(["arts", "free"]);
    });

    it("stores boolean fields as integers and round-trips correctly", () => {
      importEvents(db, [makeEvent({ is_free: true, is_sold_out: true })]);
      const events = getEventsBySource(db, "sistic");
      expect(events[0].is_free).toBe(true);
      expect(events[0].is_sold_out).toBe(true);
    });

    it("round-trips price fields and ticket_url", () => {
      importEvents(db, [
        makeEvent({
          price_min: 10.5,
          price_max: 25,
          currency: "SGD",
          ticket_url: "https://tickets.example.com/abc",
        }),
      ]);
      const events = getEventsBySource(db, "sistic");
      expect(events[0].price_min).toBe(10.5);
      expect(events[0].price_max).toBe(25);
      expect(events[0].currency).toBe("SGD");
      expect(events[0].ticket_url).toBe("https://tickets.example.com/abc");
    });
  });

  describe("getEventsBySource", () => {
    it("returns only events for the given source", () => {
      importEvents(db, [
        makeEvent({ id: "e1", title: "Sistic Event", source: "sistic", source_id: "s1" }),
        makeEvent({ id: "e2", title: "Meetup Event", source: "meetup", source_id: "m1" }),
      ]);

      const sisticEvents = getEventsBySource(db, "sistic");
      expect(sisticEvents).toHaveLength(1);
      expect(sisticEvents[0].title).toBe("Sistic Event");
    });
  });

  describe("getAllSources", () => {
    it("returns source names with counts sorted by count descending", () => {
      importEvents(db, [
        makeEvent({ id: "e1", source: "sistic", source_id: "s1" }),
        makeEvent({ id: "e2", source: "sistic", source_id: "s2" }),
        makeEvent({ id: "e3", source: "meetup", source_id: "m1" }),
      ]);

      expect(getAllSources(db)).toEqual([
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
