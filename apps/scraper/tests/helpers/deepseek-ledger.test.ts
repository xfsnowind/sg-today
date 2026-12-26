import { describe, expect, it, vi } from "vitest";
import { deepseekLedger } from "./deepseek-ledger.js";

describe("deepseekLedger", () => {
  // A deepseek-stats imported before the reset would read 0 here.
  it("reads the instance the code records into, after vi.resetModules()", async () => {
    vi.resetModules();
    const ledger = await deepseekLedger();
    const { recordPriceCall } = await import("../../src/lib/deepseek/deepseek-stats.js");
    recordPriceCall("visitsg");

    expect(ledger.stats().price_calls_by_source).toEqual({ visitsg: 1 });
  });

  it("starts empty, and lists the calls of one kind", async () => {
    const { recordCallDetail } = await import("../../src/lib/deepseek/deepseek-stats.js");
    recordCallDetail({ source: "luma", kind: "date", title: "Before", outcome: "resolved" });
    const ledger = await deepseekLedger();
    recordCallDetail({ source: "luma", kind: "date", title: "Gig", outcome: "resolved" });
    recordCallDetail({ source: "visitsg", kind: "price", title: "Fair", outcome: "truncated" });

    expect(ledger.calls().map((c) => c.title)).toEqual(["Gig", "Fair"]);
    expect(ledger.calls("price")).toEqual([
      { source: "visitsg", kind: "price", title: "Fair", outcome: "truncated" },
    ]);
  });
});
