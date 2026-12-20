/**
 * #106: a post left in `publishing` must not vanish.
 *
 * alarm() writes `publishing` before it calls the Graph API, and only its own
 * final save moves the post on. If that run dies in between (a deploy, a
 * Durable Object reset, a storage error), the retried alarm, the hourly stuck
 * sweep and /run-due all looked only at `pending`, so the post was never
 * retried, never failed and never reported.
 *
 * These drive the real IgScheduler against an in-memory storage. No Workers
 * runtime, no Graph API: every fetch is stubbed and recorded.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderStuckAlert } from "../../../../workers/ig-publisher/src/alert.js";
import { IgScheduler, type Env } from "../../../../workers/ig-publisher/src/index.js";
import type { ScheduledPost } from "../../../../workers/ig-publisher/src/schedule.js";

// Mon 2026-08-31 08:00 SGT, the slot used by the worker's alert tests.
const SLOT = 1_788_134_400_000;
const NOW = SLOT + 2 * 3_600_000;

const post = (over: Partial<ScheduledPost> = {}): ScheduledPost => ({
  id: "2026-08-31/week-preview",
  publishAt: SLOT,
  videoUrl: "https://cdn.sgtoday.sg/x/reel.mp4",
  caption: "c",
  theme: "week-preview",
  state: "publishing",
  attempts: 1,
  ...over,
});

/** Storage that copies on read and write, like the real one. */
function fakeState(posts: ScheduledPost[], opts: { failPut?: boolean } = {}) {
  const data = new Map<string, unknown>([["posts", structuredClone(posts)]]);
  let alarm: number | null = null;
  const storage = {
    get: async (k: string) => structuredClone(data.get(k)),
    put: async (k: string, v: unknown) => {
      // The run dies at its save: a deploy, a reset, a storage error.
      if (opts.failPut) throw new Error("storage reset");
      data.set(k, structuredClone(v));
    },
    setAlarm: async (at: number) => void (alarm = at),
  };
  return {
    state: { storage } as unknown as DurableObjectState,
    posts: () => data.get("posts") as ScheduledPost[],
    alarm: () => alarm,
  };
}

const env = {
  PUBLISH_ENABLED: "1",
  IG_ACCESS_TOKEN: "t",
  IG_USER_ID: "1",
  RESEND_API_KEY: "k",
  ADMIN_EMAIL: "a@b.c",
} as unknown as Env;

