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

export interface FbPost {
  group: FbGroup | undefined;
  groupUrl: string | null;
  image: string | null;
  /** Event photos uploaded after the card (`- Photos:` line), in order. */
  photos: string[];
  /** The text to paste: everything below the first `---` line. */
  body: string | null;
}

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

export function lintFbPost(p: FbPost, friday: string): string[] {
  if (!p.group) {
    const d = p.groupUrl ? droppedByUrl(p.groupUrl) : undefined;
    if (d) return [`dropped-group: ${d.name} (dropped ${d.dropped}: ${d.why})`];
    return [`unknown-group: ${p.groupUrl ?? "no '- Group:' line"}`];
  }
  if (p.body === null) return ["missing-body: no --- line above the post text"];
  const g = p.group;
  const errs: string[] = [];

  if (!g.links) {
    if (LINKISH.test(p.body)) errs.push("link-banned: the group's rules ban links");
  } else {
    const urls = p.body.match(URL_ANY) ?? [];
    const want = groupLink(g, friday);
    if (urls.length === 0) errs.push(`missing-link: expected ${want}`);
    else if (urls.length > 1) errs.push(`one-link-only: ${urls.length} links`);
    else if (urls[0] !== want) errs.push(`utm-mismatch: expected ${want}, got ${urls[0]}`);
  }
  if (!g.hashtags && HASHTAG.test(p.body))
    errs.push("hashtag-banned: the group's rules ban hashtags");
  if ((g.englishOnly || friday >= ENGLISH_ONLY_FROM) && HAN.test(p.body))
    errs.push("non-english: posts are English only");
  if (g.capsAudienceLine) {
    const first = p.body.split("\n").find((l) => l.trim()) ?? "";
    if (/\p{Ll}/u.test(first)) errs.push(`caps-audience: first line must be in CAPS: "${first}"`);
  }
  return errs;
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
export function lintFbWeek(posts: FbPost[], previous: FbPost[]): string[] {
  const errs: string[] = [];
  const seen = new Set<string>();
  for (const p of posts) {
    if (!p.group || p.body === null) continue;
    if (seen.has(p.group.slug)) errs.push(`duplicate-group: two posts for ${p.group.slug}`);
    seen.add(p.group.slug);
  }
  for (const [i, a] of posts.entries())
    for (const b of posts.slice(i + 1)) {
      if (!a.group || !b.group || a.body === null || b.body === null) continue;
      if (!a.group.sharesMembersWith.includes(b.group.slug)) continue;
      const s = similarity(a.body, b.body);
      if (s > SIMILARITY_MAX)
        errs.push(
          `near-duplicate: ${a.group.slug} and ${b.group.slug} share members and read alike (${s.toFixed(2)})`,
        );
    }
  for (const p of posts) {
    const last = previous.find((q) => q.group?.slug === p.group?.slug);
    if (!p.group || p.body === null || !last?.body) continue;
    const s = similarity(p.body, last.body);
    if (s > SIMILARITY_MAX)
      errs.push(
        `repost-not-rewritten: ${p.group.slug} is too close to last week (${s.toFixed(2)})`,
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
