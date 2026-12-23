/**
 * #278: the stale and dry-run branches of alarm() must email before they save
 * `failed`, the order #106 gave the interrupted branch.
 *
 * Nothing re-reads a `failed` post. So if `failed` is stored first and the run
 * dies before the alert goes out (a deploy, a Durable Object reset, an
 * eviction), the post is lost with no email. Emailing first leaves the post
 * `pending` until the save, and the retried alarm reports it again: at least
 * once, never zero times.
 *
 * These drive the real IgScheduler against an in-memory storage. No Workers
 * runtime, no Instagram, no Resend: every fetch is stubbed and recorded.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IgScheduler, type Env } from "../../../../workers/ig-publisher/src/index.js";
import type { ScheduledPost } from "../../../../workers/ig-publisher/src/schedule.js";

// Mon 2026-08-31 08:00 SGT, the slot used by the worker's alert tests.
const SLOT = 1_788_134_400_000;
const STALE_NOW = SLOT + 21 * 3_600_000;
const DUE_NOW = SLOT + 60_000;

const post = (over: Partial<ScheduledPost> = {}): ScheduledPost => ({
  id: "2026-08-31/week-preview",
  publishAt: SLOT,
  videoUrl: "https://cdn.sgtoday.sg/x/reel.mp4",
  caption: "c",
  theme: "week-preview",
  state: "pending",
  attempts: 0,
  ...over,
});

/** Storage that copies on read and write, like the real one. */
function fakeState(posts: ScheduledPost[]) {
  const data = new Map<string, unknown>([["posts", structuredClone(posts)]]);
  const ctl = { failPut: false };
  const storage = {
    get: async (k: string) => structuredClone(data.get(k)),
    put: async (k: string, v: unknown) => {
      // The run dies at its save: a deploy, a reset, a storage error.
      if (ctl.failPut) throw new Error("storage reset");
      data.set(k, structuredClone(v));
    },
    setAlarm: async () => undefined,
  };
  return {
    state: { storage } as unknown as DurableObjectState,
    posts: () => data.get("posts") as ScheduledPost[],
    ctl,
  };
}

const enabled = {
  PUBLISH_ENABLED: "1",
  IG_ACCESS_TOKEN: "t",
  IG_USER_ID: "1",
  RESEND_API_KEY: "k",
  ADMIN_EMAIL: "a@b.c",
} as unknown as Env;
const dryRun = { ...enabled, PUBLISH_ENABLED: "0" } as unknown as Env;

const cases = [
  { name: "stale (alarm 21h late)", now: STALE_NOW, env: enabled, error: /abandoned/ },
  { name: "dry run (PUBLISH_ENABLED=0)", now: DUE_NOW, env: dryRun, error: /dry run/ },
];

let s: ReturnType<typeof fakeState>;
let storedWhenEmailed: string[];
let fetchMock: ReturnType<typeof vi.fn>;
const fetched = () => fetchMock.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  storedWhenEmailed = [];
  // Resend answers and we note what storage held at that moment: if the run
  // dies during the email, that is what stays. Any other host is a failure.
  fetchMock = vi.fn(async (url: unknown) => {
    if (String(url).startsWith("https://api.resend.com/")) {
      storedWhenEmailed.push(...s.posts().map((p) => p.state));
      return { ok: true };
    }
    throw new Error(`unexpected fetch ${String(url)}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each(cases)("alarm() $name", ({ now, env, error }) => {
  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ["Date"] });
  });

  it("emails while storage still says pending, then saves failed", async () => {
    s = fakeState([post()]);
    await new IgScheduler(s.state, env).alarm();

    expect(storedWhenEmailed).toEqual(["pending"]);
    expect(s.posts()[0].state).toBe("failed");
    expect(s.posts()[0].error).toMatch(error);
    expect(fetched()).toEqual(["https://api.resend.com/emails"]);
  });

  it("a run that dies at the save after emailing is reported again by the retried alarm", async () => {
    s = fakeState([post()]);
    s.ctl.failPut = true;
    await expect(new IgScheduler(s.state, env).alarm()).rejects.toThrow(/storage reset/);

    // Emailed once, and storage still says `pending`, so nothing is lost.
    expect(fetched()).toEqual(["https://api.resend.com/emails"]);
    expect(s.posts()[0].state).toBe("pending");

    // The retried alarm reports it again and this time the save lands.
    s.ctl.failPut = false;
    await new IgScheduler(s.state, env).alarm();
    expect(fetched()).toEqual(["https://api.resend.com/emails", "https://api.resend.com/emails"]);
    expect(s.posts()[0].state).toBe("failed");
  });

  it("once the save lands, the next alarm sends nothing more", async () => {
    s = fakeState([post()]);
    await new IgScheduler(s.state, env).alarm();
    await new IgScheduler(s.state, env).alarm();

    expect(fetched()).toEqual(["https://api.resend.com/emails"]);
    expect(s.posts()[0].state).toBe("failed");
  });
});
