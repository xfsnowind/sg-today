import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "@/app/api/contact/route";
import { __resetRateLimit } from "@/lib/rate-limit";

const originalFetch = global.fetch;

beforeEach(() => {
  process.env.RESEND_API_KEY = "test-key";
  process.env.ADMIN_EMAIL = "admin@example.com";
  __resetRateLimit(); // per-IP limiter state must not bleed across tests
  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    text: async () => "{}",
  });
});

afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

function makeRequest(body: unknown): Request {
  return new Request("https://sgtoday.sg/api/contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/contact", () => {
  it("returns 503 when RESEND_API_KEY is unset", async () => {
    delete process.env.RESEND_API_KEY;
    const res = await POST(
      makeRequest({ email: "u@example.com", message: "hi", category: "general" }),
    );
    expect(res.status).toBe(503);
  });

  it("returns 400 when email is missing", async () => {
    const res = await POST(makeRequest({ message: "hi", category: "general" }));
    expect(res.status).toBe(400);
  });

  it("returns 400 when message is missing", async () => {
    const res = await POST(makeRequest({ email: "u@example.com", category: "general" }));
    expect(res.status).toBe(400);
  });

  it("returns 400 when category is unknown", async () => {
    const res = await POST(
      makeRequest({ email: "u@example.com", message: "hi", category: "bogus" }),
    );
    expect(res.status).toBe(400);
  });

  it("returns 400 when message exceeds the length cap (M3)", async () => {
    const res = await POST(
      makeRequest({
        email: "u@example.com",
        message: "x".repeat(5001),
        category: "general",
      }),
    );
    expect(res.status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("returns 400 when name exceeds the length cap (M3)", async () => {
    const res = await POST(
      makeRequest({
        email: "u@example.com",
        name: "N".repeat(501),
        message: "hi",
        category: "general",
      }),
    );
    expect(res.status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("calls Resend API with payload including category in subject", async () => {
    const res = await POST(
      makeRequest({
        email: "u@example.com",
        message: "Please take down example.com data",
        category: "data-source",
        name: "Jane",
      }),
    );

    expect(res.status).toBe(200);
    expect(global.fetch).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer test-key",
        }),
      }),
    );

    const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const sent = JSON.parse(init.body);
    expect(sent.to).toBe("admin@example.com");
    expect(sent.reply_to).toBe("u@example.com");
    expect(sent.subject).toMatch(/data-source|takedown|data source/i);
    expect(sent.html).toContain("Please take down");
    expect(sent.html).toContain("Jane");
  });

  it("uses RESEND_FROM as the sender when set (round-5 DOC-1)", async () => {
    process.env.RESEND_FROM = "SG Today <noreply@sgtoday.sg>";
    try {
      await POST(makeRequest({ email: "u@example.com", message: "hi", category: "general" }));
      const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
      expect(JSON.parse(init.body).from).toBe("SG Today <noreply@sgtoday.sg>");
    } finally {
      delete process.env.RESEND_FROM;
    }
  });

  it("falls back to the sandbox sender when RESEND_FROM is unset", async () => {
    delete process.env.RESEND_FROM;
    await POST(makeRequest({ email: "u@example.com", message: "hi", category: "general" }));
    const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(init.body).from).toContain("onboarding@resend.dev");
  });

  it("returns 502 when Resend API call fails", async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      status: 500,
      text: async () => "service down",
    });

    const res = await POST(
      makeRequest({ email: "u@example.com", message: "hi", category: "general" }),
    );
    expect(res.status).toBe(502);
  });

  it("returns 400 when JSON body is invalid", async () => {
    const req = new Request("https://sgtoday.sg/api/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not json",
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("returns 503 when ADMIN_EMAIL is unset (I1: no hardcoded fallback recipient)", async () => {
    delete process.env.ADMIN_EMAIL;
    const res = await POST(
      makeRequest({ email: "u@example.com", message: "hi", category: "general" }),
    );
    expect(res.status).toBe(503);
  });

  it("returns 400 for a malformed email (L1)", async () => {
    const res = await POST(
      makeRequest({ email: "not-an-email", message: "hi", category: "general" }),
    );
    expect(res.status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("rate-limits repeat submissions from the same IP with 429 (H3)", async () => {
    const body = { email: "u@example.com", message: "hi", category: "general" };
    const ip = { "Content-Type": "application/json", "cf-connecting-ip": "1.2.3.4" };
    const send = () =>
      POST(
        new Request("https://sgtoday.sg/api/contact", {
          method: "POST",
          headers: ip,
          body: JSON.stringify(body),
        }),
      );
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429); // 4th within the window
  });
});
