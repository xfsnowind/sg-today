import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// Mock the shared upsert + supabase singletons the helper depends on.
const upsertOccurrencesMock = vi.fn();
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertOccurrences: (...args: unknown[]) => upsertOccurrencesMock(...args),
}));

const eqMock = vi.fn();
const maybeSingleMock = vi.fn();
const chain: Record<string, unknown> = {
  select: vi.fn(() => chain),
  eq: (...a: unknown[]) => {
    eqMock(...a);
    return chain;
  },
  maybeSingle: () => maybeSingleMock(),
};
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: { from: vi.fn(() => chain) },
}));

import { persistPendingOccurrences } from "../../src/lib/occurrences/persist-occurrences.js";

type TestEvent = { source_id?: string; _pendingOccurrences?: unknown[] };

beforeEach(() => {
  vi.clearAllMocks();
  maybeSingleMock.mockResolvedValue({ data: { id: "row-1" } });
});

describe("persistPendingOccurrences (round-3 H5)", () => {
  it("continues to later events after one upsertOccurrences throws", async () => {
    // A failing upsert (RPC + fallback both fail) must NOT abort the batch's
    // remaining events — the bug the round-1 fix only closed for sistic/gbtb.
    upsertOccurrencesMock
      .mockRejectedValueOnce(new Error("RPC + fallback both failed"))
      .mockResolvedValueOnce(undefined);

    const events: TestEvent[] = [
      { source_id: "a", _pendingOccurrences: [{ date: "2026-01-01" }] },
      { source_id: "b", _pendingOccurrences: [{ date: "2026-01-02" }] },
    ];

    await expect(persistPendingOccurrences("meetup", events as never)).resolves.toBeUndefined();
    expect(upsertOccurrencesMock).toHaveBeenCalledTimes(2);
  });

  it("skips events with no pending occurrences or no source_id", async () => {
    const events: TestEvent[] = [
      { source_id: "a", _pendingOccurrences: [] },
      { source_id: undefined, _pendingOccurrences: [{ date: "x" }] },
      { source_id: "c", _pendingOccurrences: [{ date: "y" }] },
    ];

    await persistPendingOccurrences("luma", events as never);

    expect(upsertOccurrencesMock).toHaveBeenCalledTimes(1);
    expect(upsertOccurrencesMock).toHaveBeenCalledWith("row-1", [{ date: "y" }]);
  });

  it("looks the event up by the given source string", async () => {
    await persistPendingOccurrences("natgallery", [
      { source_id: "z", _pendingOccurrences: [{ date: "d" }] },
    ] as never);

    expect(eqMock).toHaveBeenCalledWith("source", "natgallery");
    expect(eqMock).toHaveBeenCalledWith("source_id", "z");
  });

  it("does not call upsertOccurrences when the event row is not found", async () => {
    maybeSingleMock.mockResolvedValue({ data: null });

    await persistPendingOccurrences("esplanade", [
      { source_id: "missing", _pendingOccurrences: [{ date: "d" }] },
    ] as never);

    expect(upsertOccurrencesMock).not.toHaveBeenCalled();
  });
});

// MAINT-1 (round-5): the helper's doc claims occurrence persistence "can't be
// forgotten again", but it WAS forgotten twice (gbtb/sistic kept hand-rolled
// copies through round-3, mandai had an un-isolated loop through round-4). Make
// that invariant enforceable instead of aspirational: no source file may call
// upsertOccurrences directly — every source must route through the fault-tolerant
// persistPendingOccurrences helper (which is the only sanctioned caller).
describe("occurrence persistence is centralized (MAINT-1 guard)", () => {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const sourcesDir = resolve(__dirname, "../../src/sources");

  it("no source file calls upsertOccurrences directly (must use persistPendingOccurrences)", () => {
    const offenders: string[] = [];
    for (const file of readdirSync(sourcesDir)) {
      if (!file.endsWith(".ts")) continue;
      const src = readFileSync(resolve(sourcesDir, file), "utf-8");
      if (/\bupsertOccurrences\s*\(/.test(src)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});
