/**
 * Graph API container flow.
 *
 * The retriable/non-retriable split is the load-bearing part: Durable Object
 * alarms retry automatically (6 attempts, exponential backoff), so a permanent
 * error — bad token, video Meta refuses — must NOT be marked retriable or it
 * burns the whole budget and then gives up anyway, having published nothing and
 * logged six identical failures.
 */
import { describe, expect, it } from "vitest";
import {
  createReelContainer,
  getContainerStatus,
  publishContainer,
  GraphError,
  resolveIgUserId,
  refreshAccessToken,
} from "../../../../workers/ig-publisher/src/graph.js";

const ok = (body: unknown) =>
  Object.assign(
    async () => new Response(JSON.stringify(body), { status: 200 }),
  ) as unknown as typeof fetch;

const fail = (status: number, message: string) =>
  (async () =>
    new Response(JSON.stringify({ error: { message } }), { status })) as unknown as typeof fetch;

const base = {
  igUserId: "17841438439411131",
  accessToken: "tok",
  videoUrl: "https://cdn.sgtoday.sg/2026-09-01/instagram/family/reel-2026-09-01.mp4",
  caption: "hello",
};

describe("createReelContainer", () => {
  it("returns the container id", async () => {
    const id = await createReelContainer({ ...base, fetchImpl: ok({ id: "c123" }) });
    expect(id).toBe("c123");
  });

  it("sends media_type=REELS and the video url", async () => {
    let seen = "";
    const spy = (async (_u: string, init?: RequestInit) => {
      seen = String(init?.body);
      return new Response(JSON.stringify({ id: "c1" }), { status: 200 });
    }) as unknown as typeof fetch;
    await createReelContainer({ ...base, fetchImpl: spy });
    expect(seen).toContain("media_type=REELS");
    expect(seen).toContain(encodeURIComponent(base.videoUrl));
  });

  it("treats a 5xx as retriable — the alarm should try again", async () => {
    await expect(
      createReelContainer({ ...base, fetchImpl: fail(500, "server blew up") }),
    ).rejects.toMatchObject({ retriable: true, step: "create" });
  });

  it("treats 429 as retriable", async () => {
    await expect(
      createReelContainer({ ...base, fetchImpl: fail(429, "rate limited") }),
    ).rejects.toMatchObject({ retriable: true });
  });

  it("treats a 400 as NON-retriable — a bad token will not fix itself", async () => {
    // Retrying this 6 times publishes nothing and logs the same error 6 times.
    await expect(
      createReelContainer({ ...base, fetchImpl: fail(400, "Invalid OAuth token") }),
    ).rejects.toMatchObject({ retriable: false });
  });

  it("carries Meta's own message so the cause is visible without a re-run", async () => {
    await expect(
      createReelContainer({ ...base, fetchImpl: fail(400, "Media type not supported") }),
    ).rejects.toThrow(/Media type not supported/);
  });

  it("fails when the response is 200 but carries no id", async () => {
    await expect(createReelContainer({ ...base, fetchImpl: ok({}) })).rejects.toBeInstanceOf(
      GraphError,
    );
  });
});

describe("getContainerStatus", () => {
  it("reads status_code", async () => {
    expect(await getContainerStatus("c1", "tok", ok({ status_code: "FINISHED" }))).toBe("FINISHED");
  });

  it("surfaces EXPIRED, which means the 24h window elapsed", async () => {
    expect(await getContainerStatus("c1", "tok", ok({ status_code: "EXPIRED" }))).toBe("EXPIRED");
  });
});

