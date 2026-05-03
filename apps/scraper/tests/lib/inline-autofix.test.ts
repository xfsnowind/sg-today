import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

// Hoisted mock for processAutoFix so the inline-autofix wrapper tests don't
// have to mount supabase + DeepSeek + saveRule.
const { processAutoFixMock } = vi.hoisted(() => ({
  processAutoFixMock: vi.fn(),
}));

vi.mock("../../src/lib/auto-fix.js", () => ({
  processAutoFix: processAutoFixMock,
}));

vi.mock("../../src/lib/supabase.js", () => ({
  supabase: {
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnThis(),
      insert: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockResolvedValue({ data: null, error: null }),
    }),
  },
}));

import { applyDateAutoFix } from "../../src/lib/inline-autofix.js";
import { clearScrapeSessionDedup } from "../../src/lib/scrape-session-dedup.js";

function makeEvent(overrides: Partial<ScraperEvent> = {}): ScraperEvent {
  return {
    title: "Test Event",
    start_time: "2026-04-10T00:00:00+08:00",
    end_time: null,
    is_free: false,
    is_sold_out: false,
    category: ["others"],
    source: "nparks",
    source_id: "test-1",
    raw_date_text: "Sun, 5 Apr 2026, 2pm",
    review_status: null,
    ...overrides,
  } as ScraperEvent;
}

describe("applyDateAutoFix", () => {
  beforeEach(() => {
    processAutoFixMock.mockReset();
    clearScrapeSessionDedup();
  });

  afterEach(() => {
    clearScrapeSessionDedup();
  });

  it("is a no-op when raw_date_text is null", async () => {
    const event = makeEvent({ raw_date_text: null });
    const before = { ...event };

    await applyDateAutoFix(event, "nparks");

    expect(processAutoFixMock).not.toHaveBeenCalled();
    expect(event).toEqual(before);
  });

  it("applies start_time + sets review_status='auto_resolved' on confident DeepSeek answer", async () => {
    processAutoFixMock.mockResolvedValue({
      resolved: true,
      ruleSaved: true,
      ruleSavedActive: true,
      ruleSaveError: null,
      startTime: "2026-04-05T14:00:00+08:00",
      endTime: null,
      deepseekResponse: { extracted: {}, is_reusable: true, confidence: 90, rule: null },
    });

    const event = makeEvent();
    await applyDateAutoFix(event, "nparks");

    expect(processAutoFixMock).toHaveBeenCalledWith("nparks", "Sun, 5 Apr 2026, 2pm");
    expect(event.start_time).toBe("2026-04-05T14:00:00+08:00");
    expect(event.review_status).toBe("auto_resolved");
  });

  it("applies end_time when DeepSeek provides one", async () => {
    processAutoFixMock.mockResolvedValue({
      resolved: true,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: "2026-04-05T14:00:00+08:00",
      endTime: "2026-04-05T16:00:00+08:00",
      deepseekResponse: { extracted: {}, is_reusable: false, confidence: 75, rule: null },
    });

    const event = makeEvent();
    await applyDateAutoFix(event, "nparks");

    expect(event.end_time).toBe("2026-04-05T16:00:00+08:00");
  });

  it("sets review_status='needs_review' when DeepSeek answered but resolved=false (low confidence)", async () => {
    processAutoFixMock.mockResolvedValue({
      resolved: false,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: null,
      endTime: null,
      deepseekResponse: { extracted: {}, is_reusable: false, confidence: 40, rule: null },
    });

    const event = makeEvent();
    const originalStart = event.start_time;
    await applyDateAutoFix(event, "nparks");

    expect(event.start_time).toBe(originalStart);
    expect(event.review_status).toBe("needs_review");
  });

  it("is a no-op when DeepSeek is short-circuited (deepseekResponse=null)", async () => {
    processAutoFixMock.mockResolvedValue({
      resolved: false,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: null,
      endTime: null,
      deepseekResponse: null, // SKIP_DEEPSEEK or DEEPSEEK_API_KEY missing
    });

    const event = makeEvent({ review_status: null });
    await applyDateAutoFix(event, "nparks");

    expect(event.review_status).toBeNull();
  });

  it("dedups identical (source, raw_date_text) within one scrape session", async () => {
    processAutoFixMock.mockResolvedValue({
      resolved: true,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: "2026-04-05T14:00:00+08:00",
      endTime: null,
      deepseekResponse: { extracted: {}, is_reusable: false, confidence: 80, rule: null },
    });

    const e1 = makeEvent({ source_id: "a" });
    const e2 = makeEvent({ source_id: "b" });
    const e3 = makeEvent({ source_id: "c" });

    await Promise.all([
      applyDateAutoFix(e1, "nparks"),
      applyDateAutoFix(e2, "nparks"),
      applyDateAutoFix(e3, "nparks"),
    ]);

    expect(processAutoFixMock).toHaveBeenCalledTimes(1);
    expect(e1.start_time).toBe("2026-04-05T14:00:00+08:00");
    expect(e2.start_time).toBe("2026-04-05T14:00:00+08:00");
    expect(e3.start_time).toBe("2026-04-05T14:00:00+08:00");
  });
});
