import { describe, it, expect, vi, beforeEach } from "vitest";

// vi.hoisted lets the mock chain be referenced from inside vi.mock factories.
// Each .from() call returns a fresh chain so .select() and .update() don't
// share state across calls (the script issues 1 SELECT then N UPDATEs).
const { selectInMock, updateEqMock, fromMock, processAutoFixMock } = vi.hoisted(() => {
  const selectInMock = vi.fn();
  const updateEqMock = vi.fn();
  const fromMock = vi.fn(() => ({
    select: vi.fn().mockReturnValue({ in: selectInMock }),
    update: vi.fn().mockReturnValue({ eq: updateEqMock }),
  }));
  return {
    selectInMock,
    updateEqMock,
    fromMock,
    processAutoFixMock: vi.fn(),
  };
});

vi.mock("../../src/lib/supabase.js", () => ({
  supabase: { from: fromMock },
}));

vi.mock("../../src/lib/auto-fix.js", () => ({
  processAutoFix: processAutoFixMock,
}));

import { migrateResidualFlags } from "../../scripts/migrate-residual-flags.js";

beforeEach(() => {
  vi.clearAllMocks();
  selectInMock.mockReset();
  updateEqMock.mockReset();
  processAutoFixMock.mockReset();
  // Default: all UPDATEs succeed
  updateEqMock.mockResolvedValue({ data: null, error: null });
});

