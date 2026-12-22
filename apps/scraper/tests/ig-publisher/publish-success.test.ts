/**
 * A due reel goes from `pending` to `published` through the three Graph API
 * steps: create a REELS container, read its status, publish it.
 *
 * Drives the real IgScheduler alarm() over an in-memory storage that copies on
 * read and write, like the Durable Object one. No Workers runtime and no
 * network: the Graph API is a stub that records every request it gets, and
 * Resend answers so that an unwanted alert shows up as a request.
 * `stuck-publishing.test.ts` covers the interrupted and stuck paths.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IgScheduler, type Env } from "../../../../workers/ig-publisher/src/index.js";
import type { ScheduledPost } from "../../../../workers/ig-publisher/src/schedule.js";

// Mon 2026-08-31 08:00 SGT; the alarm fires a minute later.
const SLOT = 1_788_134_400_000;
const NOW = SLOT + 60_000;
const NEXT_SLOT = SLOT + 86_400_000;
const GRAPH = "https://graph.instagram.com/v21.0";
const IG_USER = "17841438439411131";

const post = (over: Partial<ScheduledPost> = {}): ScheduledPost => ({
  id: "2026-08-31/week-preview",
  publishAt: SLOT,
  videoUrl: "https://cdn.sgtoday.sg/2026-08-31/week-preview/reel.mp4",
  caption: "**This week** in Singapore\n\n#sgtoday",
  theme: "week-preview",
  state: "pending",
  attempts: 0,
  ...over,
});

function fakeState(posts: ScheduledPost[], token?: string) {
  const data = new Map<string, unknown>([["posts", structuredClone(posts)]]);
  if (token) data.set("token", { accessToken: token, refreshedAt: NOW, expiresAt: NOW + 5e9 });
  let alarm: number | null = null;
  const storage = {
    get: async (k: string) => structuredClone(data.get(k)),
    put: async (k: string, v: unknown) => void data.set(k, structuredClone(v)),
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
  IG_ACCESS_TOKEN: "seed-token",
  IG_USER_ID: IG_USER,
  RESEND_API_KEY: "k",
  ADMIN_EMAIL: "a@b.c",
} as unknown as Env;

interface Sent {
  method: string;
  url: string;
  body: Record<string, string>;
}
let sent: Sent[];

/** The Graph API as Meta answers a reel that transcodes at once. */
function graph(url: string, init: RequestInit = {}) {
  const method = init.method ?? "GET";
  sent.push({
    method,
    url,
    body: Object.fromEntries(new URLSearchParams(String(init.body ?? ""))),
  });
  const reply = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
  if (url === `${GRAPH}/${IG_USER}/media` && method === "POST") return reply({ id: "c-901" });
  if (url.startsWith(`${GRAPH}/c-901?fields=status_code`))
    return reply({ status_code: "FINISHED" });
  if (url === `${GRAPH}/${IG_USER}/media_publish` && method === "POST")
    return reply({ id: "m-77" });
  if (url.startsWith("https://api.resend.com/")) return { ok: true };
  throw new Error(`unexpected fetch ${method} ${url}`);
}

beforeEach(() => {
  sent = [];
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown, init?: RequestInit) => graph(String(url), init)),
  );
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("alarm() publishing a due post", () => {
  it("creates, checks and publishes the container, then stores the post as published", async () => {
    const s = fakeState([post()], "rotated-token");
    await new IgScheduler(s.state, env).alarm();

    expect(sent).toEqual([
      {
        method: "POST",
        url: `${GRAPH}/${IG_USER}/media`,
        body: {
          media_type: "REELS",
          video_url: "https://cdn.sgtoday.sg/2026-08-31/week-preview/reel.mp4",
          // Instagram renders no markdown, so the payload carries none.
          caption: "This week in Singapore\n\n#sgtoday",
          access_token: "rotated-token",
        },
      },
      {
        method: "GET",
        url: `${GRAPH}/c-901?fields=status_code&access_token=rotated-token`,
        body: {},
      },
      {
        method: "POST",
        url: `${GRAPH}/${IG_USER}/media_publish`,
        body: { creation_id: "c-901", access_token: "rotated-token" },
      },
    ]);
    expect(s.posts()).toEqual([
      post({
        state: "published",
        attempts: 1,
        publishingSince: NOW,
        containerId: "c-901",
        mediaId: "m-77",
      }),
    ]);
  });

  it("re-arms the alarm for the next pending post and sends no alert", async () => {
    const next = post({ id: "2026-09-01/family", theme: "family", publishAt: NEXT_SLOT });
    const s = fakeState([post(), next]);
    await new IgScheduler(s.state, env).alarm();

    expect(s.posts().map((p) => [p.id, p.state])).toEqual([
      ["2026-08-31/week-preview", "published"],
      ["2026-09-01/family", "pending"],
    ]);
    expect(s.alarm()).toBe(NEXT_SLOT);
    expect(sent.filter((r) => r.url.startsWith("https://api.resend.com/"))).toEqual([]);
    // Without a rotated token in storage, the seed secret is the one sent.
    expect(sent[0].body.access_token).toBe("seed-token");
  });

  it("publishes the container a previous attempt built instead of building another", async () => {
    const s = fakeState([
      post({ attempts: 1, containerId: "c-901", error: "container IN_PROGRESS" }),
    ]);
    await new IgScheduler(s.state, env).alarm();

    expect(sent.map((r) => `${r.method} ${r.url.split("?")[0]}`)).toEqual([
      `GET ${GRAPH}/c-901`,
      `POST ${GRAPH}/${IG_USER}/media_publish`,
    ]);
    const [p] = s.posts();
    expect(p).toMatchObject({ state: "published", attempts: 2, mediaId: "m-77" });
    expect(p.error).toBeUndefined();
  });
});
