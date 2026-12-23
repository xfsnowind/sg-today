/**
 * Checks one week of Facebook group posts against each group's rules
 * (`fb-groups.ts`). Run by `social:fb-lint`; the hand-written weeks of
 * 2026-10-19 and 2026-10-26 are the reference and must stay clean.
 *
 * Only what a machine can check lives here. Whether a price is shown for every
 * item, or a session is still open, is the fact-check's job, not the lint's.
 */
import { globSync } from "node:fs";
import { basename } from "node:path";
import { droppedByUrl, groupByUrl, groupLink, type FbGroup } from "./fb-groups.js";
import { validatePhotos, type FbPhoto } from "./fb-photos.js";

export interface FbPost {
  group: FbGroup | undefined;
  groupUrl: string | null;
  image: string | null;
  /** Event photos uploaded after the card (`- Photos:` line), in order. */
  photos: string[];
  /** The text to paste: everything below the first `---` line. */
  body: string | null;
}

export type FbRule =
  | "unknown-group"
  | "dropped-group"
  | "missing-body"
  | "link-banned"
  | "missing-link"
  | "one-link-only"
  | "utm-mismatch"
  | "hashtag-banned"
  | "non-english"
  | "caps-audience"
  | "no-card"
  | "missing-card"
  | "missing-photo"
  | "photos"
  | "no-post-on"
  | "post-by"
  | "repost-gap"
  | "duplicate-group"
  | "near-duplicate"
  | "repost-not-rewritten";

/** One problem with a week's posts. */
export interface FbFinding {
  rule: FbRule;
  /** The text to print, without the post's file name. */
  message: string;
  /** The post file it is about, when it is about one. */
  file?: string;
  /** The number of the group it is about. */
  group?: number;
}

/** A finding whose text starts with its rule, as most do. */
export const finding = (rule: FbRule, text: string): FbFinding => ({
  rule,
  message: `${rule}: ${text}`,
});

/** A finding as one line that names its post. */
export const findingLine = (f: FbFinding): string =>
  f.file ? `${f.file}: ${f.message}` : f.message;

const URL_ANY = /https?:\/\/\S+/g;
// A bare domain is still a link to a group that bans links.
const LINKISH = /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:sg|com|org|net|io)\b/i;
// Not "#03-01" in an address.
const HASHTAG = /(?:^|\s)#(?!\d)[\p{L}\p{N}_]+/u;
const HAN = /\p{Script=Han}/u;

/**
 * Hand-rewritten posts for two groups scored 0.36–0.48 on the 2026-10 weeks;
 * a light reword of the same list scores ~0.7.
 */
export const SIMILARITY_MAX = 0.6;

/**
 * Owner, 2026-11-03: every group post is English, since not everyone in a
 * group reads Chinese. Earlier weekends (group 4 was bilingual) stay valid.
 */
export const ENGLISH_ONLY_FROM = "2026-11-06";

export function parseFbPost(md: string): FbPost {
  const sep = md.match(/^---[ \t]*$/m);
  const head = sep ? md.slice(0, sep.index) : md;
  const groupUrl = /^- Group:\s*(\S+)/m.exec(head)?.[1] ?? null;
  return {
    group: groupUrl ? groupByUrl(groupUrl) : undefined,
    groupUrl,
    image: /^- Image:\s*`([^`]+)`/m.exec(head)?.[1] ?? null,
    photos: [...(/^- Photos:(.*)$/m.exec(head)?.[1] ?? "").matchAll(/`([^`]+)`/g)].map((m) => m[1]),
    body: sep ? md.slice(sep.index! + sep[0].length).trim() : null,
  };
}

export function lintFbPost(p: FbPost, friday: string): FbFinding[] {
  if (!p.group) {
    const d = p.groupUrl ? droppedByUrl(p.groupUrl) : undefined;
    if (d) return [finding("dropped-group", `${d.name} (dropped ${d.dropped}: ${d.why})`)];
    return [finding("unknown-group", p.groupUrl ?? "no '- Group:' line")];
  }
  if (p.body === null) return [finding("missing-body", "no --- line above the post text")];
  const g = p.group;
  const errs: FbFinding[] = [];

  if (!g.links) {
    if (LINKISH.test(p.body)) errs.push(finding("link-banned", "the group's rules ban links"));
  } else {
    const urls = p.body.match(URL_ANY) ?? [];
    const want = groupLink(g, friday);
    if (urls.length === 0) errs.push(finding("missing-link", `expected ${want}`));
    else if (urls.length > 1) errs.push(finding("one-link-only", `${urls.length} links`));
    else if (urls[0] !== want)
      errs.push(finding("utm-mismatch", `expected ${want}, got ${urls[0]}`));
  }
  if (!g.hashtags && HASHTAG.test(p.body))
    errs.push(finding("hashtag-banned", "the group's rules ban hashtags"));
  if ((g.englishOnly || friday >= ENGLISH_ONLY_FROM) && HAN.test(p.body))
    errs.push(finding("non-english", "posts are English only"));
  if (g.capsAudienceLine) {
    const first = p.body.split("\n").find((l) => l.trim()) ?? "";
    if (/\p{Ll}/u.test(first))
      errs.push(finding("caps-audience", `first line must be in CAPS: "${first}"`));
  }
  return errs;
}

