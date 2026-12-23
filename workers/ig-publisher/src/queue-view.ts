/**
 * Human-readable rendering of the publish queue.
 *
 * WHY THIS EXISTS. The queue lives in Durable Object storage written through the
 * KV API, and nothing outside the worker can read it: the dashboard's Data Studio
 * only queries SQL-API data (KV entries sit in a `__cf_kv` table it cannot read),
 * `wrangler` has no Durable Objects command group at all, and the DO REST API
 * exposes only a `hasStoredData` boolean. The worker's own /status is the single
 * window onto the schedule — but it returns ~8.5KB of JSON that is three quarters
 * caption text, which is not a window anyone reads.
 *
 * So this renders the same data as a table you can take in at a glance, and
 * pulls the things that have actually bitten us to the top: a pending post past
 * its slot, a post stuck in `publishing` (#106), pending posts with no alarm
 * behind them, and dry-run mode.
 *
 * Kept free of IO so the output can be asserted without a token or a network
 * call; `scripts/ig-queue.ts` does the fetching.
 */

import { publishingTooLong } from "./alert.js";
import type { ScheduledPost } from "./schedule.js";

export interface QueuePost {
  id: string;
  theme: string;
  publishAt: number;
  /** Parsed from /status JSON, so it may hold a state this view does not know. */
  state: string;
  attempts: number;
  publishingSince?: number;
  error?: string;
  caption?: string;
  videoUrl?: string;
  containerId?: string;
  mediaId?: string;
}

export interface StatusPayload {
  publishEnabled: boolean;
  tokenDaysLeft: number | null;
  tokenRotated: boolean;
  nextAlarmAt: number | null;
  posts: QueuePost[];
}

