/**
 * Instagram Graph API content publishing — the three-step container flow.
 *
 *   1. POST /{ig-user-id}/media        → create a container, get its id
 *   2. GET  /{container-id}?fields=status_code → poll until FINISHED
 *   3. POST /{ig-user-id}/media_publish → publish it
 *
 * WHY THE CONTAINER IS BUILT AT PUBLISH TIME, not at schedule time: a container
 * EXPIRES 24 HOURS after creation. Scheduling a week ahead and pre-building
 * containers would leave every one of them dead by the time its alarm fired. So
 * the scheduler stores the ingredients (video URL, caption) and this module runs
 * all three steps back to back when the alarm goes off.
 *
 * WHY THE MEDIA MUST BE A PUBLIC URL: Meta's servers FETCH the file; there is no
 * binary upload. Ours are served from https://cdn.sgtoday.sg (Cloudflare R2 with
 * a custom domain) — verified to return 200 to an anonymous request, honour
 * range requests, and serve the correct Content-Type.
 */

const GRAPH = "https://graph.facebook.com/v21.0";

export type ContainerStatus = "IN_PROGRESS" | "FINISHED" | "ERROR" | "EXPIRED" | "PUBLISHED";

export interface PublishInput {
  igUserId: string;
  accessToken: string;
  videoUrl: string;
  caption: string;
  /** Injected so tests need no network and the worker can pass its own fetch. */
  fetchImpl?: typeof fetch;
}

export class GraphError extends Error {
  constructor(
    message: string,
    readonly step: "create" | "poll" | "publish",
    readonly retriable: boolean,
  ) {
    super(message);
    this.name = "GraphError";
  }
}

/** Step 1 — create a REELS container. Returns its id. */
export async function createReelContainer(input: PublishInput): Promise<string> {
  const f = input.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    media_type: "REELS",
    video_url: input.videoUrl,
    caption: input.caption,
    access_token: input.accessToken,
  });
  const res = await f(`${GRAPH}/${input.igUserId}/media`, { method: "POST", body });
  const json = (await res.json()) as { id?: string; error?: { message?: string; code?: number } };
  if (!res.ok || !json.id) {
    // 5xx and rate limits are worth another alarm; a bad token or a rejected
    // video is not — retrying those just burns the retry budget.
    throw new GraphError(
      json.error?.message ?? `create failed: HTTP ${res.status}`,
      "create",
      res.status >= 500 || res.status === 429,
    );
  }
  return json.id;
}

/** Step 2 — read a container's status. */
export async function getContainerStatus(
  containerId: string,
  accessToken: string,
  fetchImpl?: typeof fetch,
): Promise<ContainerStatus> {
  const f = fetchImpl ?? fetch;
  const res = await f(
    `${GRAPH}/${containerId}?fields=status_code&access_token=${encodeURIComponent(accessToken)}`,
  );
  const json = (await res.json()) as {
    status_code?: ContainerStatus;
    error?: { message?: string };
  };
  if (!res.ok || !json.status_code) {
    throw new GraphError(
      json.error?.message ?? `poll failed: HTTP ${res.status}`,
      "poll",
      res.status >= 500 || res.status === 429,
    );
  }
  return json.status_code;
}

/** Step 3 — publish a FINISHED container. Returns the published media id. */
export async function publishContainer(
  igUserId: string,
  containerId: string,
  accessToken: string,
  fetchImpl?: typeof fetch,
): Promise<string> {
  const f = fetchImpl ?? fetch;
  const body = new URLSearchParams({ creation_id: containerId, access_token: accessToken });
  const res = await f(`${GRAPH}/${igUserId}/media_publish`, { method: "POST", body });
  const json = (await res.json()) as { id?: string; error?: { message?: string } };
  if (!res.ok || !json.id) {
    throw new GraphError(
      json.error?.message ?? `publish failed: HTTP ${res.status}`,
      "publish",
      res.status >= 500 || res.status === 429,
    );
  }
  return json.id;
}
