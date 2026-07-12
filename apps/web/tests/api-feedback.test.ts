import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "@/app/api/feedback/route";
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

// The route reads request.headers.get(...) and await request.formData().
// We hand it the FormData directly rather than serialising it into a Request
// body: `new Request(url, { body: FormData })` → `request.formData()` round-trips
// through undici's multipart parser, which is flaky under the heavy concurrent
// load of the full `pnpm test` turbo run (jsdom env + undici realm) and yielded
// spurious 400s ("Invalid form data"). Stubbing formData() keeps the test
// focused on the route's own logic (field extraction, escaping, validation,
// rate-limit) and deterministic under any load.
function makeRequest(fields: Record<string, string>, ip = "9.9.9.9"): Request {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return {
    headers: new Headers({ "cf-connecting-ip": ip }),
    formData: async () => fd,
  } as unknown as Request;
}

describe("POST /api/feedback", () => {
  it("escapes HTML in name/email/subject so an injected link cannot render (M1)", async () => {
    const res = await POST(
      makeRequest({
        name: "<b>evil</b>",
        email: "u@example.com",
        subject: '<a href="https://evil">click</a>',
        message: "hello",
      }),
    );
    expect(res.status).toBe(200);
    const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const sent = JSON.parse(init.body);
    expect(sent.html).not.toContain("<b>evil</b>");
    expect(sent.html).not.toContain('<a href="https://evil">');
    expect(sent.html).toContain("&lt;a href=");
  });

  it("returns 503 when ADMIN_EMAIL is unset (I1)", async () => {
    delete process.env.ADMIN_EMAIL;
    const res = await POST(makeRequest({ email: "u@example.com", message: "hi" }));
    expect(res.status).toBe(503);
  });

  it("returns 400 for a malformed email (L1)", async () => {
    const res = await POST(makeRequest({ email: "nope", message: "hi" }));
    expect(res.status).toBe(400);
  });

  it("returns 400 for an over-long message field (STAB-3, parity with contact/report-event)", async () => {
    const res = await POST(makeRequest({ email: "u@example.com", message: "x".repeat(5001) }));
    expect(res.status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("rate-limits the 4th submission from the same IP (H3)", async () => {
    const send = () => POST(makeRequest({ email: "u@example.com", message: "hi" }, "5.5.5.5"));
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);
  });
});
