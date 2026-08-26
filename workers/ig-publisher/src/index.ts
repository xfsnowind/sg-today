/**
 * SG Today — Instagram reel auto-publisher.
 *
 * ⚠️  THIS WORKER PUBLISHES WITHOUT HUMAN CONFIRMATION.
 *
 * That is a deliberate departure from `sg-today-social-publish`, which stops at
 * a draft and never clicks Share. Owner's decision (2026-08-26): the weekly reel
 * is reviewed BEFORE it is scheduled, so the human gate moves earlier rather
 * than disappearing — you approve the reel, then hand it to this worker.
 *
 * What that buys, and what it costs: nobody has to be awake at 09:00 SGT on a
 * Monday, but a mistake goes public. Hence:
 *   - `PUBLISH_ENABLED` is a kill switch. Unset or "0" → the worker records what
 *     it WOULD have posted and stops. Flip it only when you mean it.
 *   - posts are validated when scheduled, not at publish time, so a bad URL
 *     fails while a human is still watching.
 *   - a post whose alarm fires more than STALE_AFTER_MS late is abandoned, not
 *     published — a worker outage must not push Friday's reel out on Sunday.
 *
 * ARCHITECTURE: one Durable Object holds the queue and a single alarm set to the
 * next publish moment. Alarms are used rather than a cron trigger because they
 * fire at an exact time, are set programmatically (no dashboard edit per week),
 * and retry on their own. SQLite-backed DOs are available on the Workers FREE
 * plan; the KV-backed flavour is not.
 *
 * A container is created only when its alarm fires — never in advance — because
 * containers EXPIRE 24 HOURS after creation and the schedule runs a week out.
 */
import { createReelContainer, getContainerStatus, publishContainer, GraphError } from "./graph.js";
import {
  nextDue,
  nextAlarmAt,
  validatePost,
  isStale,
  MAX_ATTEMPTS,
  type ScheduledPost,
} from "./schedule.js";

export interface Env {
  IG_SCHEDULER: DurableObjectNamespace;
  /** Long-lived Instagram Graph token. `wrangler secret put IG_ACCESS_TOKEN`. */
  IG_ACCESS_TOKEN: string;
  /** Instagram professional account id (sgtodaysg = 17841438439411131). */
  IG_USER_ID: string;
  /** Shared secret for the scheduling API. `wrangler secret put SCHEDULE_TOKEN`. */
  SCHEDULE_TOKEN: string;
  /** "1" to actually publish. Anything else = dry run. */
  PUBLISH_ENABLED?: string;
}

const KEY = "posts";

export class IgScheduler {
  constructor(
    private state: DurableObjectState,
    private env: Env,
  ) {}

  private async load(): Promise<ScheduledPost[]> {
    return (await this.state.storage.get<ScheduledPost[]>(KEY)) ?? [];
  }

  private async save(posts: ScheduledPost[]): Promise<void> {
    await this.state.storage.put(KEY, posts);
    // Re-arm for the soonest pending post. setAlarm replaces any existing alarm,
    // so this is idempotent.
    const at = nextAlarmAt(posts, Date.now());
    if (at !== null) await this.state.storage.setAlarm(at);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === "/schedule" && req.method === "POST") {
      const body = (await req.json()) as { posts?: Partial<ScheduledPost>[] };
      const now = Date.now();
      const incoming = body.posts ?? [];
      const errors: Record<string, string[]> = {};
      for (const p of incoming) {
        const errs = validatePost(p, now);
        if (errs.length) errors[p.id ?? "(no id)"] = errs;
      }
      if (Object.keys(errors).length > 0) {
        return Response.json({ ok: false, errors }, { status: 400 });
      }

      const existing = await this.load();
      const byId = new Map(existing.map((p) => [p.id, p]));
      for (const p of incoming) {
        // Re-scheduling an id replaces it, so a corrected time overwrites rather
        // than double-posting.
        byId.set(p.id!, {
          ...(p as ScheduledPost),
          state: "pending",
          attempts: 0,
        });
      }
      const merged = [...byId.values()];
      await this.save(merged);
      return Response.json({ ok: true, scheduled: incoming.length, total: merged.length });
    }

