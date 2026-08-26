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

/**
 * Instagram Login tokens are valid against `graph.instagram.com` ONLY —
 * `graph.facebook.com` serves the Facebook-Login flow and rejects them. Getting
 * this wrong fails at publish time, hours after the schedule looked healthy, so
 * a test pins the host.
 */
const GRAPH = "https://graph.instagram.com/v21.0";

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

/**
 * Resolve the account id to publish as.
 *
 * TWO IDS, AND THE OBVIOUS ONE IS WRONG. For the same account:
 *   - `/me` reports 28287291274216517 — an app-scoped identity token
 *   - Graph resource paths use 17841438439411131 — verified 2026-08-26 by
 *     calling `/17841438439411131/media`, which returned 25 items, and by
 *     Meta's own pagination URLs, which are built with that id
 *
 * Publishing to the `/me` id therefore fails, which is why this reads the id
 * from config (`IG_USER_ID`) and only falls back to `/me` when config is unset.
 * `/me` is still useful as a liveness/permission check on the token.
 */
export async function resolveIgUserId(
  accessToken: string,
  fetchImpl?: typeof fetch,
): Promise<string> {
  const f = fetchImpl ?? fetch;
  const res = await f(
    `${GRAPH}/me?fields=id,username&access_token=${encodeURIComponent(accessToken)}`,
  );
  const json = (await res.json()) as { id?: string; error?: { message?: string } };
  if (!res.ok || !json.id) {
    throw new GraphError(
      json.error?.message ?? `/me failed: HTTP ${res.status}`,
      "create",
      res.status >= 500 || res.status === 429,
    );
  }
  return json.id;
}

export interface RefreshedToken {
  accessToken: string;
  expiresInDays: number;
}

/**
 * Extend a long-lived token by another 60 days.
 *
 * WHY THIS IS NOT OPTIONAL. Long-lived Instagram tokens last 60 days and never
 * renew themselves, so an unattended publisher stops working about two months
 * after setup — and it stops the quiet way: the alarm fires, Graph rejects the
 * token, the post is marked failed, and nobody notices because the entire point
 * of the worker is that nobody has to watch it.
 *
 * The window is one-sided: a token must be at least 24h old AND still valid to
 * be refreshed. Once it lapses there is no API recovery — it means redoing the
 * Meta dashboard flow by hand. That asymmetry is why the caller refreshes weekly
 * rather than near the deadline: roughly 8 attempts before anything is lost.
 */
export async function refreshAccessToken(
  accessToken: string,
  fetchImpl?: typeof fetch,
): Promise<RefreshedToken> {
  const f = fetchImpl ?? fetch;
  const res = await f(
    `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(accessToken)}`,
  );
  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    error?: { message?: string };
  };
  if (!res.ok || !json.access_token) {
    throw new GraphError(
      json.error?.message ?? `refresh failed: HTTP ${res.status}`,
      "create",
      res.status >= 500 || res.status === 429,
    );
  }
  return {
    accessToken: json.access_token,
    expiresInDays: Math.round((json.expires_in ?? 0) / 86400),
  };
}
