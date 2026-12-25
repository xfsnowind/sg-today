/**
 * #885: /status worked `nextAlarmAt` out from the queue instead of reading the
 * alarm, so a queue whose alarm was lost still showed a time, and `pnpm
 * ig:queue` could never warn about it. That is how 2026-08-31/week-preview went
 * unnoticed.
 */
import { describe, expect, it } from "vitest";
import { IgScheduler, type Env } from "../src/index.js";
import { renderQueue, type StatusPayload } from "../src/queue-view.js";
import type { ScheduledPost } from "../src/schedule.js";

const NOW = Date.now();
const SLOT = NOW + 24 * 3_600_000;
const queued: ScheduledPost = {
  id: "2026-08-31/week-preview",
  publishAt: SLOT,
  videoUrl: "https://cdn.sgtoday.sg/x/reel.mp4",
  caption: "c",
  theme: "week-preview",
  state: "pending",
  attempts: 0,
};

async function status(alarm: number | null): Promise<StatusPayload> {
  const storage = {
    get: async (key: string) => (key === "posts" ? [queued] : undefined),
    getAlarm: async () => alarm,
  };
  const scheduler = new IgScheduler({ storage } as unknown as DurableObjectState, {} as Env);
  return (await scheduler.fetch(new Request("https://do/status"))).json();
}

describe("/status", () => {
  it("shows a queue whose alarm is gone, so that ig:queue warns", async () => {
    const lost = await status(null);
    expect(lost.nextAlarmAt).toBeNull();
    expect(renderQueue(lost, NOW)).toContain("1 pending post(s) but NO ALARM armed");
  });

  it("shows the time of the alarm that is set", async () => {
    const armed = await status(SLOT);
    expect(armed.nextAlarmAt).toBe(SLOT);
    expect(renderQueue(armed, NOW)).not.toContain("NO ALARM");
  });
});
