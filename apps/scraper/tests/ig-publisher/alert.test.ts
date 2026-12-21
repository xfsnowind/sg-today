/**
 * Failure alerts for the IG auto-publisher.
 *
 * The worker publishes unattended, so a silent failure is invisible — the
 * 2026-08-31 miss was found by a human noticing an absent post, not by any
 * signal. These tests pin the two shapes worth emailing about and, importantly,
 * the cases that must NOT email (or the alerts get ignored).
 */
import { describe, expect, it, vi, afterEach } from "vitest";
import {
  formatSgt,
  renderFailureAlert,
  renderStuckAlert,
  sendAlert,
  type AlertPost,
} from "../../../../workers/ig-publisher/src/alert.js";

// Mon 2026-08-31 08:00 SGT — the slot that was missed.
const SLOT = 1_788_134_400_000;

function post(over: Partial<AlertPost> = {}): AlertPost {
  return {
    id: "2026-08-31/week-preview",
    theme: "week-preview",
    publishAt: SLOT,
    state: "failed",
    attempts: 6,
    ...over,
  };
}

describe("formatSgt", () => {
  it("renders the slot in SGT, not UTC", () => {
    // Workers have no tz database, so the offset is applied by hand — a bug here
    // would put the wrong time in every alert.
    expect(formatSgt(SLOT)).toBe("Mon 31 Aug 08:00");
  });

  it("handles a 17:30 slot and a month boundary", () => {
    expect(formatSgt(1_788_514_200_000)).toBe("Fri 4 Sep 17:30");
  });
});

describe("renderFailureAlert", () => {
  it("names the post, the slot in SGT, and how late it is", () => {
    const a = renderFailureAlert(post({ error: "container EXPIRED" }), SLOT + 3 * 3600_000);
    expect(a.subject).toContain("week-preview");
    expect(a.subject).toContain("FAILED");
    expect(a.body).toContain("2026-08-31/week-preview");
    expect(a.body).toContain("Mon 31 Aug 08:00");
    expect(a.body).toContain("3.0h after the slot");
    expect(a.body).toContain("container EXPIRED");
  });

  it("says plainly that the post will not go out", () => {
    // The subject alone is ambiguous — someone skimming must not assume a retry
    // is still coming.
    expect(renderFailureAlert(post(), SLOT).body).toMatch(/will NOT go out/);
  });

  it("warns about the deploy footgun that silently disables publishing", () => {
    // `wrangler deploy` resets PUBLISH_ENABLED to the wrangler.toml default,
    // so this is a real way to end up in dry-run without noticing.
    expect(renderFailureAlert(post(), SLOT).body).toContain("--var PUBLISH_ENABLED:1");
  });

  it("does not break when no error was recorded", () => {
    expect(renderFailureAlert(post({ error: undefined }), SLOT).body).toContain("(none recorded)");
  });
});

describe("renderStuckAlert", () => {
  it("fires for a post past its slot and still pending", () => {
    // Exactly the 2026-08-31 shape: nothing `failed`, nothing advancing.
    const a = renderStuckAlert(
      [post({ state: "pending", attempts: 1, error: "container IN_PROGRESS" })],
      SLOT + 2.3 * 3600_000,
    );
    expect(a).not.toBeNull();
    expect(a!.subject).toContain("STUCK");
    expect(a!.body).toContain("2.3h ago");
    expect(a!.body).toContain("/run-due");
  });

  it("stays silent while a post is mid-publish", () => {
    // The alarm fires at the slot and the container poll can take a minute. An
    // alert here would cry wolf on every single healthy publish.
    expect(renderStuckAlert([post({ state: "pending" })], SLOT + 60_000)).toBeNull();
  });

  it("ignores posts already published or failed", () => {
    const later = SLOT + 5 * 3600_000;
    expect(renderStuckAlert([post({ state: "published" })], later)).toBeNull();
    expect(renderStuckAlert([post({ state: "failed" })], later)).toBeNull();
  });

  it("ignores a future post", () => {
    expect(renderStuckAlert([post({ state: "pending" })], SLOT - 3600_000)).toBeNull();
  });

  it("lists every stuck post, so one email covers a backlog", () => {
    const a = renderStuckAlert(
      [post({ id: "a/week-preview", state: "pending" }), post({ id: "b/tech", state: "pending" })],
      SLOT + 4 * 3600_000,
    );
    expect(a!.body).toContain("a/week-preview");
    expect(a!.body).toContain("b/tech");
    expect(a!.subject).toContain("2 post(s)");
  });
});

describe("sendAlert", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("returns false and logs loudly when the key is missing", async () => {
    // Alerts being off is the exact condition that hid the last failure, so it
    // must be visible in logs rather than a quiet no-op.
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await sendAlert({ subject: "s", body: "b" }, { ADMIN_EMAIL: "a@b.c" })).toBe(false);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("posts the alert to Resend with the configured sender", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    const ok = await sendAlert(
      { subject: "subj", body: "body" },
      { RESEND_API_KEY: "k", ADMIN_EMAIL: "a@b.c", RESEND_FROM: "SG <x@y.z>" },
    );
    expect(ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({ from: "SG <x@y.z>", to: "a@b.c", subject: "subj", text: "body" });
  });

  it("never throws when Resend fails — the publish path must survive it", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      sendAlert({ subject: "s", body: "b" }, { RESEND_API_KEY: "k", ADMIN_EMAIL: "a@b.c" }),
    ).resolves.toBe(false);
    err.mockRestore();
  });

  it("reports a non-2xx as failure rather than success", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 422 }));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      await sendAlert({ subject: "s", body: "b" }, { RESEND_API_KEY: "k", ADMIN_EMAIL: "a@b.c" }),
    ).toBe(false);
    err.mockRestore();
  });
});
