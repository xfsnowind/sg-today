/**
 * Failure alerts for the IG auto-publisher.
 *
 * WHY THE WORKER SENDS ITS OWN EMAIL. This worker's entire purpose is to run
 * unattended, which means nobody is watching it. When 2026-08-31/week-preview
 * failed to publish, the only trace was a `pending` row in `/status` that no
 * other system reads — the miss was noticed by a human wondering why the post
 * never appeared. A publisher that fails silently is worse than one that does
 * not run, because the schedule still looks armed.
 *
 * The digest email would only surface this once a day and only if the scraper
 * ran; alerting from here is minutes-fresh and independent of that pipeline.
 *
 * Formatting is split from sending so the message body can be asserted without
 * a network call — the send path is a thin fetch, the interesting logic is what
 * the message says and when it is worth sending at all.
 */

export interface AlertPost {
  id: string;
  theme: string;
  publishAt: number;
  state: string;
  attempts: number;
  publishingSince?: number;
  error?: string;
}

/** Rendered alert, or null when there is nothing worth emailing about. */
export interface Alert {
  subject: string;
  body: string;
}

const SGT_OFFSET_HOURS = 8;

/** `Mon 31 Aug 08:00` in SGT. Workers have no tz database, so offset by hand. */
export function formatSgt(epochMs: number): string {
  const d = new Date(epochMs + SGT_OFFSET_HOURS * 3600_000);
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${days[d.getUTCDay()]} ${d.getUTCDate()} ${months[d.getUTCMonth()]} ${hh}:${mm}`;
}

/**
 * Build the alert for a permanently failed post.
 *
 * `failed` is the only state worth waking someone for: a retriable error returns
 * the post to `pending` and the alarm tries again, so emailing on those would
 * cry wolf up to six times per post.
 */
export function renderFailureAlert(post: AlertPost, now: number): Alert {
  const lateHours = (now - post.publishAt) / 3600_000;
  const lines = [
    `The Instagram auto-publisher gave up on a post. It will NOT go out.`,
    ``,
    `  post     ${post.id}`,
    `  theme    ${post.theme}`,
    `  slot     ${formatSgt(post.publishAt)} SGT`,
    `  now      ${formatSgt(now)} SGT (${lateHours.toFixed(1)}h after the slot)`,
    `  attempts ${post.attempts}`,
    `  error    ${post.error ?? "(none recorded)"}`,
    ``,
    `What to check:`,
    ``,
    `  - "abandoned: alarm fired Nh late" — the slot passed by more than the`,
    `    staleness ceiling. Re-generate for a fresh slot; do not re-arm this one.`,
    `  - "container EXPIRED" — the Graph container outlived its 24h. Re-schedule.`,
    `  - "interrupted mid-publish" — the alarm died after it started publishing.`,
    `    The post MAY be live: check the account before re-scheduling it.`,
    `  - "Invalid OAuth token" — rotate IG_ACCESS_TOKEN via wrangler secret put.`,
    `  - "PUBLISH_ENABLED is not 1" — the worker is in dry-run. Note that`,
    `    \`wrangler deploy\` resets this to the wrangler.toml default ("0"), so a`,
    `    deploy without \`--var PUBLISH_ENABLED:1\` silently disables publishing.`,
    ``,
    `Queue state:  GET  /status   (Authorization: Bearer $SCHEDULE_TOKEN)`,
    `Retry a post overdue but still pending:  POST /run-due`,
  ];
  return {
    subject: `⚠️ SG Today IG publisher FAILED — ${post.theme} (${post.id})`,
    body: lines.join("\n"),
  };
}

/**
 * How long a post may sit overdue before it counts as stuck. A healthy publish
 * holds `publishing` for about a minute (the container poll), so this is noise
 * suppression, not a deadline.
 */
export const STUCK_GRACE_MS = 30 * 60_000;

/**
 * A `publishing` post whose publish began more than `graceMs` ago. alarm()
 * writes `publishing` before calling the Graph API, so a run that dies before
 * its final save leaves the post there for good (#106).
 *
 * Measured from `publishingSince`, not the slot: an alarm that fires hours
 * late is still healthy for its first minute of publishing. A post stored
 * before that field existed falls back to its slot.
 */
export function publishingTooLong(p: AlertPost, now: number, graceMs = STUCK_GRACE_MS): boolean {
  return p.state === "publishing" && now - (p.publishingSince ?? p.publishAt) > graceMs;
}

/**
 * Posts that are neither published nor failed and are not advancing: pending
 * past their slot by more than `minOverdueMs` (the shape of the 2026-08-31
 * incident), or publishing for longer than that.
 */
export function stuckPosts<T extends AlertPost>(
  posts: T[],
  now: number,
  minOverdueMs = STUCK_GRACE_MS,
): T[] {
  return posts.filter(
    (p) =>
      (p.state === "pending" && now - p.publishAt > minOverdueMs) ||
      publishingTooLong(p, now, minOverdueMs),
  );
}

/** Alert for `stuckPosts`, or null when the queue is healthy. */
export function renderStuckAlert(
  posts: AlertPost[],
  now: number,
  minOverdueMs?: number,
): Alert | null {
  const stuck = stuckPosts(posts, now, minOverdueMs);
  if (stuck.length === 0) return null;

  const lines = [
    `${stuck.length} Instagram post(s) are past their slot and not published.`,
    `They have not failed — but nothing is advancing them either.`,
    ``,
  ];
  for (const p of stuck) {
    lines.push(
      `  ${p.id}`,
      `    state    ${p.state}`,
      `    slot     ${formatSgt(p.publishAt)} SGT (${((now - p.publishAt) / 3600_000).toFixed(1)}h ago)`,
      `    attempts ${p.attempts}`,
      `    error    ${p.error ?? "(none recorded)"}`,
      ``,
    );
  }
  lines.push(
    `Re-arm the alarm for everything overdue:`,
    `  POST /run-due   (Authorization: Bearer $SCHEDULE_TOKEN)`,
    ``,
    `A post stuck in "publishing" is marked failed on the next alarm, not retried:`,
    `the run that started it died, and it may already be live.`,
  );
  return {
    subject: `⚠️ SG Today IG publisher STUCK — ${stuck.length} post(s) past slot`,
    body: lines.join("\n"),
  };
}

export interface SendAlertEnv {
  RESEND_API_KEY?: string;
  ADMIN_EMAIL?: string;
  RESEND_FROM?: string;
}

/**
 * Send an alert. Never throws: an alert that fails must not take down the
 * publish path it is reporting on.
 */
export async function sendAlert(alert: Alert, env: SendAlertEnv): Promise<boolean> {
  if (!env.RESEND_API_KEY || !env.ADMIN_EMAIL) {
    // Deliberately loud in logs: a missing key means alerts are off, and that is
    // exactly the condition that let the last failure go unnoticed.
    console.error(
      "[ig-publisher] ⚠️  alert NOT sent — RESEND_API_KEY or ADMIN_EMAIL unset",
      alert.subject,
    );
    return false;
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
      },
      body: JSON.stringify({
        from: env.RESEND_FROM ?? "SG Today <onboarding@resend.dev>",
        to: env.ADMIN_EMAIL,
        subject: alert.subject,
        text: alert.body,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error(`[ig-publisher] alert send failed: HTTP ${res.status}`);
      return false;
    }
    console.log(`[ig-publisher] alert sent: ${alert.subject}`);
    return true;
  } catch (err) {
    console.error(
      `[ig-publisher] alert send threw: ${err instanceof Error ? err.message : String(err)}`,
    );
    return false;
  }
}
