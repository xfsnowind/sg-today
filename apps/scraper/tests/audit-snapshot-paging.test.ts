/**
 * The audit copies the active events into SQLite page by page. Without an order
 * Postgres may put a row on two pages and leave another on none, so the audit
 * checked fewer events than it reported (#444).
 */
import { it, expect, vi } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("./helpers/supabase-fake.js");
  return fakeSupabase({ unstableTies: true });
});
vi.mock("../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../src/lib/audit/audit-db.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/audit/audit-db.js")>();
  return { ...actual, initAuditDb: () => actual.initAuditDb(":memory:") };
});

import { snapshotToSQLite } from "../src/audit.js";

it("exports every active event once, whatever order the pages come in", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  db.rows("events").push(
    ...Array.from({ length: 1500 }, (_, i) => ({
      id: `id-${String(i).padStart(5, "0")}`,
      title: `Event ${i}`,
      source: "onepa",
      source_id: String(i),
      source_url: `https://www.onepa.gov.sg/events/${i}`,
      start_time: "2026-12-19T01:00:00+00:00",
      status: "active",
    })),
  );

  const { sources } = await snapshotToSQLite();

  expect(sources).toEqual([{ source: "onepa", count: 1500 }]);
});
