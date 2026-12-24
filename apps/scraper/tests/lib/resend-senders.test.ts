/**
 * What the digest and the two workers hand to Resend, and what they log.
 *
 * All three run unattended, so each gives up on a hung connection after 10 s,
 * and the log line is the only trace of a mail that did not go out.
 */
import { sendResendEmail } from "@sg-today/integrations";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendAlert as sendIgAlert } from "../../../../workers/ig-publisher/src/alert.js";
import { sendAlert as sendTriggerAlert } from "../../../../workers/scraper-trigger/src/alert.js";
import type { ScrapeDigest } from "../../src/lib/digest/report.js";
import { sendScrapeDigest } from "../../src/lib/digest/send.js";

const DIGEST: ScrapeDigest = {
  totalProcessed: 50,
  date: {
    autoResolved: [],
    needsReview: [{ title: "Mystery Event", source: "onepa", rawText: "TBD", confidence: 30 }],
    rulesSaved: 0,
  },
  category: { fixed: [], rulesSaved: 0 },
  price: { fixed: [], rulesSaved: 0 },
  ruleSaveFailures: [],
};
const ALERT = { subject: "s", body: "b" };
const ENV = { RESEND_API_KEY: "resend-key-not-real", ADMIN_EMAIL: "inbox@example.com" };

const SENDERS = [
  {
    name: "the digest",
    send: () => sendScrapeDigest(DIGEST),
    mail: {
      from: "SG Today <onboarding@resend.dev>",
      to: "inbox@example.com",
      subject: expect.any(String),
      text: expect.any(String),
      html: expect.any(String),
    },
    sent: ["[email] Digest sent to inbox@example.com"],
    refused: ["[email] Send failed: HTTP 422"],
    down: ["[email] Error: Error: network down"],
  },
  {
    name: "ig-publisher",
    send: () => sendIgAlert(ALERT, process.env),
    mail: {
      from: "SG Today <onboarding@resend.dev>",
      to: "inbox@example.com",
      subject: "s",
      text: "b",
    },
    sent: ["[ig-publisher] alert sent: s"],
    refused: ["[ig-publisher] alert send failed: HTTP 422"],
    down: ["[ig-publisher] alert send threw: network down"],
  },
  {
    name: "scraper-trigger",
    send: () => sendTriggerAlert(ALERT, process.env),
    mail: {
      from: "SG Today <onboarding@resend.dev>",
      to: "inbox@example.com",
      subject: "s",
      text: "b",
    },
    sent: ["[scraper-trigger] alert sent: s"],
    refused: ["[scraper-trigger] alert send failed: HTTP 422", "s"],
    down: ["[scraper-trigger] alert send threw: network down", "s"],
  },
];

let resend: ReturnType<typeof vi.fn<typeof fetch>>;
let out: ReturnType<typeof vi.spyOn>;
let err: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resend = vi.fn<typeof fetch>(async () => Response.json({ id: "mail-1" }));
  vi.stubGlobal("fetch", resend);
  vi.stubEnv("RESEND_API_KEY", ENV.RESEND_API_KEY);
  vi.stubEnv("ADMIN_EMAIL", ENV.ADMIN_EMAIL);
  vi.stubEnv("RESEND_FROM", undefined);
  out = vi.spyOn(console, "log").mockImplementation(() => {});
  err = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(SENDERS)("$name", ({ send, mail, sent, refused, down }) => {
  it("sends one keyed JSON request that gives up after 10 seconds", async () => {
    const limit = new AbortController().signal;
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit);

    await send();

    expect(resend).toHaveBeenCalledOnce();
    const [url, init] = resend.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init?.method).toBe("POST");
    expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
      authorization: "Bearer resend-key-not-real",
      "content-type": "application/json",
    });
    expect(JSON.parse(String(init?.body))).toEqual(mail);
    expect(timeout.mock.calls).toEqual([[10_000]]);
    expect(init?.signal).toBe(limit);
    expect(out.mock.calls).toEqual([sent]);
    expect(err).not.toHaveBeenCalled();
  });

  it("sends from RESEND_FROM once it is set", async () => {
    vi.stubEnv("RESEND_FROM", "SG Today <mail@example.com>");

    await send();

    expect(JSON.parse(String(resend.mock.calls[0]![1]?.body))).toEqual({
      ...mail,
      from: "SG Today <mail@example.com>",
    });
  });

  it("logs the status when Resend refuses, and never waits for the answer's text", async () => {
    // A body that never ends: a sender that reads it would hang here.
    resend.mockResolvedValue(new Response(new ReadableStream(), { status: 422 }));

    await send();

    expect(err.mock.calls).toEqual([refused]);
    expect(out).not.toHaveBeenCalled();
  });

  it("logs the error when Resend is unreachable", async () => {
    resend.mockRejectedValue(new Error("network down"));

    await send();

    expect(err.mock.calls).toEqual([down]);
    expect(out).not.toHaveBeenCalled();
  });
});

// Workers' global fetch throws "Illegal invocation" when called with a `this`,
// and `sendAlert` would only log it: the watchdog's mail would never go out.
it("sendResendEmail calls the injected fetch without a receiver", async () => {
  const calledBare: boolean[] = [];
  const bareOnly = function (this: unknown) {
    calledBare.push(this === undefined);
    return Promise.resolve(Response.json({ id: "mail-1" }));
  };

  await sendResendEmail(
    { apiKey: "resend-key-not-real", from: "a@example.com", to: "b@example.com", subject: "s" },
    bareOnly as unknown as typeof fetch,
  );

  expect(calledBare).toEqual([true]);
});
