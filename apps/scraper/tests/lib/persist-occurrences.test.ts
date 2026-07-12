import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the shared upsert + supabase singletons the helper depends on.
const upsertOccurrencesMock = vi.fn();
vi.mock("../../src/lib/upsert.js", () => ({
  upsertOccurrences: (...args: unknown[]) => upsertOccurrencesMock(...args),
}));

const eqMock = vi.fn();
const singleMock = vi.fn();
const chain: Record<string, unknown> = {
  select: vi.fn(() => chain),
  eq: (...a: unknown[]) => {
    eqMock(...a);
    return chain;
  },
  single: () => singleMock(),
};
vi.mock("../../src/lib/supabase.js", () => ({
  supabase: { from: vi.fn(() => chain) },
}));

import { persistPendingOccurrences } from "../../src/lib/persist-occurrences.js";

type TestEvent = { source_id?: string; _pendingOccurrences?: unknown[] };

beforeEach(() => {
  vi.clearAllMocks();
  singleMock.mockResolvedValue({ data: { id: "row-1" } });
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

    await expect(
      persistPendingOccurrences("meetup", events as never),
    ).resolves.toBeUndefined();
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
    singleMock.mockResolvedValue({ data: null });

    await persistPendingOccurrences("esplanade", [
      { source_id: "missing", _pendingOccurrences: [{ date: "d" }] },
    ] as never);

    expect(upsertOccurrencesMock).not.toHaveBeenCalled();
  });
});