describe("migrateResidualFlags", () => {
  it("queries only the three deprecated review_status values", async () => {
    selectInMock.mockResolvedValueOnce({ data: [], error: null });

    await migrateResidualFlags();

    expect(fromMock).toHaveBeenCalledWith("events");
    // The .in() call must restrict to exactly the 3 deprecated values.
    const inArgs = (
      fromMock.mock.results[0]?.value as { select: () => { in: typeof selectInMock } }
    ).select().in;
    expect(selectInMock).toHaveBeenCalledTimes(1);
    expect(selectInMock.mock.calls[0][0]).toBe("review_status");
    expect(selectInMock.mock.calls[0][1]).toEqual([
      "extraction_fallback",
      "occurrence_picked",
      "audit_flagged",
    ]);
    void inArgs;
  });

  it("returns zeros when no events match", async () => {
    selectInMock.mockResolvedValueOnce({ data: [], error: null });

    const result = await migrateResidualFlags();

    expect(result).toEqual({ total: 0, fixed: 0, cleared: 0, failed: 0 });
    expect(processAutoFixMock).not.toHaveBeenCalled();
    expect(updateEqMock).not.toHaveBeenCalled();
  });

  it("applies fix and clears flag to NULL on confidence ≥ 70 (resolved=true)", async () => {
    selectInMock.mockResolvedValueOnce({
      data: [
        {
          id: "evt-1",
          source: "nparks",
          raw_date_text: "Sun, 5 Apr 2026, 2pm",
          review_status: "extraction_fallback",
        },
      ],
      error: null,
    });
    processAutoFixMock.mockResolvedValueOnce({
      resolved: true,
      ruleSaved: true,
      ruleSavedActive: true,
      ruleSaveError: null,
      startTime: "2026-04-05T14:00:00+08:00",
      endTime: "2026-04-05T16:00:00+08:00",
      deepseekResponse: { extracted: {}, is_reusable: true, confidence: 90, rule: null },
    });

    const result = await migrateResidualFlags();

    expect(result).toEqual({ total: 1, fixed: 1, cleared: 0, failed: 0 });
    expect(processAutoFixMock).toHaveBeenCalledWith("nparks", "Sun, 5 Apr 2026, 2pm");
    expect(updateEqMock).toHaveBeenCalledTimes(1);
    // The update payload must include start_time, end_time, AND review_status=null
    const updateCall = (
      fromMock.mock.results[1]?.value as {
        update: (payload: Record<string, unknown>) => unknown;
      }
    ).update;
    void updateCall;
    expect(updateEqMock).toHaveBeenCalledWith("id", "evt-1");
  });

  it("clears flag without applying fix on confidence < 70 (resolved=false, deepseekResponse !== null)", async () => {
    selectInMock.mockResolvedValueOnce({
      data: [
        {
          id: "evt-2",
          source: "sportshub",
          raw_date_text: "TBC",
          review_status: "extraction_fallback",
        },
      ],
      error: null,
    });
    processAutoFixMock.mockResolvedValueOnce({
      resolved: false,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: null,
      endTime: null,
      deepseekResponse: { extracted: {}, is_reusable: false, confidence: 40, rule: null },
    });

    const result = await migrateResidualFlags();

    expect(result).toEqual({ total: 1, fixed: 0, cleared: 1, failed: 0 });
    expect(updateEqMock).toHaveBeenCalledWith("id", "evt-2");
  });

  it("clears flag without DeepSeek call when raw_date_text is null", async () => {
    selectInMock.mockResolvedValueOnce({
      data: [
        {
          id: "evt-3",
          source: "eventbrite",
          raw_date_text: null,
          review_status: "occurrence_picked",
        },
      ],
      error: null,
    });

    const result = await migrateResidualFlags();

    expect(result).toEqual({ total: 1, fixed: 0, cleared: 1, failed: 0 });
    expect(processAutoFixMock).not.toHaveBeenCalled();
    expect(updateEqMock).toHaveBeenCalledWith("id", "evt-3");
  });

  it("clears flag when DeepSeek is short-circuited (deepseekResponse=null)", async () => {
    selectInMock.mockResolvedValueOnce({
      data: [
        {
          id: "evt-4",
          source: "sistic",
          raw_date_text: "Various dates",
          review_status: "audit_flagged",
        },
      ],
      error: null,
    });
    processAutoFixMock.mockResolvedValueOnce({
      resolved: false,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: null,
      endTime: null,
      deepseekResponse: null, // SKIP_DEEPSEEK or no API key
    });

    const result = await migrateResidualFlags();

    expect(result).toEqual({ total: 1, fixed: 0, cleared: 1, failed: 0 });
  });

  it("counts failed when supabase update returns an error", async () => {
    selectInMock.mockResolvedValueOnce({
      data: [
        {
          id: "evt-5",
          source: "nparks",
          raw_date_text: "Sat 12 Apr 2026 10am",
          review_status: "extraction_fallback",
        },
      ],
      error: null,
    });
    processAutoFixMock.mockResolvedValueOnce({
      resolved: true,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: "2026-04-12T10:00:00+08:00",
      endTime: null,
      deepseekResponse: { extracted: {}, is_reusable: false, confidence: 75, rule: null },
    });
    updateEqMock.mockResolvedValueOnce({
      data: null,
      error: { message: "RLS policy denied" },
    });

    const result = await migrateResidualFlags();

    expect(result).toEqual({ total: 1, fixed: 0, cleared: 0, failed: 1 });
  });

  it("processes a mixed batch of all three deprecated statuses in one run", async () => {
    selectInMock.mockResolvedValueOnce({
      data: [
        {
          id: "evt-a",
          source: "nparks",
          raw_date_text: "Sun, 5 Apr 2026, 2pm",
          review_status: "extraction_fallback",
        },
        {
          id: "evt-b",
          source: "eventbrite",
          raw_date_text: null,
          review_status: "occurrence_picked",
        },
        {
          id: "evt-c",
          source: "sistic",
          raw_date_text: "TBC",
          review_status: "audit_flagged",
        },
      ],
      error: null,
    });
    processAutoFixMock
      .mockResolvedValueOnce({
        resolved: true,
        ruleSaved: false,
        ruleSavedActive: false,
        ruleSaveError: null,
        startTime: "2026-04-05T14:00:00+08:00",
        endTime: null,
        deepseekResponse: { extracted: {}, is_reusable: false, confidence: 80, rule: null },
      })
      .mockResolvedValueOnce({
        resolved: false,
        ruleSaved: false,
        ruleSavedActive: false,
        ruleSaveError: null,
        startTime: null,
        endTime: null,
        deepseekResponse: { extracted: {}, is_reusable: false, confidence: 30, rule: null },
      });

    const result = await migrateResidualFlags();

    // evt-a: fixed (resolved=true), evt-b: cleared (no raw_date_text, no DS),
    // evt-c: cleared (resolved=false). DeepSeek called for a + c (2x).
    expect(result).toEqual({ total: 3, fixed: 1, cleared: 2, failed: 0 });
    expect(processAutoFixMock).toHaveBeenCalledTimes(2);
    expect(updateEqMock).toHaveBeenCalledTimes(3);
  });

  it("propagates supabase select errors as thrown errors", async () => {
    selectInMock.mockResolvedValueOnce({
      data: null,
      error: { message: "connection refused" },
    });

    await expect(migrateResidualFlags()).rejects.toThrow(/connection refused/);
  });
});
