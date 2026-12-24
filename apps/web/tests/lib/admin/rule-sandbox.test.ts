/**
 * `runRuleInSandbox` runs DeepSeek-written rule bodies for the admin pages in a
 * Worker, away from the admin session. jsdom has no Worker, so tests/setup.ts
 * supplies an in-process stand-in. These tests cover the contract: the gate,
 * results, errors, the timeout, and failing closed. Isolation needs a real
 * browser and is covered by e2e/test15-admin-rule-sandbox.spec.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { runRuleInSandbox } from "@/lib/admin/rule-sandbox";

const flags = globalThis as Record<string, unknown>;

/** A Worker that accepts the job and then answers with `answer`, or never. */
function stubWorker(answer?: (w: { onmessage: unknown; onerror: unknown }) => void) {
  const terminate = vi.fn();
  vi.stubGlobal(
    "Worker",
    class {
      onmessage: unknown = null;
      onerror: unknown = null;
      terminate = terminate;
      postMessage() {
        if (answer) setTimeout(() => answer(this));
      }
    },
  );
  return terminate;
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete flags.__sandbox_ran;
});

describe("runRuleInSandbox", () => {
  it("returns what the body returns for the given text", async () => {
    const body = "var m = text.match(/\\d{4}/); return { year: m[0] };";
    await expect(runRuleInSandbox(body, "Sat 3 Jan 2026")).resolves.toEqual({
      ok: true,
      value: { year: "2026" },
    });
  });

  it("reports the error a body throws", async () => {
    await expect(runRuleInSandbox("throw new Error('boom');", "x")).resolves.toEqual({
      ok: false,
      error: "boom",
    });
  });

  it("refuses a body that isRuleBodySafe rejects, and does not run it", async () => {
    const result = await runRuleInSandbox("globalThis.__sandbox_ran = true; return 1;", "x");
    expect(result).toEqual({ ok: false, error: "unsafe rule body — not executed" });
    expect(flags.__sandbox_ran).toBeUndefined();
  });

  it("fails closed when no Worker can be started, instead of running in the page", async () => {
    vi.stubGlobal("Worker", undefined);
    const result = await runRuleInSandbox("return 1;", "x");
    expect(result.ok).toBe(false);
  });

  it("gives up on a worker that never answers, and stops it", async () => {
    const terminate = stubWorker();
    const result = await runRuleInSandbox("return 1;", "x", 20);
    expect(result).toEqual({ ok: false, error: "timed out after 20 ms" });
    expect(terminate).toHaveBeenCalled();
  });

  it("reports a worker that errors before answering", async () => {
    const terminate = stubWorker((w) =>
      (w.onerror as (e: unknown) => void)({ message: "script failed", preventDefault() {} }),
    );
    await expect(runRuleInSandbox("return 1;", "x")).resolves.toEqual({
      ok: false,
      error: "script failed",
    });
    expect(terminate).toHaveBeenCalled();
  });

  it("does not trust a reply in a shape the runner never sends", async () => {
    stubWorker((w) => (w.onmessage as (e: unknown) => void)({ data: null }));
    const result = await runRuleInSandbox("return 1;", "x");
    expect(result.ok).toBe(false);
  });
});