describe("publishContainer", () => {
  it("posts creation_id and returns the media id", async () => {
    let seen = "";
    const spy = (async (_u: string, init?: RequestInit) => {
      seen = String(init?.body);
      return new Response(JSON.stringify({ id: "m999" }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await publishContainer("ig1", "c1", "tok", spy)).toBe("m999");
    expect(seen).toContain("creation_id=c1");
  });

  it("marks a 400 at publish as non-retriable", async () => {
    await expect(
      publishContainer("ig1", "c1", "tok", fail(400, "container not ready")),
    ).rejects.toMatchObject({ retriable: false, step: "publish" });
  });
});

/**
 * HOST MATTERS. We authenticate with Instagram Login, whose tokens are only
 * valid against `graph.instagram.com`. The first version of this module used
 * `graph.facebook.com` — the host for the Facebook-Login flow — so every call
 * would have been rejected at publish time, hours after the schedule looked
 * fine.
 *
 * Confirmed 2026-08-26 against a live token: `/17841438439411131/media` on
 * graph.instagram.com returned the account's posts.
 */
describe("API host", () => {
  const input = {
    igUserId: "17841438439411131",
    accessToken: "tok",
    videoUrl: "https://cdn.sgtoday.sg/x/reel.mp4",
    caption: "hi",
  };

  it("targets graph.instagram.com, not graph.facebook.com", async () => {
    let url = "";
    const spy = (async (u: string) => {
      url = String(u);
      return new Response(JSON.stringify({ id: "c1" }), { status: 200 });
    }) as unknown as typeof fetch;
    await createReelContainer({ ...input, fetchImpl: spy });
    expect(url).toContain("graph.instagram.com");
    expect(url).not.toContain("graph.facebook.com");
  });

  it("uses the same host to poll and to publish", async () => {
    const seen: string[] = [];
    const spy = (async (u: string) => {
      seen.push(String(u));
      return new Response(JSON.stringify({ id: "m1", status_code: "FINISHED" }), { status: 200 });
    }) as unknown as typeof fetch;
    await getContainerStatus("c1", "tok", spy);
    await publishContainer(input.igUserId, "c1", "tok", spy);
    expect(seen.every((u) => u.includes("graph.instagram.com"))).toBe(true);
  });
});

/**
 * `/me` is a token liveness check, NOT the publishing id.
 *
 * Measured 2026-08-26 on a live token: `/me` returns 28287291274216517 (an
 * app-scoped identity) while Graph resource paths use 17841438439411131 —
 * `/17841438439411131/media` returned 25 posts and Meta's own pagination URLs
 * carry that id. Publishing to the `/me` id fails, so the worker prefers
 * `IG_USER_ID` from config and only falls back here.
 *
 * The distinction is worth a test because both values look equally plausible in
 * a config file, and the failure surfaces at publish time.
 */
describe("resolveIgUserId", () => {
  it("returns the app-scoped id, which is only a fallback", async () => {
    const spy = (async () =>
      new Response(JSON.stringify({ id: "28287291274216517", username: "sgtodaysg" }), {
        status: 200,
      })) as unknown as typeof fetch;
    expect(await resolveIgUserId("tok", spy)).toBe("28287291274216517");
  });

  it("throws a NON-retriable error on a bad token — retrying will not help", async () => {
    const spy = (async () =>
      new Response(JSON.stringify({ error: { message: "Invalid OAuth token" } }), {
        status: 400,
      })) as unknown as typeof fetch;
    await expect(resolveIgUserId("tok", spy)).rejects.toMatchObject({ retriable: false });
  });

  it("treats a 5xx as retriable", async () => {
    const spy = (async () =>
      new Response(JSON.stringify({ error: { message: "oops" } }), {
        status: 503,
      })) as unknown as typeof fetch;
    await expect(resolveIgUserId("tok", spy)).rejects.toMatchObject({ retriable: true });
  });
});

/**
 * Long-lived tokens last 60 DAYS and do not renew themselves. Without a refresh
 * the auto-publisher dies about two months after setup, and the failure is the
 * quiet kind: the alarm fires, Graph returns "Invalid OAuth token", the post is
 * marked failed — and nobody is watching, because the whole point of this worker
 * is that nobody has to be.
 *
 * Meta's rules (verified against the refresh_access_token docs, 2026-08-26):
 *   - GET https://graph.instagram.com/refresh_access_token
 *     ?grant_type=ig_refresh_token&access_token=<current>
 *   - the token must be at least 24h old and NOT yet expired
 *   - a refreshed token is valid 60 days from the refresh
 *
 * "not yet expired" is the trap: miss the window and there is no recovery via
 * API — it means redoing the whole Meta dashboard flow by hand. So the refresh
 * runs weekly, giving ~8 chances before the deadline.
 */
describe("refreshAccessToken", () => {
  it("calls the documented endpoint with grant_type=ig_refresh_token", async () => {
    let url = "";
    const spy = (async (u: string) => {
      url = String(u);
      return new Response(JSON.stringify({ access_token: "new", expires_in: 5184000 }), {
        status: 200,
      });
    }) as unknown as typeof fetch;
    await refreshAccessToken("old", spy);
    expect(url).toContain("graph.instagram.com/refresh_access_token");
    expect(url).toContain("grant_type=ig_refresh_token");
  });

  it("returns the new token and its lifetime", async () => {
    const spy = (async () =>
      new Response(JSON.stringify({ access_token: "fresh", expires_in: 5184000 }), {
        status: 200,
      })) as unknown as typeof fetch;
    const r = await refreshAccessToken("old", spy);
    expect(r.accessToken).toBe("fresh");
    expect(r.expiresInDays).toBe(60);
  });

  it("treats a 400 as non-retriable — an expired token cannot be refreshed", async () => {
    // Retrying here is pointless and masks the real remedy (re-auth by hand).
    const spy = (async () =>
      new Response(JSON.stringify({ error: { message: "Error validating access token" } }), {
        status: 400,
      })) as unknown as typeof fetch;
    await expect(refreshAccessToken("old", spy)).rejects.toMatchObject({ retriable: false });
  });

  it("treats a 5xx as retriable", async () => {
    const spy = (async () =>
      new Response(JSON.stringify({ error: { message: "oops" } }), {
        status: 502,
      })) as unknown as typeof fetch;
    await expect(refreshAccessToken("old", spy)).rejects.toMatchObject({ retriable: true });
  });

  it("fails loudly when the response carries no token", async () => {
    const spy = (async () =>
      new Response(JSON.stringify({}), { status: 200 })) as unknown as typeof fetch;
    await expect(refreshAccessToken("old", spy)).rejects.toBeInstanceOf(GraphError);
  });
});
