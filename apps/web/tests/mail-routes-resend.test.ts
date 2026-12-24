// @vitest-environment node
/**
 * What the three mail routes hand to Resend, what they log when it refuses, and
 * whom they turn away before they read a body. `api-answers.test.ts` holds the
 * answers and the mails. It cannot see the key, the time limit (there is none),
 * the log line, or whose requests count together.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as contact } from "@/app/api/contact/route";
import { POST as feedback } from "@/app/api/feedback/route";
import { POST as reportEvent } from "@/app/api/report-event/route";
import { __resetRateLimit } from "@/lib/rate-limit";

const post = (name: string, body: BodyInit, ip = "203.0.113.1") =>
  new Request(`https://sgtoday.sg/api/${name}`, {
    method: "POST",
    headers: { "cf-connecting-ip": ip },
    body,
  });

function feedbackBody(): FormData {
  const form = new FormData();
  form.append("email", "ann@example.com");
  form.append("message", "Nice site");
  return form;
}

const ROUTES = [
  {
    name: "contact",
    handler: contact,
    limit: 3,
    body: () =>
      JSON.stringify({ email: "ann@example.com", category: "data-source", message: "Hello" }),
    sender: "SG Today Contact <onboarding@resend.dev>",
  },
  {
    name: "feedback",
    handler: feedback,
    limit: 3,
    body: feedbackBody,
    sender: "SG Today Feedback <onboarding@resend.dev>",
  },
  {
    name: "report-event",
    handler: reportEvent,
    limit: 5,
    body: () =>
      JSON.stringify({
        event_id: "ev-1",
        event_title: "Jazz",
        event_source: "sistic",
        event_start_time: "2026-12-26T12:00:00Z",
        issues: ["wrong_date"],
      }),
    sender: "SG Today Reports <onboarding@resend.dev>",
  },
];

let resend: ReturnType<typeof vi.fn<typeof fetch>>;

beforeEach(() => {
  __resetRateLimit();
  resend = vi.fn<typeof fetch>(async () => Response.json({ id: "mail-1" }));
  vi.stubGlobal("fetch", resend);
  vi.stubEnv("RESEND_API_KEY", "resend-key-not-real");
  vi.stubEnv("ADMIN_EMAIL", "inbox@example.com");
  vi.stubEnv("RESEND_FROM", undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(ROUTES)("/api/$name", ({ name, handler, body, sender }) => {
  it("sends one keyed JSON request without a time limit", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");

    expect((await handler(post(name, body()))).status).toBe(200);

    expect(resend).toHaveBeenCalledOnce();
    const [url, init] = resend.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init?.method).toBe("POST");
    expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
      authorization: "Bearer resend-key-not-real",
      "content-type": "application/json",
    });
    expect(init?.signal).toBeUndefined();
    expect(timeout).not.toHaveBeenCalled();
  });

  it("sends from its own sandbox address until RESEND_FROM is set", async () => {
    const from = () => JSON.parse(String(resend.mock.lastCall![1]?.body)).from;
    await handler(post(name, body()));
    expect(from()).toBe(sender);

    vi.stubEnv("RESEND_FROM", "SG Today <mail@example.com>");
    await handler(post(name, body()));
    expect(from()).toBe("SG Today <mail@example.com>");
  });

  it("logs the status and the first 200 characters when Resend refuses", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    resend.mockResolvedValue(new Response("x".repeat(300), { status: 422 }));

    expect((await handler(post(name, body()))).status).toBe(502);

    expect(log.mock.calls).toEqual([[`[${name}] Resend error 422: ${"x".repeat(200)}`]]);
  });
});

/** A body that is no form and no JSON, and whether anything has read from it. */
function watchedRequest(name: string) {
  const seen = { read: false };
  const body = new ReadableStream(
    {
      pull(controller) {
        seen.read = true;
        controller.enqueue(new TextEncoder().encode("{not json"));
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  const init = { method: "POST", headers: { "cf-connecting-ip": "203.0.113.1" }, body };
  const request = new Request(`https://sgtoday.sg/api/${name}`, {
    ...init,
    duplex: "half",
  } as RequestInit);
  return { request, seen };
}

describe.each(ROUTES)("/api/$name turns a caller away", ({ name, handler, limit, body }) => {
  const send = async (ip?: string) => (await handler(post(name, body(), ip))).status;
  const useUp = async () => {
    for (let i = 0; i < limit; i++) expect(await send()).toBe(200);
  };

  it("over the limit, without reading the body", async () => {
    await useUp();

    const { request, seen } = watchedRequest(name);
    expect((await handler(request)).status).toBe(429);
    expect(request.bodyUsed).toBe(false);
    expect(seen.read).toBe(false);
  });

  it("without the mail settings, before the limit and without reading the body", async () => {
    await useUp();
    vi.stubEnv("RESEND_API_KEY", undefined);

    const { request, seen } = watchedRequest(name);
    expect((await handler(request)).status).toBe(503);
    expect(request.bodyUsed).toBe(false);
    expect(seen.read).toBe(false);
  });

  it("for its own requests only: the other two forms still send", async () => {
    await useUp();

    for (const other of ROUTES.filter((route) => route.name !== name)) {
      expect((await other.handler(post(other.name, other.body()))).status).toBe(200);
    }
    expect(await send()).toBe(429);
  });

  it("for that caller only: another address still sends", async () => {
    await useUp();

    expect(await send("203.0.113.2")).toBe(200);
    expect(await send()).toBe(429);
  });

  it("for one minute", async () => {
    const start = Date.parse("2026-12-24T04:00:00Z");
    vi.useFakeTimers({ toFake: ["Date"], now: start });
    await useUp();

    vi.setSystemTime(start + 59_999);
    expect(await send()).toBe(429);
    vi.setSystemTime(start + 60_000);
    expect(await send()).toBe(200);
  });
});