/** A post with everything it takes to publish it. `checkWeek` returns the ones that passed. */
export interface ReadyPost {
  /** The post file's name in its week folder. */
  file: string;
  md: string;
  group: FbGroup;
  body: string;
  image: string;
  photos: string[];
}

/** The post as a ReadyPost, or null when it lacks a known group, its text or its card. */
export function readyPost(file: string, md: string): ReadyPost | null {
  const { group, body, image, photos } = parseFbPost(md);
  return group && body !== null && image ? { file, md, group, body, image, photos } : null;
}

/**
 * The checks a week must pass before it is armed or tried in the composer:
 * each post's rules, its card and photo files on disk, and photos.json against
 * the posts (`photos` is null when the week has none). Unlike `social:fb-lint`
 * it fails a post with no `- Image:` line, and does not compare posts with each
 * other or with last week's.
 */
export function checkWeek(input: {
  posts: Array<{ file: string; md: string }>;
  photos: FbPhoto[] | null;
  exists: (file: string) => boolean;
  friday: string;
}): { ready: ReadyPost[]; findings: FbFinding[] } {
  const ready: ReadyPost[] = [];
  const findings: FbFinding[] = [];
  const parsed = input.posts.map((p) => ({ ...p, post: parseFbPost(p.md) }));
  for (const { file, md, post: p } of parsed) {
    const own = lintFbPost(p, input.friday);
    if (p.image && !input.exists(p.image))
      own.push({ rule: "missing-card", message: `${p.image} missing` });
    for (const f of p.photos)
      if (!input.exists(f)) own.push({ rule: "missing-photo", message: `${f} missing` });
    if (!p.image) own.push({ rule: "no-card", message: "no '- Image:' card" });
    findings.push(...own.map((f) => ({ ...f, file })));
    const complete = readyPost(file, md);
    if (complete && own.length === 0) ready.push(complete);
  }
  if (input.photos)
    findings.push(
      ...validatePhotos(
        input.photos,
        parsed.map((p) => p.post),
      ),
    );
  return { ready, findings };
}

function tokens(s: string): Set<string> {
  return new Set(
    s
      .replace(URL_ANY, " ")
      .toLowerCase()
      .match(/[a-z][a-z0-9']{2,}/g) ?? [],
  );
}

/** Jaccard overlap of the posts' English words (3+ letters), URLs removed. */
export function similarity(a: string, b: string): number {
  const A = tokens(a);
  const B = tokens(b);
  const union = new Set([...A, ...B]).size;
  return union === 0 ? 0 : [...A].filter((t) => B.has(t)).length / union;
}

/** Cross-post checks: one post per group, distinct from groups sharing members and from last week. */
export function lintFbWeek(posts: FbPost[], previous: FbPost[]): FbFinding[] {
  const errs: FbFinding[] = [];
  const seen = new Set<string>();
  for (const p of posts) {
    if (!p.group || p.body === null) continue;
    if (seen.has(p.group.slug))
      errs.push(finding("duplicate-group", `two posts for ${p.group.slug}`));
    seen.add(p.group.slug);
  }
  for (const [i, a] of posts.entries())
    for (const b of posts.slice(i + 1)) {
      if (!a.group || !b.group || a.body === null || b.body === null) continue;
      if (!a.group.sharesMembersWith.includes(b.group.slug)) continue;
      const s = similarity(a.body, b.body);
      if (s > SIMILARITY_MAX)
        errs.push(
          finding(
            "near-duplicate",
            `${a.group.slug} and ${b.group.slug} share members and read alike (${s.toFixed(2)})`,
          ),
        );
    }
  for (const p of posts) {
    const last = previous.find((q) => q.group?.slug === p.group?.slug);
    if (!p.group || p.body === null || !last?.body) continue;
    const s = similarity(p.body, last.body);
    if (s > SIMILARITY_MAX)
      errs.push(
        finding(
          "repost-not-rewritten",
          `${p.group.slug} is too close to last week (${s.toFixed(2)})`,
        ),
      );
  }
  return errs;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * The date a post went (or goes) up, from its `- Post on: **Sat 31 Oct…**`
 * line. The year comes from the week folder; a January date in a December
 * week is the next year. Feeds `postDate`'s repost gap.
 */
export function postedOn(md: string, weekDir: string): string | null {
  const m = /^- Post on:\s*\**\s*\w{3}\s+(\d{1,2})\s+([A-Za-z]{3})/m.exec(md);
  if (!m) return null;
  const month = MONTHS.indexOf(m[2].toLowerCase()) + 1;
  if (month === 0) return null;
  const [y, wm] = weekDir.split("-").map(Number);
  const year = month < wm ? y + 1 : y;
  return `${year}-${String(month).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

/** A week folder's post files (`{n}-{slug}.md`), in post-number order. */
export function postFiles(dir: string): string[] {
  const n = (f: string) => Number(basename(f).split("-")[0]);
  return globSync(`${dir}/*.md`)
    .filter((f) => /^\d+-[a-z0-9-]+\.md$/.test(basename(f)))
    .sort((a, b) => n(a) - n(b));
}