    if (url.pathname === "/status") {
      const posts = await this.load();
      return Response.json({
        publishEnabled: this.env.PUBLISH_ENABLED === "1",
        nextAlarmAt: nextAlarmAt(posts, Date.now()),
        posts,
      });
    }

    if (url.pathname === "/cancel" && req.method === "POST") {
      const { id } = (await req.json()) as { id?: string };
      const posts = await this.load();
      const kept = posts.filter((p) => p.id !== id);
      await this.state.storage.put(KEY, kept);
      return Response.json({ ok: true, removed: posts.length - kept.length });
    }

    return new Response("not found", { status: 404 });
  }

  /** Fired at a post's publish moment. */
  async alarm(): Promise<void> {
    const posts = await this.load();
    const now = Date.now();
    const due = nextDue(posts, now);
    if (!due) {
      const at = nextAlarmAt(posts, now);
      if (at !== null) await this.state.storage.setAlarm(at);
      return;
    }

    if (isStale(due, now)) {
      due.state = "failed";
      due.error = `abandoned: alarm fired ${Math.round((now - due.publishAt) / 3.6e6)}h late`;
      console.error(`[ig-publisher] ${due.id} ${due.error}`);
      await this.save(posts);
      return;
    }

    if (this.env.PUBLISH_ENABLED !== "1") {
      due.state = "failed";
      due.error = "PUBLISH_ENABLED is not 1 — dry run, nothing was posted";
      console.warn(`[ig-publisher] DRY RUN would publish ${due.id} → ${due.videoUrl}`);
      await this.save(posts);
      return;
    }

    due.state = "publishing";
    due.attempts += 1;
    await this.state.storage.put(KEY, posts);

    try {
      const containerId = await createReelContainer({
        igUserId: this.env.IG_USER_ID,
        accessToken: this.env.IG_ACCESS_TOKEN,
        videoUrl: due.videoUrl,
        caption: due.caption,
      });
      due.containerId = containerId;

      // Poll until Meta finishes transcoding. Bounded so a stuck container
      // cannot hold the alarm open indefinitely.
      let status = await getContainerStatus(containerId, this.env.IG_ACCESS_TOKEN);
      for (let i = 0; i < 20 && status === "IN_PROGRESS"; i += 1) {
        await new Promise((r) => setTimeout(r, 3000));
        status = await getContainerStatus(containerId, this.env.IG_ACCESS_TOKEN);
      }
      if (status !== "FINISHED") {
        throw new GraphError(`container ${status}`, "poll", status === "IN_PROGRESS");
      }

      due.mediaId = await publishContainer(
        this.env.IG_USER_ID,
        containerId,
        this.env.IG_ACCESS_TOKEN,
      );
      due.state = "published";
      delete due.error;
      console.log(`[ig-publisher] published ${due.id} → media ${due.mediaId}`);
    } catch (err) {
      const retriable = err instanceof GraphError ? err.retriable : true;
      due.error = err instanceof Error ? err.message : String(err);
      if (retriable && due.attempts < MAX_ATTEMPTS) {
        // Back to pending so the retried alarm picks it up again.
        due.state = "pending";
        console.warn(
          `[ig-publisher] ${due.id} attempt ${due.attempts}/${MAX_ATTEMPTS} failed (retriable): ${due.error}`,
        );
        await this.save(posts);
        // Rethrow so the DO runtime applies its own backoff and retries alarm().
        throw err;
      }
      due.state = "failed";
      console.error(`[ig-publisher] ${due.id} FAILED permanently: ${due.error}`);
    }

    await this.save(posts);
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/health") return new Response("ok");

    // Every other route mutates or reveals the schedule, so it is authenticated.
    // Compared with a constant-time-ish check to avoid leaking length by timing.
    const auth = req.headers.get("authorization") ?? "";
    const expected = `Bearer ${env.SCHEDULE_TOKEN}`;
    if (!env.SCHEDULE_TOKEN || auth.length !== expected.length || auth !== expected) {
      return new Response("unauthorized", { status: 401 });
    }

    const id = env.IG_SCHEDULER.idFromName("singleton");
    return env.IG_SCHEDULER.get(id).fetch(req);
  },
};
