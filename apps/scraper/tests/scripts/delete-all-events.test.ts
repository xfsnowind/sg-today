/**
 * `delete-all-events.ts`, the wipe behind `/sg-today-reset-db`: whether its exit
 * code says that the tables are empty. The database is a fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("@supabase/supabase-js", () => ({ createClient: () => db.client }));

const printed: string[] = [];

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("SUPABASE_URL", "http://db.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-key");
  printed.length = 0;
  for (const stream of ["log", "error"] as const)
    vi.spyOn(console, stream).mockImplementation((...parts) => void printed.push(parts.join(" ")));
  db.reset({
    events: [{ id: "e1" }, { id: "e2" }],
    event_occurrences: [{ id: "o1", event_id: "e1" }],
  });
});

afterEach(() => {
  process.exitCode = undefined;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Runs the script once and gives its exit code. */
async function run(): Promise<number> {
  await import("../../src/scripts/delete-all-events.js");
  await vi.waitFor(() => expect(printed.at(-1)).toMatch(/^(After|Failed|Database is already)/));
  // The exit code is set in the turn after the last line.
  await new Promise(setImmediate);
  return Number(process.exitCode ?? 0);
}

type Request = Parameters<NonNullable<typeof db.fault>>[0];
const down = { error: { message: "canceling statement due to statement timeout" } };

describe("delete-all-events", () => {
  it("empties both tables and exits 0", async () => {
    expect(await run()).toBe(0);
    expect([db.rows("events"), db.rows("event_occurrences")]).toEqual([[], []]);
    expect(printed.at(-1)).toBe("After: 0 events, 0 occurrences");
  });

  it("exits 0 when there is nothing to delete", async () => {
    db.reset();
    expect(await run()).toBe(0);
    expect(printed.at(-1)).toBe("Database is already empty. Nothing to delete.");
  });

  it.each<[string, (r: Request) => boolean, RegExp, number]>([
    ["the first count", (r) => r.n === 1, /^Failed to count occurrences: canceling/, 2],
    [
      "the delete of the occurrences",
      (r) => r.op === "delete" && r.table === "event_occurrences",
      /^Failed to delete occurrences: canceling/,
      2,
    ],
    [
      "the delete of the events",
      (r) => r.op === "delete" && r.table === "events",
      /^Failed to delete events: canceling/,
      2,
    ],
    ["the last count", (r) => r.n === 5, /^Failed to count events: canceling/, 0],
  ])("exits 1 when the database refuses %s", async (_, refused, message, left) => {
    db.fault = (r) => (refused(r) ? down : undefined);
    expect(await run()).toBe(1);
    expect(printed.at(-1)).toMatch(message);
    expect(db.rows("events")).toHaveLength(left);
  });

  it("exits 1 when a row is left", async () => {
    // A scrape writes while the wipe runs.
    db.fault = (r) => {
      if (r.n === 5) db.rows("events").push({ id: "e3" });
      return undefined;
    };
    expect(await run()).toBe(1);
    expect(printed.at(-1)).toBe("Failed to empty the tables, left: 1 events, 0 occurrences");
  });
});
