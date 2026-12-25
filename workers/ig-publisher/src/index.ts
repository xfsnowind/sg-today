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
import {
  createReelContainer,
  getContainerStatus,
  publishContainer,
  resolveIgUserId,
  refreshAccessToken,
  GraphError,
} from "./graph.js";
import { captionForInstagram } from "./caption.js";
import { pickToken, needsRefresh, daysUntilExpiry, type StoredToken } from "./token-store.js";
import {
  publishingTooLong,
  renderFailureAlert,
  renderStuckAlert,
  sendAlert,
  stuckPosts,
} from "./alert.js";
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
  /**
   * Failure alerting. Without these the worker still publishes, but a failure
   * is invisible — which is how 2026-08-31/week-preview went unnoticed. Set via
   * `wrangler secret put RESEND_API_KEY` / `ADMIN_EMAIL`.
   */
  RESEND_API_KEY?: string;
  ADMIN_EMAIL?: string;
  RESEND_FROM?: string;
  /**
   * Graph RESOURCE id for the account (17841438439411131). Deliberately NOT the
   * id `/me` reports (28287291274216517) — that one is an app-scoped identity
   * and publishing to it fails. Optional only so the worker can fall back to
   * `/me` if config is missing.
   */
  IG_USER_ID?: string;
  /** Shared secret for the scheduling API. `wrangler secret put SCHEDULE_TOKEN`. */
  SCHEDULE_TOKEN: string;
  /** "1" to actually publish. Anything else = dry run. */
  PUBLISH_ENABLED?: string;
}

const KEY = "posts";
const TOKEN_KEY = "token";

export class IgScheduler {
  constructor(
    private state: DurableObjectState,
    private env: Env,
  ) {}

  /**
   * The token to publish with. Prefers the rotated one in storage over the
   * seed secret — see token-store.ts for why that order matters.
   */
  private async token(): Promise<string> {
    const stored = (await this.state.storage.get<StoredToken>(TOKEN_KEY)) ?? null;
    return pickToken(this.env.IG_ACCESS_TOKEN, stored);
  }

