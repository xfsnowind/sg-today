/**
 * Rendering for `pnpm ig:queue`.
 *
 * The queue lives in Durable Object KV storage, which no Cloudflare surface can
 * read — not the dashboard (Data Studio only reads SQL-API data, and KV entries
 * sit in an unreadable `__cf_kv` table), not wrangler, not the REST API. So the
 * worker's own /status is the only window onto it, and 8.5KB of JSON dominated by
 * captions is not a window anyone can read. This renders it as a table.
 *
 * Formatting is separated from fetching so the interesting part — what a human
 * sees, and whether a stuck post is obvious at a glance — is testable without a
 * network call or a token.
 */
import { describe, expect, it } from "vitest";
import {
  renderQueue,
  type StatusPayload,
} from "../../../../workers/ig-publisher/src/queue-view.js";

// Mon 2026-08-31 08:00 SGT
const SLOT = 1_788_134_400_000;
const HOUR = 3_600_000;

function payload(over: Partial<StatusPayload> = {}): StatusPayload {
  return {
    publishEnabled: true,
    tokenDaysLeft: 42,
    tokenRotated: true,
    nextAlarmAt: SLOT,
    posts: [
      {
        id: "2026-08-31/week-preview",
        theme: "week-preview",
        publishAt: SLOT,
        state: "pending",
        attempts: 0,
      },
    ],
    ...over,
  };
}

describe("renderQueue", () => {
  it("shows each post's slot in SGT, not UTC or epoch millis", () => {
    // A raw epoch is unreadable and UTC is off by 8h from every slot we schedule,
    // so either would make the table useless for spotting a wrong time.
    const out = renderQueue(payload(), SLOT);
    expect(out).toContain("Mon 31 Aug 08:00");
    expect(out).not.toContain(String(SLOT));
  });

  it("lists posts in slot order regardless of storage order", () => {
    // Storage order is append order, so a re-scheduled post lands out of
    // sequence and the reader cannot follow the week.
    const out = renderQueue(
      payload({
        posts: [
          {
            id: "b/tech",
            theme: "tech",
            publishAt: SLOT + 48 * HOUR,
            state: "pending",
            attempts: 0,
          },
          {
            id: "a/week-preview",
            theme: "week-preview",
            publishAt: SLOT,
            state: "pending",
            attempts: 0,
          },
        ],
      }),
      SLOT,
    );
    expect(out.indexOf("a/week-preview")).toBeLessThan(out.indexOf("b/tech"));
  });

  it("omits the caption from the table", () => {
    // Captions are ~740 chars each; including them is what makes raw /status
    // unreadable in the first place.
    const out = renderQueue(
      payload({
        posts: [
          {
            id: "x/tech",
            theme: "tech",
            publishAt: SLOT,
            state: "pending",
            attempts: 0,
            caption: "SUPER LONG CAPTION TEXT ".repeat(30),
          },
        ],
      }),
      SLOT,
    );
    expect(out).not.toContain("SUPER LONG CAPTION");
  });

  it("flags a pending post already past its slot", () => {
    // The 2026-08-31 shape. `pending` alone reads as healthy, so the row has to
    // say otherwise — this is the whole reason to look at the queue.
    const out = renderQueue(payload(), SLOT + 3 * HOUR);
    expect(out).toMatch(/OVERDUE/);
  });

  it("does not flag a pending post whose slot is still ahead", () => {
    expect(renderQueue(payload(), SLOT - HOUR)).not.toMatch(/OVERDUE/);
  });

  it("does not flag a published post whose slot has passed", () => {
    const out = renderQueue(
      payload({ posts: [{ ...payload().posts[0], state: "published", attempts: 1 }] }),
      SLOT + 100 * HOUR,
    );
    expect(out).not.toMatch(/OVERDUE/);
  });

  it("surfaces the next alarm in SGT, and says plainly when none is armed", () => {
    expect(renderQueue(payload(), SLOT - HOUR)).toContain("Mon 31 Aug 08:00");
    // Pending posts with no alarm behind them is exactly the silent failure, so
    // it must not render as blank or `null`.
    const none = renderQueue(payload({ nextAlarmAt: null }), SLOT - HOUR);
    expect(none).toMatch(/none armed/i);
  });

  it("warns when pending posts exist but no alarm is armed", () => {
    const out = renderQueue(payload({ nextAlarmAt: null }), SLOT - HOUR);
    expect(out).toMatch(/⚠|WARNING/);
  });

  it("stays quiet about the alarm when nothing is pending", () => {
    // Every post published and no alarm is the correct resting state, not a fault.
    const out = renderQueue(
      payload({
        nextAlarmAt: null,
        posts: [{ ...payload().posts[0], state: "published", attempts: 1 }],
      }),
      SLOT + HOUR,
    );
    expect(out).not.toMatch(/⚠|WARNING/);
  });

  it("shows dry-run mode prominently, since it silently publishes nothing", () => {
    // `wrangler deploy` resets PUBLISH_ENABLED to "0"; a queue that looks armed
    // while dry-run is on is a trap we have already hit once.
    expect(renderQueue(payload({ publishEnabled: false }), SLOT - HOUR)).toMatch(/DRY RUN/i);
  });

  it("warns when the token is close to expiring", () => {
    // Tokens last 60 days and never renew themselves; finding out at the slot is
    // too late.
    expect(renderQueue(payload({ tokenDaysLeft: 5 }), SLOT - HOUR)).toMatch(/⚠|WARNING/);
    expect(renderQueue(payload({ tokenDaysLeft: 42 }), SLOT - HOUR)).not.toMatch(/token.*⚠/i);
  });

  it("renders an empty queue without crashing", () => {
    const out = renderQueue(payload({ posts: [], nextAlarmAt: null }), SLOT);
    expect(out).toMatch(/no posts/i);
  });

  it("shows the error on a failed post so the cause is visible in the table", () => {
    const out = renderQueue(
      payload({
        posts: [
          {
            id: "x/tech",
            theme: "tech",
            publishAt: SLOT,
            state: "failed",
            attempts: 6,
            error: "container EXPIRED",
          },
        ],
      }),
      SLOT + HOUR,
    );
    expect(out).toContain("container EXPIRED");
  });
});
