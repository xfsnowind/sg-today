import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendAdminEmail } from "@/lib/admin-email";

const mailbox = { route: "contact", apiKey: "resend-key-not-real", to: "inbox@example.com" };
const mail = {
  from: "SG Today <onboarding@resend.dev>",
  replyTo: "visitor@example.com",
  subject: "A question from Vera Visitor",
  html: "<p>My private words</p>",
};
const PRIVATE = ["visitor@example.com", "Vera Visitor", "My private words", mailbox.apiKey];

/** A refusal whose text stops half-way, as when the connection drops. */
const cutOff = () =>
  new Response(
    new ReadableStream({
      start(stream) {
        stream.enqueue(new TextEncoder().encode('{"message":'));
        stream.error(new TypeError("terminated"));
      },
    }),
    { status: 422 },
  );

describe("sendAdminEmail when the mail does not go out", () => {
  const log = vi.fn();
  beforeEach(() => {
    log.mockClear();
    vi.spyOn(console, "error").mockImplementation(log);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each<[string, () => Promise<Response>, RegExp]>([
    [
      "Resend cannot be reached",
      () => Promise.reject(new TypeError("fetch failed")),
      /^\[contact\] Resend not reached: TypeError: fetch failed/,
    ],
    [
      "Resend refuses",
      async () => new Response("domain not verified", { status: 403 }),
      /^\[contact\] Resend error 403: domain not verified$/,
    ],
    ["the refusal is cut off", async () => cutOff(), /^\[contact\] Resend error 422: $/],
  ])("%s: 502, and one log line without the visitor's words", async (_, answer, line) => {
    vi.stubGlobal("fetch", vi.fn(answer));
    const res = await sendAdminEmail(mailbox, mail, "Failed to send message");
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "Failed to send message" });
    expect(log).toHaveBeenCalledTimes(1);
    const written = log.mock.calls[0]
      .map((x) => (typeof x === "string" ? x : inspect(x, { depth: null })))
      .join(" ");
    expect(written).toMatch(line);
    for (const text of PRIVATE) expect(written).not.toContain(text);
  });
});
