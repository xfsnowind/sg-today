import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "@/app/api/report-event/route";
import { __resetRateLimit } from "@/lib/rate-limit";

const originalFetch = global.fetch;

beforeEach(() => {
  process.env.RESEND_API_KEY = "test-key";
  process.env.ADMIN_EMAIL = "admin@example.com";
  __resetRateLimit();
  global.fetch = vi.fn().mockResolvedValue({ ok: true, text: async () => "{}" });
});

afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

function makeRequest(body: unknown, ip = "8.8.8.8"): Request {
  return new Request("https://sgtoday.sg/api/report-event", {
    method: "POST",
    headers: { "Content-Type": "application/json", "cf-connecting-ip": ip },
    body: JSON.stringify(body),
  });
}

const valid = {
  event_id: "e1",
  event_title: "Concert",
  event_source: "sistic",
  event_source_url: null,
  event_start_time: "2026-05-01T10:00:00Z",
  event_end_time: null,
  event_venue: null,
  issues: ["wrong_date"],
  details: null,
};

describe("POST /api/report-event", () => {
  it("sends a report to the configured admin email", async () => {
    const res = await POST(makeRequest(valid));
    expect(res.status).toBe(200);
    const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(init.body).to).toBe("admin@example.com");
  });

  it("returns 503 when ADMIN_EMAIL is unset (I1)", async () => {
    delete process.env.ADMIN_EMAIL;
    const res = await POST(makeRequest(valid));
    expect(res.status).toBe(503);
  });

  it("escapes quotes so a scraped source_url cannot break out of the href attribute (M1)", async () => {
    await POST(
      makeRequest({
        ...valid,
        event_source_url: 'https://x.com/e" onmouseover="alert(1)" data-x="',
      }),
    );
    const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const html = JSON.parse(init.body).html as string;
    // The injected event handler must not survive as a live attribute.
    expect(html).not.toContain('" onmouseover="');
    expect(html).toContain("&quot;");
  });

  it("does not render a javascript: source_url as an href (M1 scheme check)", async () => {
    await POST(makeRequest({ ...valid, event_source_url: "javascript:alert(document.cookie)" }));
    const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const html = JSON.parse(init.body).html as string;
    expect(html).not.toContain('href="javascript:');
  });

  it("rejects an over-length details field with 400 (M3)", async () => {
    const res = await POST(makeRequest({ ...valid, details: "x".repeat(5001) }, "1.2.3.4"));
    expect(res.status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("rejects an over-length event_title with 400 (M3)", async () => {
    const res = await POST(makeRequest({ ...valid, event_title: "T".repeat(501) }, "1.2.3.5"));
    expect(res.status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("accepts details at the boundary length (M3)", async () => {
    const res = await POST(makeRequest({ ...valid, details: "x".repeat(5000) }, "1.2.3.6"));
    expect(res.status).toBe(200);
  });

  it("rate-limits the 6th submission from the same IP (H3, limit 5/min)", async () => {
    const send = () => POST(makeRequest(valid, "7.7.7.7"));
    for (let i = 0; i < 5; i++) expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);
  });
});