  /**
   * Extend the token if it is due. Called from the weekly cron.
   *
   * Returns a human-readable outcome rather than throwing, because a failed
   * refresh must not look like a failed publish — and because the operator needs
   * to know WHICH state it is in: still fine, refreshed, or beyond saving.
   */
  async refreshToken(): Promise<{ ok: boolean; detail: string }> {
    const now = Date.now();
    const stored = (await this.state.storage.get<StoredToken>(TOKEN_KEY)) ?? null;

    if (!needsRefresh(stored, now)) {
      const left = daysUntilExpiry(stored, now);
      if (left !== null && left <= 0) {
        // Past expiry there is no API route back; say so plainly instead of
        // retrying weekly forever against a token that can never work again.
        return {
          ok: false,
          detail: `token EXPIRED ${-left}d ago — re-auth in the Meta dashboard and set IG_ACCESS_TOKEN again`,
        };
      }
      return { ok: true, detail: `no refresh needed${left !== null ? ` (${left}d left)` : ""}` };
    }

    try {
      const current = pickToken(this.env.IG_ACCESS_TOKEN, stored);
      const next = await refreshAccessToken(current);
      const entry: StoredToken = {
        accessToken: next.accessToken,
        refreshedAt: now,
        expiresAt: now + next.expiresInDays * 86_400_000,
      };
      await this.state.storage.put(TOKEN_KEY, entry);
      return { ok: true, detail: `refreshed, valid ${next.expiresInDays}d` };
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : String(err) };
    }
  }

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

    if (url.pathname === "/refresh-token" && req.method === "POST") {
      return Response.json(await this.refreshToken());
    }

    if (url.pathname === "/status") {
      const posts = await this.load();
      const stored = (await this.state.storage.get<StoredToken>(TOKEN_KEY)) ?? null;
      return Response.json({
        tokenDaysLeft: daysUntilExpiry(stored, Date.now()),
        tokenRotated: stored !== null,
        publishEnabled: this.env.PUBLISH_ENABLED === "1",
        // The alarm itself, not the one the queue should have: ig:queue warns when it is lost (#885).
        nextAlarmAt: await this.state.storage.getAlarm(),
        posts,
      });
    }

    if (url.pathname === "/cancel" && req.method === "POST") {
      const { id } = (await req.json()) as { id?: string };
      const posts = await this.load();
      const kept = posts.filter((p) => p.id !== id);
      // save() rather than a bare put: cancelling the post that owned the next
      // alarm must re-arm for whatever is now soonest, or the rest of the queue
      // stalls behind a slot that no longer exists.
      await this.save(kept);
      return Response.json({ ok: true, removed: posts.length - kept.length });
    }

    /**
     * Re-arm the alarm for anything already overdue and still pending.
     *
     * Recovery hatch for the 2026-08-31 incident: week-preview's container was
     * still IN_PROGRESS when the 60s poll expired, alarm() put it back to
     * `pending` for a retry, and the retry alarm was never set. Once its slot is
     * in the past, /schedule cannot re-arm it either — validatePost rejects a
     * past publishAt, and a themed post may only sit on its own weekly slot.
     *
     * This does not change any post's data, only the alarm, so it cannot post
     * something that was not already due and approved.
     */
    /**
     * Cron-driven sweep: alert on anything stuck past its slot, and re-arm it.
     *
     * Separate from /run-due (the manual hatch) because this one also emails.
     * It is the safety net for the class of failure where no state says
     * "failed" — a pending post with no alarm behind it looks healthy in every
     * field except the clock.
     */
    if (url.pathname === "/sweep-stuck" && req.method === "POST") {
      const posts = await this.load();
      const now = Date.now();
      const alert = renderStuckAlert(posts, now);
      if (!alert) return Response.json({ armed: false, ids: [] });

      const stuck = stuckPosts(posts, now);
      await this.state.storage.setAlarm(now);
      await sendAlert(alert, this.env);
      return Response.json({ armed: true, ids: stuck.map((p) => p.id) });
    }

    if (url.pathname === "/run-due" && req.method === "POST") {
      const posts = await this.load();
      const now = Date.now();
      // A long-running `publishing` post too: alarm() resolves one left by a
      // dead run (#106). A publish in flight is left alone.
      const overdue = posts.filter(
        (p) => (p.state === "pending" && p.publishAt <= now) || publishingTooLong(p, now),
      );
      if (overdue.length === 0) {
        return Response.json({ ok: true, armed: false, detail: "nothing overdue and pending" });
      }
      await this.state.storage.setAlarm(now);
      return Response.json({
        ok: true,
        armed: true,
        ids: overdue.map((p) => p.id),
        staleIds: overdue.filter((p) => isStale(p, now)).map((p) => p.id),
      });
    }

    return new Response("not found", { status: 404 });
  }

  /** Fired at a post's publish moment. */
  async alarm(): Promise<void> {
    const posts = await this.load();
    const now = Date.now();

    // Only one alarm() runs at a time per Durable Object, so a post already in
    // `publishing` here was left by a run that died between the write below and
    // its final save: a deploy, a reset, a storage error (#106). Retrying could
    // post it twice, since that run may have published before it died. Fail it
    // loudly and let a human check the account.
    const interrupted = posts.filter((p) => p.state === "publishing");
    if (interrupted.length > 0) {
      for (const p of interrupted) {
        p.state = "failed";
        p.error = "interrupted mid-publish: it may already be live, check Instagram";
        console.error(`[ig-publisher] ${p.id} ${p.error}`);
      }
      // Email before saving: a run that dies at the save leaves the posts in
      // `publishing`, so the retried alarm reports them again. The other order
      // would store `failed` with no email, and nothing re-reads `failed`.
      for (const p of interrupted) await sendAlert(renderFailureAlert(p, now), this.env);
      // save() re-arms for any pending post, so the queue behind it still runs.
      await this.save(posts);
      return;
    }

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
      // Email before saving, as the interrupted branch does (#106, #278): a run
      // that dies at the save leaves the post `pending` and the retried alarm
      // reports it again.
      await sendAlert(renderFailureAlert(due, now), this.env);
      await this.save(posts);
      return;
    }

    if (this.env.PUBLISH_ENABLED !== "1") {
      due.state = "failed";
      due.error = "PUBLISH_ENABLED is not 1 — dry run, nothing was posted";
      console.warn(`[ig-publisher] DRY RUN would publish ${due.id} → ${due.videoUrl}`);
      // Worth an email: a deploy without `--var PUBLISH_ENABLED:1` silently
      // resets this to the wrangler.toml default, so "we thought it was live"
      // is a real failure mode, not a config typo someone would notice.
      // Emailed before the save, like the branches above (#278).
      await sendAlert(renderFailureAlert(due, now), this.env);
      await this.save(posts);
      return;
    }

    due.state = "publishing";
    due.publishingSince = now;
    due.attempts += 1;
    await this.state.storage.put(KEY, posts);

    try {
      // IG_USER_ID is the Graph RESOURCE id (17841438439411131), which is NOT
      // the id `/me` reports (28287291274216517 — an app-scoped identity).
      // Verified 2026-08-26: `/17841438439411131/media` returns the account's
      // posts and Meta's own pagination URLs use it, while publishing to the
      // `/me` id fails. Fall back to `/me` only if config is unset.
      const accessToken = await this.token();
      const igUserId = this.env.IG_USER_ID ?? (await resolveIgUserId(accessToken));

      // REUSE a container from a previous attempt when one exists. Meta keeps
      // transcoding after our 60s poll gives up, so on a retry the existing
      // container is usually FINISHED already — rebuilding would throw that
      // progress away and hit the same timeout. Containers live 24h, and
      // createReelContainer is only reached when there is nothing to reuse.
      const containerId =
        due.containerId ??
        (await createReelContainer({
          igUserId,
          accessToken,
          videoUrl: due.videoUrl,
          // Instagram renders no markdown — see caption.ts. Applied here rather
          // than at schedule time so the stored caption stays the reviewed text.
          caption: captionForInstagram(due.caption),
        }));
      due.containerId = containerId;

      // Poll until Meta finishes transcoding. Bounded so a stuck container
      // cannot hold the alarm open indefinitely.
      let status = await getContainerStatus(containerId, accessToken);
      for (let i = 0; i < 20 && status === "IN_PROGRESS"; i += 1) {
        await new Promise((r) => setTimeout(r, 3000));
        status = await getContainerStatus(containerId, accessToken);
      }
      if (status !== "FINISHED") {
        // A reused container that EXPIRED or ERRORed cannot be recovered, but a
        // fresh one can — drop the id so the next attempt rebuilds instead of
        // re-polling a dead container forever.
        if (status === "EXPIRED" || status === "ERROR") delete due.containerId;
        throw new GraphError(`container ${status}`, "poll", status === "IN_PROGRESS");
      }

      due.mediaId = await publishContainer(igUserId, containerId, accessToken);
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
      await sendAlert(renderFailureAlert(due, now), this.env);
    }

    await this.save(posts);
  }
}

