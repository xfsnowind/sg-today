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