const SGT_OFFSET_HOURS = 8;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `Mon 31 Aug 08:00` in SGT. Slots are authored in SGT, so UTC would read wrong. */
export function formatSgt(epochMs: number): string {
  const d = new Date(epochMs + SGT_OFFSET_HOURS * 3600_000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${hh}:${mm}`;
}

/** Days until expiry below this warns. Tokens last 60d and never self-renew. */
const TOKEN_WARN_DAYS = 14;

/**
 * A pending post is briefly "past its slot" during a normal publish — the alarm
 * fires at the slot and the container poll takes up to a minute. Only flag past
 * that, so a healthy publish in flight does not read as broken.
 */
const OVERDUE_GRACE_MS = 30 * 60_000;

/** Keyed by the worker's own state type, so a state added there must get a mark here. */
const STATE_MARK: Record<ScheduledPost["state"], string> = {
  published: "✓",
  pending: "·",
  publishing: "»",
  failed: "✗",
};

function isKnownState(state: string): state is ScheduledPost["state"] {
  return Object.hasOwn(STATE_MARK, state);
}

export interface RenderOptions {
  /** Also print the caption and reel URL each slot will publish. */
  detail?: boolean;
  /** Restrict the detail blocks to posts whose theme or id contains this. */
  only?: string;
}

export function renderQueue(status: StatusPayload, now: number, opts: RenderOptions = {}): string {
  const out: string[] = [];
  const posts = [...status.posts].sort((a, b) => a.publishAt - b.publishAt);
  const pending = posts.filter((p) => p.state === "pending");
  const overdue = pending.filter((p) => now - p.publishAt > OVERDUE_GRACE_MS);
  const stuck = posts.filter((p) => publishingTooLong(p, now));
  const unknown = [...new Set(posts.map((p) => p.state).filter((s) => !isKnownState(s)))];

  out.push("IG publish queue");
  out.push(`  as of ${formatSgt(now)} SGT`);
  out.push("");

  // Warnings first: the point of running this is to notice trouble, and trouble
  // at the bottom of a table gets scrolled past.
  const warnings: string[] = [];
  if (!status.publishEnabled) {
    warnings.push(
      "⚠  DRY RUN — PUBLISH_ENABLED is not 1, so nothing will actually post.",
      "   `wrangler deploy` resets it to the wrangler.toml default; redeploy with",
      "   `--var PUBLISH_ENABLED:1`.",
    );
  }
  if (overdue.length > 0) {
    warnings.push(
      `⚠  ${overdue.length} post(s) OVERDUE — past their slot and still pending.`,
      '   Re-arm with: curl -X POST $WORKER_URL/run-due -H "Authorization: Bearer $SCHEDULE_TOKEN"',
    );
  }
  if (stuck.length > 0) {
    warnings.push(
      `⚠  ${stuck.length} post(s) STUCK in publishing — the run that started them died (#106).`,
      "   They MAY already be live: check Instagram. The next alarm marks them failed;",
      "   /run-due arms one now.",
    );
  }
  if (unknown.length > 0) {
    warnings.push(
      `⚠  Unknown post state(s): ${unknown.join(", ")} — this view does not know what they mean.`,
    );
  }
  if (pending.length > 0 && status.nextAlarmAt === null) {
    warnings.push(
      `⚠  ${pending.length} pending post(s) but NO ALARM armed — none of them will fire.`,
    );
  }
  if (status.tokenDaysLeft !== null && status.tokenDaysLeft < TOKEN_WARN_DAYS) {
    warnings.push(
      `⚠  IG token expires in ${status.tokenDaysLeft}d — rotate with`,
      "   `wrangler secret put IG_ACCESS_TOKEN`.",
    );
  }
  if (warnings.length > 0) out.push(...warnings, "");

  if (posts.length === 0) {
    out.push("  (no posts scheduled)");
  } else {
    const idW = Math.max(4, ...posts.map((p) => p.id.length));
    out.push(`    ${"slot (SGT)".padEnd(17)} ${"post".padEnd(idW)}  att  note`);
    out.push(`    ${"-".repeat(17)} ${"-".repeat(idW)}  ---  ----`);
    for (const p of posts) {
      const isOverdue = p.state === "pending" && now - p.publishAt > OVERDUE_GRACE_MS;
      const mark = isKnownState(p.state) ? STATE_MARK[p.state] : null;
      const note = [
        isOverdue ? "OVERDUE" : "",
        publishingTooLong(p, now) ? "STUCK publishing" : "",
        p.state === "failed" ? "FAILED" : "",
        mark ? "" : `unknown state "${p.state}"`,
        p.error ?? "",
      ]
        .filter(Boolean)
        .join(" — ");
      out.push(
        `  ${mark ?? "!"} ${formatSgt(p.publishAt).padEnd(17)} ` +
          `${p.id.padEnd(idW)}  ${String(p.attempts).padStart(3)}  ${note}`.trimEnd(),
      );
    }
  }

  out.push("");
  const counts = posts.reduce<Record<string, number>>((acc, p) => {
    acc[p.state] = (acc[p.state] ?? 0) + 1;
    return acc;
  }, {});
  const tally = Object.entries(counts)
    .map(([s, n]) => `${n} ${s}`)
    .join(", ");
  out.push(`  ${posts.length} post(s)${tally ? `: ${tally}` : ""}`);
  out.push(
    `  next alarm: ${
      status.nextAlarmAt === null ? "none armed" : `${formatSgt(status.nextAlarmAt)} SGT`
    }`,
  );
  out.push(
    `  token: ${
      status.tokenDaysLeft === null
        ? "expiry unknown"
        : `${status.tokenDaysLeft}d left${status.tokenRotated ? "" : " (never rotated)"}`
    }`,
  );
  if (!status.publishEnabled) out.push("  publishing: DRY RUN");

  if (opts.detail) out.push(...renderDetail(posts, opts.only));

  return out.join("\n");
}

/** Indent a caption's own line breaks so the block stays visually contained. */
function indent(text: string, pad: string): string[] {
  return text.split("\n").map((line) => (line.length > 0 ? pad + line : ""));
}

/**
 * What each slot will actually publish: the caption and the reel.
 *
 * Worth seeing BEFORE the slot — once it posts, a wrong caption is public. The
 * queue is also the only copy that matters: the local `caption.md` can be edited
 * after scheduling without changing what the worker holds, so this is the real
 * answer to "what goes out on Tuesday".
 */
function renderDetail(posts: QueuePost[], only?: string): string[] {
  const needle = only?.toLowerCase();
  const shown = needle
    ? posts.filter(
        (p) => p.theme.toLowerCase().includes(needle) || p.id.toLowerCase().includes(needle),
      )
    : posts;

  const out = ["", "─".repeat(72), "Content per slot"];
  if (shown.length === 0) {
    out.push("", `  (no posts match "${only}")`);
    return out;
  }

  for (const p of shown) {
    out.push("", `▸ ${formatSgt(p.publishAt)} SGT — ${p.id}  [${p.state}]`);
    out.push(`  reel: ${p.videoUrl ?? "⚠ none stored"}`);
    out.push("");
    if (p.caption) {
      out.push(...indent(p.caption, "  "));
    } else {
      // A pending post with no caption would publish an empty one.
      out.push(
        `  ⚠ no caption stored${p.state === "pending" ? " — this slot would post blank" : ""}`,
      );
    }
  }
  return out;
}
