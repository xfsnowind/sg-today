import { describe, it, expect } from "vitest";
import { REPOSTS, repostDate, repostInstant } from "../../src/social/repost.js";
import { REPEAT_SLOTS, publishAtFor } from "../../../../workers/ig-publisher/src/slots.js";

// The batch's repeat posts (src/social/repost.ts) and the IG worker's repeat
// slots must agree, or the Saturday reel is produced but cannot be scheduled.
describe("REPOSTS ↔ worker REPEAT_SLOTS", () => {
  it("every repost has a matching worker slot on the repeat weekday", () => {
    for (const r of REPOSTS) {
      const date = repostDate("2026-10-09", r); // a Friday
      const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
      expect(REPEAT_SLOTS[r.theme] ?? []).toContainEqual({
        weekday,
        hour: r.hour,
        minute: r.minute,
      });
    }
  });

  it("publishAtFor accepts the repeat date and lands on the repost instant", () => {
    for (const r of REPOSTS) {
      expect(publishAtFor(r.theme, repostDate("2026-10-09", r))).toBe(
        repostInstant("2026-10-09", r),
      );
    }
  });
});
