import { describe, it, expect } from "vitest";
import { globSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FB_GROUPS, droppedByUrl, groupLink, type FbGroup } from "../fb-groups.js";
import {
  ENGLISH_ONLY_FROM,
  type FbPost,
  lintFbPost,
  lintFbWeek,
  parseFbPost,
  postFiles,
  postedOn,
  similarity,
} from "../fb-lint.js";

const FRI = "2026-10-30";
const g = (slug: string) => FB_GROUPS.find((x) => x.slug === slug)!;

function post(slug: string, body: string, image = "card-x.png"): string {
  return `# ${g(slug).name}\n\n- Group: ${g(slug).url}\n- Post on: Fri\n- Image: \`${image}\`\n\n---\n\n${body}\n`;
}
const rules = (slug: string, body: string) =>
  lintFbPost(parseFbPost(post(slug, body)), FRI).map((e) => e.split(":")[0]);

// No registered group bans links, hashtags or Chinese, or wants a CAPS
// audience line, since #2 was dropped on 2026-12-01; the lint keeps those
// rules for a future group, so they are tested on a fixture group.
const strict: FbGroup = {
  ...g("great-activities-for-kids"),
  slug: "strict-fixture",
  links: false,
  utmCampaign: null,
  hashtags: false,
  englishOnly: true,
  capsAudienceLine: true,
  priceRequired: true,
};
const as = (group: FbGroup, body: string): FbPost => ({
  group,
  groupUrl: group.url,
  image: "card-x.png",
  photos: [],
  body,
});
const strictRules = (body: string) => lintFbPost(as(strict, body), FRI).map((e) => e.split(":")[0]);

describe("parseFbPost", () => {
  it("reads the group URL, the image and the body below ---", () => {
    const p = parseFbPost(post("great-activities-for-kids", "Hello"));
    expect(p.group?.slug).toBe("great-activities-for-kids");
    expect(p.image).toBe("card-x.png");
    expect(p.body).toBe("Hello");
  });

  it("returns no body when the --- separator is missing", () => {
    expect(parseFbPost("# x\n- Group: y\n").body).toBeNull();
  });
});

