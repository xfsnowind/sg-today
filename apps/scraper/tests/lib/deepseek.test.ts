import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({
  supabase: {
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnThis(),
      insert: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      upsert: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id: "1" }, error: null }),
    }),
  },
}));

import { callDeepSeek } from "../../src/lib/deepseek.js";

describe("callDeepSeek", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    // Clear DEEPSEEK_API_KEY by default
    delete process.env.DEEPSEEK_API_KEY;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.DEEPSEEK_API_KEY;
  });

  it("returns null when DEEPSEEK_API_KEY is not set", async () => {
    const result = await callDeepSeek("sistic", "10 Apr 2026, 8pm");

    expect(result).toBeNull();
  });

  it("returns parsed DeepSeek response on success", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";

    const mockResponse = {
      extracted: {
        start_date: "2026-04-10",
        start_time: "20:00",
        end_date: null,
        end_time: null,
      },
      is_reusable: true,
      confidence: 95,
      rule: {
        pattern_name: "dd_mmm_yyyy_hhmm",
        regex_pattern: "\\d{1,2}\\s+\\w+\\s+\\d{4},\\s*\\d{1,2}(?:am|pm)",
        extract_function: "function(text) { return {}; }",
        examples: ["10 Apr 2026, 8pm"],
      },
    };

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({
          choices: [{ message: { content: JSON.stringify(mockResponse) } }],
        }),
      }),
    );

    const result = await callDeepSeek("sistic", "10 Apr 2026, 8pm");

    expect(result).toEqual(mockResponse);
    expect(fetch).toHaveBeenCalledWith(
      "https://api.deepseek.com/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer test-key",
          "Content-Type": "application/json",
        }),
      }),
    );
  });

  it("returns null on HTTP error", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
      }),
    );

    const result = await callDeepSeek("sistic", "some text");

    expect(result).toBeNull();
  });

  it("returns null when response has no content", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({
          choices: [{ message: { content: null } }],
        }),
      }),
    );

    const result = await callDeepSeek("sistic", "some text");

    expect(result).toBeNull();
  });

  it("returns null when choices array is empty", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({ choices: [] }),
      }),
    );

    const result = await callDeepSeek("sistic", "some text");

    expect(result).toBeNull();
  });

  it("returns null on JSON parse error in content", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({
          choices: [{ message: { content: "not valid json {{{" } }],
        }),
      }),
    );

    const result = await callDeepSeek("sistic", "some text");

    expect(result).toBeNull();
  });

  it("returns null on network error", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));

    const result = await callDeepSeek("sistic", "some text");

    expect(result).toBeNull();
  });

  it("sends correct model and temperature in request body", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({
        choices: [
          {
            message: {
              content: JSON.stringify({
                extracted: { start_date: null, start_time: null, end_date: null, end_time: null },
                is_reusable: false,
                confidence: 10,
                rule: null,
              }),
            },
          },
        ],
      }),
    });
    vi.stubGlobal("fetch", mockFetch);

    await callDeepSeek("esplanade", "random date text");

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.model).toBe("deepseek-v4-flash");
    expect(body.temperature).toBe(0.1);
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.messages).toHaveLength(2);
    expect(body.messages[0].role).toBe("system");
    expect(body.messages[1].role).toBe("user");
    expect(body.messages[1].content).toContain("esplanade");
    expect(body.messages[1].content).toContain("random date text");
  });
});
