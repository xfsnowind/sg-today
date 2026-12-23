import { describe, it, expect, vi, beforeEach } from "vitest";

import {
  dedupedDeepSeekCall,
  clearScrapeSessionDedup,
} from "../../src/lib/run/scrape-session-dedup.js";

// Sistic's enrichWithDetailTimes runs Promise.all over batches of 5; if all
// 5 events have identical raw_date_text (e.g. "Sun, 5 Apr 2026, 2pm" repeated
// across a recurring event series), 5 simultaneous DeepSeek calls fire for
// the same input. The dedup map shares a single in-flight promise per
// `(source, rawText)` pair within one scrape session — saving N-1 redundant
// API calls.

describe("dedupedDeepSeekCall", () => {
  beforeEach(() => {
    clearScrapeSessionDedup();
  });

  it("calls factory exactly once for identical (source, rawText) firing in parallel", async () => {
    const factory = vi.fn().mockResolvedValue({ start: "20:00", date: "2026-04-10" });

    const [r1, r2, r3] = await Promise.all([
      dedupedDeepSeekCall("sistic", "Sun, 5 Apr 2026, 2pm", factory),
      dedupedDeepSeekCall("sistic", "Sun, 5 Apr 2026, 2pm", factory),
      dedupedDeepSeekCall("sistic", "Sun, 5 Apr 2026, 2pm", factory),
    ]);

    expect(factory).toHaveBeenCalledTimes(1);
    expect(r1).toEqual({ start: "20:00", date: "2026-04-10" });
    expect(r2).toBe(r1); // identical reference — same promise resolved
    expect(r3).toBe(r1);
  });

  it("calls factory twice when the source differs but rawText is identical", async () => {
    const factory = vi.fn().mockResolvedValue({ ok: true });

    await Promise.all([
      dedupedDeepSeekCall("sistic", "Sun, 5 Apr 2026, 2pm", factory),
      dedupedDeepSeekCall("onepa", "Sun, 5 Apr 2026, 2pm", factory),
    ]);

    expect(factory).toHaveBeenCalledTimes(2);
  });

  it("calls factory twice when source matches but rawText differs", async () => {
    const factory = vi.fn().mockResolvedValue({ ok: true });

    await Promise.all([
      dedupedDeepSeekCall("sistic", "Sun, 5 Apr 2026, 2pm", factory),
      dedupedDeepSeekCall("sistic", "Mon, 6 Apr 2026, 8pm", factory),
    ]);

    expect(factory).toHaveBeenCalledTimes(2);
  });

  it("clearScrapeSessionDedup() lets a subsequent identical call retrigger factory", async () => {
    const factory = vi.fn().mockResolvedValue({ ok: true });

    await dedupedDeepSeekCall("sistic", "same text", factory);
    expect(factory).toHaveBeenCalledTimes(1);

    clearScrapeSessionDedup();

    await dedupedDeepSeekCall("sistic", "same text", factory);
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it("shares rejection across awaiters within the same session (no per-awaiter retry)", async () => {
    const factory = vi.fn().mockRejectedValue(new Error("DeepSeek down"));

    const results = await Promise.allSettled([
      dedupedDeepSeekCall("sistic", "stuck", factory),
      dedupedDeepSeekCall("sistic", "stuck", factory),
      dedupedDeepSeekCall("sistic", "stuck", factory),
    ]);

    expect(factory).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r.status === "rejected")).toBe(true);
  });

  it("returns null when factory resolves null (DeepSeek skipped or low confidence)", async () => {
    const factory = vi.fn().mockResolvedValue(null);

    const r = await dedupedDeepSeekCall("sistic", "skipped", factory);

    expect(r).toBeNull();
    expect(factory).toHaveBeenCalledTimes(1);
  });
});
