import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "@/app/api/contact/route";

const originalFetch = global.fetch;

beforeEach(() => {
  process.env.RESEND_API_KEY = "test-key";
  process.env.ADMIN_EMAIL = "admin@example.com";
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
});