describe("lintFbPost for a dropped group", () => {
  // Owner, 2026-12-01: dropped groups are never posted to again; the lint
  // says which group and why instead of a bare unknown-group.
  it("fails a post to a dropped group, naming it", () => {
    const md =
      "# x\n\n- Group: https://www.facebook.com/groups/1883320831986978/\n- Post on: Fri\n\n---\n\nHi\n";
    const errs = lintFbPost(parseFbPost(md), FRI);
    expect(errs).toHaveLength(1);
    expect(errs[0]).toMatch(/^dropped-group: Singapore Kid's Activities \(dropped 2026-12-01/);
  });
});

describe("lintFbPost", () => {
  const link = groupLink(g("great-activities-for-kids"), FRI)!;

  it("passes a post with exactly the group's UTM link", () => {
    expect(rules("great-activities-for-kids", `Weekend picks\n👉 ${link}`)).toEqual([]);
  });

  it("fails a link-allowing post with no link, two links, or the wrong UTM", () => {
    expect(rules("great-activities-for-kids", "Weekend picks")).toEqual(["missing-link"]);
    expect(rules("great-activities-for-kids", `a ${link}\nb ${link}`)).toEqual(["one-link-only"]);
    expect(
      rules("great-activities-for-kids", `x ${link.replace("kiddygreat", "allabout-events")}`),
    ).toEqual(["utm-mismatch"]);
  });

  // As rule 4 of the (dropped) children's activities group had it: no links
  // and no hashtags — a bare domain is a link too.
  it("fails any link, bare domain or hashtag in a group that bans them", () => {
    const ok = "FOR PARENTS OF KIDS AGED 4–12\nStorytime · Free";
    expect(strictRules(ok)).toEqual([]);
    expect(strictRules(`${ok}\nsgtoday.sg`)).toContain("link-banned");
    expect(strictRules(`${ok}\n#SGKids`)).toContain("hashtag-banned");
  });

  it("does not read '#03-01' in an address as a hashtag", () => {
    expect(strictRules("FOR PARENTS OF KIDS\nDrama Centre, #03-01 · $22")).toEqual([]);
  });

  it("fails Chinese in an English-only group", () => {
    expect(strictRules("FOR PARENTS\n盛港图书馆 · Free")).toContain("non-english");
  });

  // Owner, 2026-11-03: not everyone in a group reads Chinese, so every post is
  // English from the weekend of Fri 6 Nov. Group 4's bilingual posts of the
  // 2026-10 weeks were written under the old rule and stay valid history.
  it("fails Chinese in any group's post from the weekend of 6 Nov, but not before", () => {
    const slug = "sengkang-punggol-neighbours";
    const at = (fri: string) =>
      lintFbPost(parseFbPost(post(slug, `本周末 This weekend\n${groupLink(g(slug), fri)}`)), fri);
    expect(ENGLISH_ONLY_FROM).toBe("2026-11-06");
    expect(at("2026-11-06").map((e) => e.split(":")[0])).toEqual(["non-english"]);
    expect(at("2026-10-30")).toEqual([]);
    const en = groupLink(g(slug), "2026-11-06")!;
    expect(lintFbPost(parseFbPost(post(slug, `This weekend\n${en}`)), "2026-11-06")).toEqual([]);
  });

  it("fails a lowercase first line where the rules want the audience in CAPS", () => {
    expect(strictRules("For parents of kids 4–12\nFree")).toContain("caps-audience");
  });

  it("fails a post whose group is not in the registry", () => {
    const p = parseFbPost("# x\n\n- Group: https://www.facebook.com/groups/nope/\n\n---\n\nhi");
    expect(lintFbPost(p, FRI)[0]).toMatch(/^unknown-group/);
  });
});

describe("similarity", () => {
  it("is 1 for the same text and low for unrelated text", () => {
    expect(similarity("Storytime at Punggol Library", "Storytime at Punggol Library")).toBe(1);
    expect(similarity("Storytime at Punggol Library", "Jazz night at Esplanade")).toBeLessThan(0.2);
  });

  it("ignores URLs, so two posts do not match on their tracking links", () => {
    expect(similarity("https://sgtoday.sg/a?utm=x", "https://sgtoday.sg/a?utm=y")).toBe(0);
  });
});

describe("lintFbWeek", () => {
  const p3 = parseFbPost(
    post(
      "sengkang-punggol-neighbours",
      "Free near Punggol: storytime, crafts, Marvel festival, yoga with dogs",
    ),
  );
  // Facebook flags near-identical posts. Since #4 and #12 were dropped no two
  // registered groups share members, so the pair is a fixture.
  const twinA: FbGroup = {
    ...g("sengkang-punggol-neighbours"),
    slug: "twin-a",
    sharesMembersWith: ["twin-b"],
  };
  const twinB: FbGroup = { ...twinA, slug: "twin-b", n: 99, sharesMembersWith: ["twin-a"] };
  const body = "Free near Punggol: storytime, crafts, Marvel festival, yoga with dogs";

  it("fails two posts for groups that share members when they read alike", () => {
    expect(lintFbWeek([as(twinA, body), as(twinB, `${body} 周末`)], [])[0]).toMatch(
      /^near-duplicate/,
    );
  });

  it("fails a post too close to the same group's previous week (a repost needs a rewrite)", () => {
    expect(lintFbWeek([p3], [p3])[0]).toMatch(/^repost-not-rewritten/);
  });

  it("fails two posts for the same group in one week", () => {
    expect(lintFbWeek([p3, p3], [])).toContainEqual(expect.stringMatching(/^duplicate-group/));
  });
});

// The hand-written weeks are the reference: every committed post must lint clean.
describe("committed FB group weeks", () => {
  const root = join(import.meta.dirname, "../../../output/social/fb-groups");
  const weeks = [...new Set(globSync(`${root}/*/*.md`).map((f) => dirname(f)))]
    .filter((d) => postFiles(d).length > 0)
    .sort();
  const fridayOf = (dir: string) => {
    const d = new Date(`${dir.split("/").pop()}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 4);
    return d.toISOString().slice(0, 10);
  };

  it("has at least the two test weeks", () => {
    expect(weeks.length).toBeGreaterThanOrEqual(2);
  });

  for (const [i, dir] of weeks.entries()) {
    it(`${dir.split("/").pop()} passes`, () => {
      // A post to a group dropped after that week was valid when it went up.
      const week = dir.split("/").pop()!;
      const read = (d: string) =>
        postFiles(d)
          .map((f) => parseFbPost(readFileSync(f, "utf8")))
          .filter((p) => !(p.groupUrl && (droppedByUrl(p.groupUrl)?.dropped ?? "") > week));
      const posts = read(dir);
      const errs = [
        ...posts.flatMap((p) => lintFbPost(p, fridayOf(dir))),
        ...lintFbWeek(posts, i > 0 ? read(weeks[i - 1]) : []),
      ];
      expect(errs).toEqual([]);
    });
  }
});

describe("postFiles", () => {
  // `[0-9]-*.md` missed group 10 onwards once there were more than nine groups.
  it("lists every numbered post in post order, including two-digit numbers", () => {
    const d = mkdtempSync(join(tmpdir(), "fbweek-"));
    for (const f of [
      "12-punggol-coast.md",
      "2-kids.md",
      "10-sg-parents.md",
      "README.md",
      "_pool.txt",
    ])
      writeFileSync(join(d, f), "");
    expect(postFiles(d).map((f) => f.split("/").pop())).toEqual([
      "2-kids.md",
      "10-sg-parents.md",
      "12-punggol-coast.md",
    ]);
  });
});

describe("postedOn", () => {
  it("reads the post date from the '- Post on:' line, with the year from the week folder", () => {
    expect(postedOn("- Post on: **Wed 21 Oct** (hand-reviewed)", "2026-10-19")).toBe("2026-10-21");
    expect(postedOn("- Post on: **Sat 31 Oct, 8–9am**. The rule…", "2026-10-26")).toBe(
      "2026-10-31",
    );
  });

  it("rolls the year when a December week posts in January", () => {
    expect(postedOn("- Post on: **Fri 1 Jan, 8–9am**", "2026-12-28")).toBe("2027-01-01");
  });

  it("is null without a readable date", () => {
    expect(postedOn("- Post on: soon", "2026-10-26")).toBeNull();
  });
});
