import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { politeFetch, SGTODAY_UA } from "../../src/lib/fetch/fetch.js";

const originalFetch = global.fetch;
let lastInit: RequestInit | undefined;

beforeEach(() => {
  lastInit = undefined;
  delete process.env.SCRAPER_FETCH_TIMEOUT_MS;
  global.fetch = vi.fn((_url: unknown, init?: RequestInit) => {
    lastInit = init;
    return Promise.resolve(new Response("ok"));
  }) as unknown as typeof fetch;
});

afterEach(() => {
  global.fetch = originalFetch;
});

describe("politeFetch", () => {
  it("attaches an abort signal by default", async () => {
    await politeFetch("https://example.com");
    expect(lastInit?.signal).toBeInstanceOf(AbortSignal);
  });

  it("still sends the identifying User-Agent and lets caller headers win", async () => {
    await politeFetch("https://example.com", { headers: { "User-Agent": "Custom/9" } });
    const headers = lastInit?.headers as Record<string, string>;
    expect(SGTODAY_UA).toContain("SGToday");
    expect(headers["User-Agent"]).toBe("Custom/9"); // caller override preserved
    expect(headers["Accept-Language"]).toBe("en-US,en;q=0.9");
  });

  it("preserves method and body (POST calls unchanged)", async () => {
    await politeFetch("https://example.com", { method: "POST", body: "{}" });
    expect(lastInit?.method).toBe("POST");
    expect(lastInit?.body).toBe("{}");
  });

  it("omits the signal when timeoutMs is 0 and no caller signal", async () => {
    await politeFetch("https://example.com", { timeoutMs: 0 });
    expect(lastInit?.signal).toBeUndefined();
  });

  it("merges a caller signal with the timeout — aborting the caller aborts the request", async () => {
    const controller = new AbortController();
    await politeFetch("https://example.com", { signal: controller.signal });
    const passed = lastInit?.signal as AbortSignal;
    expect(passed).toBeInstanceOf(AbortSignal);
    expect(passed.aborted).toBe(false);
    controller.abort();
    expect(passed.aborted).toBe(true);
  });

  it("rejects when the timeout fires before the response (hung endpoint)", async () => {
    // Simulate a server that accepts the connection but never responds:
    // the fetch mock only settles when its abort signal fires.
    global.fetch = vi.fn((_url: unknown, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      });
    }) as unknown as typeof fetch;

    await expect(politeFetch("https://example.com", { timeoutMs: 20 })).rejects.toThrow();
  });
});