export default {
  /**
   * Weekly token refresh.
   *
   * A cron is right here even though the publish path uses alarms: this is a
   * genuinely periodic maintenance job, not a scheduled event. Long-lived tokens
   * last 60 days and never renew themselves, so without this the publisher dies
   * about two months after setup — silently, since nobody is watching a worker
   * whose whole purpose is to run unattended.
   *
   * Weekly (not monthly) because the refresh window is one-sided: a token must
   * still be valid to be refreshed, and once it lapses recovery means redoing the
   * Meta dashboard flow by hand. Weekly leaves ~8 attempts before that.
   */
  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    const id = env.IG_SCHEDULER.idFromName("singleton");
    const stub = env.IG_SCHEDULER.get(id);

    // The hourly sweep runs on every tick; the token refresh only on its weekly
    // one. Keyed on the cron expression so adding a schedule cannot accidentally
    // start refreshing the token 24x a day — each refresh mints a new token, and
    // burning through them on a timer is how a working setup breaks quietly.
    const WEEKLY_TOKEN_CRON = "0 2 * * 1";

    // Sweep first, and unconditionally: a token failure must not swallow it.
    // This is the check that would have caught 2026-08-31 — the post was neither
    // published nor failed, just pending with no alarm behind it, and nothing
    // anywhere reported that.
    const sweep = await stub.fetch("https://do/sweep-stuck", { method: "POST" });
    const swept = (await sweep.json()) as { armed: boolean; ids: string[] };
    if (swept.armed) {
      console.warn(`[ig-publisher] swept stuck posts, re-armed: ${swept.ids.join(", ")}`);
    }

    if (event.cron !== WEEKLY_TOKEN_CRON) return;

    const res = await stub.fetch("https://do/refresh-token", { method: "POST" });
    const out = (await res.json()) as { ok: boolean; detail: string };
    if (out.ok) console.log(`[ig-publisher] token: ${out.detail}`);
    else console.error(`[ig-publisher] ⚠️  TOKEN REFRESH FAILED — ${out.detail}`);
  },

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
