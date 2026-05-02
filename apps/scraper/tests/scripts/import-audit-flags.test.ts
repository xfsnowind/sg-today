import { describe, it, expect, vi, beforeEach } from "vitest";
import { writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Mock supabase before importing the module under test
const { mockFrom, mockUpdate, mockUpdateChain } = vi.hoisted(() => {
  const updateChain = {
    in: vi.fn().mockResolvedValue({ data: null, error: null, count: 0 }),
  };
  const update = vi.fn().mockReturnValue(updateChain);
  const from = vi.fn().mockReturnValue({ update });
  return { mockFrom: from, mockUpdate: update, mockUpdateChain: updateChain };
});

vi.mock("../../src/lib/supabase.js", () => ({
  supabase: { from: mockFrom },
}));

import { importAuditFlags } from "../../src/scripts/import-audit-flags.js";

const tmpFile = join(tmpdir(), `audit-merged-test-${Date.now()}.json`);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("importAuditFlags", () => {
  it("flags wrong_date / wrong_time events as audit_flagged", async () => {
    const fixture = {
      results: [
        {
          event_id: "evt-1",
          title: "Wrong Date Event",
          source: "sistic",
          datetime_issue: "wrong_date",
          datetime_detail: "stored 2026-05-01 vs actual 2026-04-15",
        },
        {
          event_id: "evt-2",
          title: "Wrong Time Event",
          source: "eventbrite",
          datetime_issue: "wrong_time",
          datetime_detail: "stored 12:00 vs actual 14:00",
        },
        {
          event_id: "evt-3",
          title: "Correct Event",
          source: "nlb",
          datetime_issue: "correct",
          datetime_detail: "Δ0min",
        },
        {
          event_id: "evt-4",
          title: "Unverifiable Event",
          source: "visitsg",
          datetime_issue: "unverifiable",
          datetime_detail: "no JSON-LD",
        },
      ],
    };
    writeFileSync(tmpFile, JSON.stringify(fixture));

    mockUpdateChain.in.mockResolvedValueOnce({ data: null, error: null, count: 2 });

    const result = await importAuditFlags(tmpFile);

    expect(result.flagged).toBe(2);
    expect(result.skipped).toBe(2);
    expect(mockFrom).toHaveBeenCalledWith("events");
    expect(mockUpdate).toHaveBeenCalledWith({ review_status: "audit_flagged" });
    expect(mockUpdateChain.in).toHaveBeenCalledWith("id", ["evt-1", "evt-2"]);

    unlinkSync(tmpFile);
  });

  it("returns flagged=0 when audit-merged.json has no wrong events", async () => {
    const fixture = {
      results: [
        {
          event_id: "evt-1",
          title: "Correct",
          source: "nlb",
          datetime_issue: "correct",
        },
      ],
    };
    writeFileSync(tmpFile, JSON.stringify(fixture));

    const result = await importAuditFlags(tmpFile);

    expect(result.flagged).toBe(0);
    expect(result.skipped).toBe(1);
    expect(mockUpdate).not.toHaveBeenCalled();

    unlinkSync(tmpFile);
  });

  it("throws when input file does not exist", async () => {
    await expect(importAuditFlags("/nonexistent-path.json")).rejects.toThrow(/ENOENT|not found/i);
  });

  it("propagates supabase errors as thrown errors", async () => {
    const fixture = {
      results: [
        {
          event_id: "evt-1",
          title: "Wrong",
          source: "sistic",
          datetime_issue: "wrong_date",
        },
      ],
    };
    writeFileSync(tmpFile, JSON.stringify(fixture));

    mockUpdateChain.in.mockResolvedValueOnce({
      data: null,
      error: { message: "RLS policy denied write" },
      count: null,
    });

    await expect(importAuditFlags(tmpFile)).rejects.toThrow(/RLS policy denied write/);

    unlinkSync(tmpFile);
  });
});
