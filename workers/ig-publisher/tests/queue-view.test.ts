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
import { renderQueue, type StatusPayload } from "../src/queue-view.js";
import type { ScheduledPost } from "../src/schedule.js";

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

  it("changes the day at SGT midnight, 16:00 UTC", () => {
    const at = (iso: string) => renderQueue(payload({ posts: [] }), Date.parse(iso)).split("\n")[1];
    expect(at("2026-08-31T15:59:59Z")).toBe("  as of Mon 31 Aug 23:59 SGT");
    expect(at("2026-08-31T16:00:00Z")).toBe("  as of Tue 1 Sep 00:00 SGT");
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

  // An alarm that runs is no longer armed, and alarm() arms the next one when it
  // is done: for that minute the rest of the queue has none, and is healthy.
  it("stays quiet about the alarm while a post is being published", () => {
    const during = (publishingSince: number) =>
      renderQueue(
        payload({
          nextAlarmAt: null,
          posts: [
            { ...payload().posts[0], id: "a", state: "publishing", publishingSince },
            { ...payload().posts[0], id: "b", state: "pending", publishAt: SLOT + 24 * HOUR },
          ],
        }),
        SLOT + HOUR,
      );
    expect(during(SLOT + HOUR - 60_000)).not.toContain("NO ALARM");
    // That run died: nothing will arm the next one.
    expect(during(SLOT)).toContain("NO ALARM");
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

  describe("renderQueue detail mode", () => {
    const withContent = payload({
      posts: [
        {
          id: "2026-09-01/tech",
          theme: "tech",
          publishAt: SLOT + 24 * HOUR,
          state: "pending",
          attempts: 0,
          caption: "Six tech things worth your evenings.\n\n#SGToday #TechSG",
          videoUrl: "https://cdn.sgtoday.sg/2026-09-01/instagram/tech/reel-2026-09-01.mp4",
        },
        {
          id: "2026-09-02/family",
          theme: "family",
          publishAt: SLOT + 48 * HOUR,
          state: "pending",
          attempts: 0,
          caption: "Family picks for the week.",
          videoUrl: "https://cdn.sgtoday.sg/2026-09-02/instagram/family/reel.mp4",
        },
      ],
    });

    it("prints the caption that each slot will actually post", () => {
      // The whole point: knowing WHAT goes out on Tuesday, not just that
      // something does.
      const out = renderQueue(withContent, SLOT, { detail: true });
      expect(out).toContain("Six tech things worth your evenings.");
      expect(out).toContain("#SGToday #TechSG");
    });

    it("prints the reel URL, since that is the other half of what gets posted", () => {
      const out = renderQueue(withContent, SLOT, { detail: true });
      expect(out).toContain("reel-2026-09-01.mp4");
    });

    it("keeps the summary table as well, so the overview is not lost", () => {
      const out = renderQueue(withContent, SLOT, { detail: true });
      expect(out).toContain("slot (SGT)");
      expect(out).toContain("next alarm:");
    });

    it("groups content under each slot in slot order", () => {
      const out = renderQueue(withContent, SLOT, { detail: true });
      expect(out.indexOf("Six tech things")).toBeLessThan(out.indexOf("Family picks"));
    });

    it("labels each block with its slot time and theme", () => {
      const out = renderQueue(withContent, SLOT, { detail: true });
      expect(out).toContain("Tue 1 Sep 08:00");
      expect(out).toContain("2026-09-01/tech");
    });

    it("filters to one theme when asked, so a single slot can be checked", () => {
      const out = renderQueue(withContent, SLOT, { detail: true, only: "tech" });
      expect(out).toContain("Six tech things");
      expect(out).not.toContain("Family picks");
    });

    it("matches the filter against the id too, not just the theme", () => {
      const out = renderQueue(withContent, SLOT, { detail: true, only: "2026-09-02" });
      expect(out).toContain("Family picks");
      expect(out).not.toContain("Six tech things");
    });

    it("says so plainly when a filter matches nothing", () => {
      // Silence would read as "this slot has no caption", which is a different
      // and much more alarming thing.
      const out = renderQueue(withContent, SLOT, { detail: true, only: "nosuchtheme" });
      expect(out).toMatch(/no posts match/i);
    });

    it("flags a pending post that has no caption stored", () => {
      // A pending post with no caption would publish an empty caption. That is a
      // defect worth seeing before the slot, not after.
      const out = renderQueue(
        payload({
          posts: [
            { id: "x/tech", theme: "tech", publishAt: SLOT + HOUR, state: "pending", attempts: 0 },
          ],
        }),
        SLOT,
        { detail: true },
      );
      expect(out).toMatch(/no caption/i);
    });

    it("stays off by default, keeping the plain table compact", () => {
      const out = renderQueue(withContent, SLOT);
      expect(out).not.toContain("Six tech things");
    });
  });

  describe("renderQueue", () => {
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

  // #279: a run that dies after writing `publishing` leaves the post there for
  // good (#106). The worker's sweep counts it as stuck; this view used to show
  // it as "?" with no note and no warning.
  describe("renderQueue publishing and unknown states (#279)", () => {
    const row = (out: string, id: string) => out.split("\n").find((l) => l.includes(id)) ?? "";
    const one = (post: Partial<StatusPayload["posts"][number]>) =>
      payload({
        nextAlarmAt: null,
        posts: [
          {
            id: "x/week-preview",
            theme: "week-preview",
            publishAt: SLOT,
            state: "pending",
            attempts: 1,
            ...post,
          },
        ],
      });

    it("warns about a post stuck in publishing three hours past its slot", () => {
      const out = renderQueue(one({ state: "publishing" }), SLOT + 3 * HOUR);
      expect(out).toMatch(/⚠ .*publishing/i);
      expect(row(out, "x/week-preview")).toMatch(/STUCK/);
    });

    it("measures a stuck publish from publishingSince, as the worker's sweep does", () => {
      // The alarm fired hours late but started publishing a minute ago: healthy.
      const fresh = renderQueue(
        one({ state: "publishing", publishingSince: SLOT + 3 * HOUR - 60_000 }),
        SLOT + 3 * HOUR,
      );
      expect(fresh).not.toMatch(/⚠ /);
      expect(row(fresh, "x/week-preview")).not.toMatch(/STUCK/);

      const stuck = renderQueue(
        one({ state: "publishing", publishingSince: SLOT + HOUR }),
        SLOT + 3 * HOUR,
      );
      expect(stuck).toMatch(/⚠ .*publishing/i);
    });

    it("gives every state the worker can store its own mark, never '?'", () => {
      // Keyed by the worker's own state type: a new state there fails to compile here.
      const states: Record<ScheduledPost["state"], true> = {
        pending: true,
        publishing: true,
        published: true,
        failed: true,
      };
      for (const state of Object.keys(states)) {
        const out = renderQueue(one({ state }), SLOT - HOUR);
        expect(row(out, "x/week-preview"), state).not.toMatch(/^\s*\?/);
      }
    });

    it("prints an unknown state as itself with a warning, never '?'", () => {
      const out = renderQueue(one({ state: "queued" }), SLOT - HOUR);
      expect(row(out, "x/week-preview")).not.toMatch(/^\s*\?/);
      expect(row(out, "x/week-preview")).toContain("queued");
      expect(out).toMatch(/⚠ .*queued/);
    });
  });
});
