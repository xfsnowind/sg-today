import { describe, it, expect, vi, afterEach } from "vitest";
import {
  renderBackupOnlyAlert,
  renderMissedAlert,
  renderQueuedAlert,
  renderUnverifiedAlert,
  sendAlert,
  type Alert,
} from "../../../../workers/scraper-trigger/src/alert.js";

const REPO = "owner/repo";
const SLOT = Date.parse("2026-12-07T19:00:00Z");
const NOW = Date.parse("2026-12-07T21:00:02Z");
const ACTIONS = "https://github.com/owner/repo/actions/workflows/scraper.yml";

afterEach(() => vi.restoreAllMocks());

describe("renderMissedAlert", () => {
  it("names the day, says it re-dispatched, and when the digest will come", () => {
    const a = renderMissedAlert({ repo: REPO, slot: SLOT, now: NOW, dispatchError: null });
    expect(a.subject).toMatch(/re-dispatched/i);
    expect(a.subject).toContain("Tue 8 Dec");
    expect(a.body).toContain("Tue 8 Dec 03:00 SGT");
    expect(a.body).toContain(ACTIONS);
    expect(a.body).toMatch(/digest/i);
  });

  it("names the SGT day, which starts at 16:00 UTC", () => {
    const at = (iso: string) => {
      const slot = Date.parse(iso);
      return renderMissedAlert({ repo: REPO, slot, now: slot, dispatchError: null });
    };
    expect(at("2026-12-31T15:59:59Z").subject).toContain("for Thu 31 Dec ");
    expect(at("2026-12-31T16:00:00Z").subject).toContain("for Fri 1 Jan ");
    expect(at("2026-12-31T16:00:00Z").body).toContain("for Fri 1 Jan 00:00 SGT");
  });

  it("says the re-dispatch FAILED, quotes the error and how to fix a dead token", () => {
    const a = renderMissedAlert({
      repo: REPO,
      slot: SLOT,
      now: NOW,
      dispatchError: "dispatch: HTTP 401 Bad credentials",
    });
    expect(a.subject).toMatch(/FAILED/);
    expect(a.body).toContain("dispatch: HTTP 401 Bad credentials");
    expect(a.body).toContain("wrangler secret put GITHUB_TOKEN");
    expect(a.body).toContain(ACTIONS);
  });
});

describe("renderQueuedAlert", () => {
  it("links each stuck run and says how long it has waited", () => {
    const a = renderQueuedAlert({
      repo: REPO,
      slot: SLOT,
      now: NOW,
      runs: [
        {
          id: 1,
          event: "workflow_dispatch",
          status: "queued",
          conclusion: null,
          createdAt: "2026-12-07T19:00:04Z",
          htmlUrl: "https://github.com/owner/repo/actions/runs/1",
        },
      ],
    });
    expect(a.subject).toMatch(/queued/i);
    expect(a.body).toContain("https://github.com/owner/repo/actions/runs/1");
    expect(a.body).toContain("2.0h");
    expect(a.body).toContain("githubstatus.com");
  });
});

describe("renderBackupOnlyAlert", () => {
  const backup = {
    id: 2,
    event: "schedule",
    status: "completed",
    conclusion: "success",
    createdAt: "2026-12-07T19:41:30Z",
    htmlUrl: "https://github.com/owner/repo/actions/runs/2",
  };

  it("names the day, says today's scrape is covered, and how to fix the token", () => {
    const a = renderBackupOnlyAlert({ repo: REPO, slot: SLOT, now: NOW, runs: [backup] });
    expect(a.subject).toBe(
      "⚠️ SG Today scraper trigger did not dispatch for Tue 8 Dec — the Actions backup ran instead",
    );
    expect(a.body).toContain("https://github.com/owner/repo/actions/runs/2");
    expect(a.body).toMatch(/today's scrape and digest are not affected/i);
    expect(a.body).toContain("wrangler secret put GITHUB_TOKEN");
    expect(a.body).toContain("sgtoday-scraper-trigger → Logs");
  });
});

describe("renderQueuedAlert — untriggered", () => {
  it("adds that the trigger worker did not dispatch", () => {
    const stuck = {
      id: 3,
      event: "schedule",
      status: "queued",
      conclusion: null,
      createdAt: "2026-12-07T19:41:30Z",
      htmlUrl: "https://github.com/owner/repo/actions/runs/3",
    };
    const a = renderQueuedAlert({
      repo: REPO,
      slot: SLOT,
      now: NOW,
      runs: [stuck],
      triggered: false,
    });
    expect(a.body).toMatch(/trigger worker did not dispatch/);
    expect(a.body).toContain("wrangler secret put GITHUB_TOKEN");
    const b = renderQueuedAlert({
      repo: REPO,
      slot: SLOT,
      now: NOW,
      runs: [stuck],
      triggered: true,
    });
    expect(b.body).not.toMatch(/trigger worker did not dispatch/);
  });
});

describe("renderUnverifiedAlert", () => {
  it("says the watchdog could not check, with the error", () => {
    const a = renderUnverifiedAlert({
      repo: REPO,
      slot: SLOT,
      now: NOW,
      error: "list runs: HTTP 401 Bad credentials",
    });
    expect(a.subject).toMatch(/cannot/i);
    expect(a.body).toContain("list runs: HTTP 401 Bad credentials");
    expect(a.body).toContain(ACTIONS);
  });
});

describe("sendAlert", () => {
  const alert: Alert = { subject: "s", body: "b" };

  it("is loud and sends nothing when Resend is not configured", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn();
    const ok = await sendAlert(alert, { fetch: fetchMock as unknown as typeof fetch });
    expect(ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(err.mock.calls[0]!.join(" ")).toMatch(/NOT sent/);
  });

  it("posts the alert to Resend", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("{}", { status: 200 }),
    );
    const ok = await sendAlert(alert, {
      RESEND_API_KEY: "re_test",
      ADMIN_EMAIL: "owner@example.com",
      fetch: fetchMock as unknown as typeof fetch,
    });
    expect(ok).toBe(true);
    const [input, init] = fetchMock.mock.calls[0]!;
    expect(String(input)).toBe("https://api.resend.com/emails");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer re_test");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      to: "owner@example.com",
      subject: "s",
      text: "b",
    });
  });

  it("returns false, never throws, when Resend refuses or is unreachable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const env = { RESEND_API_KEY: "re_test", ADMIN_EMAIL: "owner@example.com" };
    const refused = vi.fn(async () => new Response("no", { status: 500 }));
    expect(await sendAlert(alert, { ...env, fetch: refused as unknown as typeof fetch })).toBe(
      false,
    );
    const down = vi.fn(async () => {
      throw new Error("network");
    });
    expect(await sendAlert(alert, { ...env, fetch: down as unknown as typeof fetch })).toBe(false);
  });
});
