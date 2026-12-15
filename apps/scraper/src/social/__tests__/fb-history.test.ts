import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pastWeeks } from "../fb-history.js";

// `social:fb-pool` and `social:fb-publish -- --arm` both read the repost gap
// from every earlier week folder, through this loader.
describe("pastWeeks", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "fb-history-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const post = (n: number, slug: string, url: string, postOn: string) =>
    `# ${slug}\n\n- Group: ${url}\n- Post on: **${postOn}, 2.13pm**\n- Image: \`card-${n}.png\`\n\n---\n\nText\n`;

  it("reads each week's posts, schedule and results", () => {
    const w = join(root, "2026-12-07");
    mkdirSync(w);
    writeFileSync(
      join(w, "14-all-about-singapore-arts.md"),
      post(
        14,
        "arts",
        "https://www.facebook.com/groups/allaboutsingaporeArtsAndCulture/",
        "Sat 12 Dec",
      ),
    );
    writeFileSync(join(w, "README.md"), "# not a post\n");
    const armed = [
      { file: "14-all-about-singapore-arts.md", at: "2026-12-12T06:27:00Z", sha: "x" },
    ];
    writeFileSync(join(w, "_schedule.json"), JSON.stringify(armed));
    const results = {
      "14-all-about-singapore-arts.md": { status: "missed", at: "2026-12-12T09:33:03Z" },
    };
    writeFileSync(join(w, "_published.json"), JSON.stringify(results));
    mkdirSync(join(root, "_dropped-notes"));

    expect(pastWeeks(root)).toEqual([
      {
        week: "2026-12-07",
        posts: [
          {
            file: "14-all-about-singapore-arts.md",
            slug: "all-about-singapore-arts",
            postOn: "2026-12-12",
          },
        ],
        armed,
        results,
      },
    ]);
  });

  // 2026-10-19 and 2026-10-26 were posted by hand: no schedule, no results.
  it("gives a week posted by hand an empty schedule and no results", () => {
    const w = join(root, "2026-10-26");
    mkdirSync(w);
    writeFileSync(
      join(w, "1-all-about-singapore-events.md"),
      post(1, "events", "https://www.facebook.com/groups/ExpatSingaporeEvents/", "Sat 31 Oct"),
    );
    const [week] = pastWeeks(root);
    expect(week.armed).toEqual([]);
    expect(week.results).toEqual({});
    expect(week.posts[0].postOn).toBe("2026-10-31");
  });
});
