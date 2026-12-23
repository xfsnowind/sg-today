/**
 * `social:fb-lint` end to end over fixture week folders: what it prints for
 * each post and for the week, and its exit code. The rules have their own tests
 * (src/social/__tests__/fb-lint.test.ts, fb-photos.test.ts).
 */
import { afterEach, describe, expect, it } from "vitest";
import { FB_GROUPS, groupLink } from "../../src/social/fb-groups.js";
import { removeRuns, runWeeks, type WeekFiles } from "./fb-week-run.js";

afterEach(removeRuns);

const WEEK = "2026-12-14";
const g = (n: number) => FB_GROUPS.find((x) => x.n === n)!;
const link = (n: number, friday = "2026-12-18") => groupLink(g(n), friday);
const post = (n: number, head: string[], body: string) =>
  [`# Post ${n}`, `- Group: ${g(n).url}`, ...head, "", "---", "", body, ""].join("\n");
const lint = (weeks: Record<string, WeekFiles>) =>
  runWeeks("social-fb-lint.ts", [WEEK], weeks, { now: "2026-12-16T03:00:00.000Z" });

describe("social:fb-lint", () => {
  const picks = "Gardens light trail, jazz by the bay, storytime and a night market";

  it("passes a clean week", () => {
    const r = lint({
      [WEEK]: {
        "1-events.md": post(1, ["- Image: `card-1.png`"], `${picks}\n${link(1)}`),
        "card-1.png": "",
      },
    });
    expect(r.lines).toEqual(["  ✓ 1-events.md", "", "[fb-lint] 1 post(s), 0 finding(s)", ""]);
    expect(r.status).toBe(0);
  });

  it("lists each post's findings under it, then the week's, and exits 1", () => {
    const r = lint({
      "2026-12-07": { "1-events.md": post(1, [], `${picks}\n${link(1, "2026-12-11")}`) },
      [WEEK]: {
        // No '- Image:' line: --arm refuses this post, the lint does not see it.
        "1-events.md": post(1, [], `${picks}\n${link(1)}`),
        "5-kids.md": post(
          5,
          ["- Image: `card-5.png`", "- Photos: `photo-5-1.jpg`"],
          `Kids 周末\n${link(1)}`,
        ),
        "17-nightlife.md":
          "- Group: https://www.facebook.com/groups/no-such-group/\n\n---\n\nAfter dark\n",
        "photos.json": [
          { file: "photo-5-1.jpg", event: "e1", what: "x" },
          { file: "photo-7-1.jpg", event: "e2", what: "y" },
        ],
      },
    });
    expect(r.lines).toEqual([
      "  ✓ 1-events.md",
      "  ✗ 5-kids.md",
      `      utm-mismatch: expected ${link(5)}, got ${link(1)}`,
      "      non-english: posts are English only",
      "      missing-card: card-5.png not rendered",
      "      missing-photo: photo-5-1.jpg not downloaded (social:fb-photos)",
      "  ✗ 17-nightlife.md",
      "      unknown-group: https://www.facebook.com/groups/no-such-group/",
      "  ✗ repost-not-rewritten: all-about-singapore-events is too close to last week (1.00)",
      "  ✗ photo-7-1.jpg: no post for group 7 this week",
      "",
      "[fb-lint] 3 post(s), 4 finding(s)",
      "",
    ]);
    expect(r.status).toBe(1);
  });
});