let fetchMock: ReturnType<typeof vi.fn>;
const fetched = () => fetchMock.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  // Resend answers; any other host (the Graph API) is a test failure.
  fetchMock = vi.fn(async (url: unknown) => {
    if (String(url).startsWith("https://api.resend.com/")) return { ok: true };
    throw new Error(`unexpected fetch ${String(url)}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("renderStuckAlert", () => {
  it("reports a post that started publishing 40 minutes ago", () => {
    const a = renderStuckAlert([post({ publishingSince: NOW - 40 * 60_000 })], NOW);
    expect(a).not.toBeNull();
    expect(a!.body).toContain("2026-08-31/week-preview");
    expect(a!.body).toContain("publishing");
  });

  it("measures a post stored before publishingSince existed from its slot", () => {
    expect(renderStuckAlert([post()], NOW)).not.toBeNull();
    expect(renderStuckAlert([post()], SLOT + 60_000)).toBeNull();
  });

  it("stays silent while a late alarm's publish is in flight", () => {
    // The alarm fired two hours after the slot and began publishing a minute ago.
    expect(renderStuckAlert([post({ publishingSince: NOW - 60_000 })], NOW)).toBeNull();
  });
});

describe("alarm() publishing a post", () => {
  it("records when publishing began, so a sweep mid-publish does not call it stuck", async () => {
    const s = fakeState([post({ state: "pending", attempts: 0 })]);
    let midPublish: ScheduledPost[] = [];
    fetchMock.mockImplementation(async (url: unknown) => {
      // The first Graph call: snapshot what a concurrent reader sees, then fail.
      midPublish = structuredClone(s.posts());
      throw new Error(`graph down ${String(url)}`);
    });
    await expect(new IgScheduler(s.state, env).alarm()).rejects.toThrow(/graph down/);

    expect(midPublish[0].state).toBe("publishing");
    expect(midPublish[0].publishingSince).toBe(NOW);
    // The hourly sweep lands during the container poll, two hours after the slot.
    expect(renderStuckAlert(midPublish, NOW + 60_000)).toBeNull();
  });
});

describe("alarm() after a run died mid-publish", () => {
  it("fails the post, emails about it, and never touches the Graph API", async () => {
    const s = fakeState([post()]);
    await new IgScheduler(s.state, env).alarm();

    const [p] = s.posts();
    expect(p.state).toBe("failed");
    // The dead run may have published before it died, so a retry could post
    // twice. The email has to send a human to check the account.
    expect(p.error).toMatch(/interrupted/);
    expect(p.error).toMatch(/check Instagram/);
    expect(fetched()).toEqual(["https://api.resend.com/emails"]);
    const mail = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(mail.subject).toContain("FAILED");
  });

  it("emails before it saves, so a run that dies at the save still reports it", async () => {
    const s = fakeState([post()], { failPut: true });
    await expect(new IgScheduler(s.state, env).alarm()).rejects.toThrow(/storage reset/);

    // Storage still says `publishing`, so the retried alarm reports it again:
    // at least once, never zero times.
    expect(s.posts()[0].state).toBe("publishing");
    expect(fetched()).toEqual(["https://api.resend.com/emails"]);
  });

  it("re-arms for a pending post queued behind it", async () => {
    const s = fakeState([post(), post({ id: "2026-08-31/x", state: "pending", attempts: 0 })]);
    await new IgScheduler(s.state, env).alarm();

    expect(s.posts().map((p) => p.state)).toEqual(["failed", "pending"]);
    expect(s.alarm()).toBe(NOW);
  });
});

describe("the stuck sweep and /run-due", () => {
  const call = (s: ReturnType<typeof fakeState>, path: string) =>
    new IgScheduler(s.state, env).fetch(new Request(`https://do${path}`, { method: "POST" }));

  it("/sweep-stuck emails about it and re-arms the alarm", async () => {
    const s = fakeState([post()]);
    const out = (await (await call(s, "/sweep-stuck")).json()) as { armed: boolean; ids: string[] };

    expect(out).toEqual({ armed: true, ids: ["2026-08-31/week-preview"] });
    expect(s.alarm()).toBe(NOW);
    expect(fetched()).toEqual(["https://api.resend.com/emails"]);
  });

  it("/sweep-stuck leaves a publish that began a minute ago alone", async () => {
    const s = fakeState([post({ publishingSince: NOW - 60_000 })]);
    const out = (await (await call(s, "/sweep-stuck")).json()) as { armed: boolean };

    expect(out.armed).toBe(false);
    expect(s.alarm()).toBeNull();
    expect(fetched()).toEqual([]);
  });

  it("/run-due re-arms the alarm for it", async () => {
    const s = fakeState([post({ publishingSince: NOW - 40 * 60_000 })]);
    const out = (await (await call(s, "/run-due")).json()) as { armed: boolean; ids: string[] };

    expect(out.armed).toBe(true);
    expect(out.ids).toEqual(["2026-08-31/week-preview"]);
    expect(s.alarm()).toBe(NOW);
  });

  it("/run-due leaves a publish that began a minute ago alone", async () => {
    const s = fakeState([post({ publishingSince: NOW - 60_000 })]);
    const out = (await (await call(s, "/run-due")).json()) as { armed: boolean };

    expect(out.armed).toBe(false);
    expect(s.alarm()).toBeNull();
  });
});
