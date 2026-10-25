import { describe, it, expect } from "vitest";
import { globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { FB_GROUPS, groupLink } from "../fb-groups.js";
import { lintFbPost, lintFbWeek, parseFbPost, postedOn, similarity } from "../fb-lint.js";

const FRI = "2026-10-30";
const g = (slug: string) => FB_GROUPS.find((x) => x.slug === slug)!;

function post(slug: string, body: string, image = "card-x.png"): string {
  return `# ${g(slug).name}\n\n- Group: ${g(slug).url}\n- Post on: Fri\n- Image: \`${image}\`\n\n---\n\n${body}\n`;
}
const rules = (slug: string, body: string) =>
  lintFbPost(parseFbPost(post(slug, body)), FRI).map((e) => e.split(":")[0]);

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

  // Rule 4 of the children's activities group: no links and no hashtags —
  // a bare domain is a link too.
  it("fails any link, bare domain or hashtag in a group that bans them", () => {
    const ok = "FOR PARENTS OF KIDS AGED 4–12\nStorytime · Free";
    expect(rules("sg-childrens-activities", ok)).toEqual([]);
    expect(rules("sg-childrens-activities", `${ok}\nsgtoday.sg`)).toContain("link-banned");
    expect(rules("sg-childrens-activities", `${ok}\n#SGKids`)).toContain("hashtag-banned");
  });

  it("does not read '#03-01' in an address as a hashtag", () => {
    expect(
      rules("sg-childrens-activities", "FOR PARENTS OF KIDS\nDrama Centre, #03-01 · $22"),
    ).toEqual([]);
  });

  it("fails Chinese in an English-only group, and a bilingual post with none", () => {
    expect(rules("sg-childrens-activities", "FOR PARENTS\n盛港图书馆 · Free")).toContain(
      "non-english",
    );
    const bi = groupLink(g("punggol-sengkang-hougang-kovan"), FRI)!;
    expect(rules("punggol-sengkang-hougang-kovan", `Free this weekend\n${bi}`)).toContain(
      "missing-chinese",
    );
    expect(rules("punggol-sengkang-hougang-kovan", `本周末 Free this weekend\n${bi}`)).toEqual([]);
  });

  it("fails a lowercase first line where the rules want the audience in CAPS", () => {
    expect(rules("sg-childrens-activities", "For parents of kids 4–12\nFree")).toContain(
      "caps-audience",
    );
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
  const p4 = parseFbPost(
    post(
      "punggol-sengkang-hougang-kovan",
      "Free near Punggol: storytime, crafts, Marvel festival, yoga with dogs 周末",
    ),
  );

  // Facebook flags near-identical posts; groups #3 and #4 share members.
  it("fails two posts for groups that share members when they read alike", () => {
    expect(lintFbWeek([p3, p4], [])[0]).toMatch(/^near-duplicate/);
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
  const weeks = [...new Set(globSync(`${root}/*/[0-9]-*.md`).map((f) => dirname(f)))].sort();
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
      const read = (d: string) =>
        globSync(`${d}/[0-9]-*.md`).map((f) => parseFbPost(readFileSync(f, "utf8")));
      const posts = read(dir);
      const errs = [
        ...posts.flatMap((p) => lintFbPost(p, fridayOf(dir))),
        ...lintFbWeek(posts, i > 0 ? read(weeks[i - 1]) : []),
      ];
      expect(errs).toEqual([]);
    });
  }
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
