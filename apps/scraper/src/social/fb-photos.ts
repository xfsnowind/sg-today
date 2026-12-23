/**
 * Event photos attached to a Facebook group post, after its list card.
 *
 * Owner, 2026-11-03: a post reads better with real photos of the top picks
 * than with the text card alone. The week's `photos.json` names each photo
 * (`photo-{n}-{k}.jpg`, `n` = the group's post number) and the event it comes
 * from; `social:fb-photos` downloads them. Each post lists its photos on a
 * `- Photos:` line, which the publisher uploads after the card.
 */
import type { FbFinding, FbPost } from "./fb-lint.js";

/** The card plus three photos fills Facebook's grid; more only adds "+N". */
export const MAX_PHOTOS = 3;
/** Narrower than this looks soft in a two-up grid. */
export const MIN_PHOTO_WIDTH = 600;

export interface FbPhoto {
  /** `photo-{n}-{k}.jpg`. */
  file: string;
  /** `events.id` the photo comes from (its image_url, enlarged when possible). */
  event: string;
  /** What it shows, for the README and the reviewer. */
  what: string;
  /** A direct image URL instead of the event's own, e.g. a better hero. */
  url?: string;
}

const FILE = /^photo-(\d+)-(\d+)\.jpg$/;

export function validatePhotos(photos: FbPhoto[], posts: FbPost[]): FbFinding[] {
  const errs: FbFinding[] = [];
  const add = (message: string, group?: number) => errs.push({ rule: "photos", message, group });
  const seen = new Set<string>();
  const byPost = new Map<number, string[]>();
  for (const p of photos) {
    const m = FILE.exec(p.file);
    if (!m) {
      add(`${p.file}: name must be photo-{n}-{k}.jpg`);
      continue;
    }
    const n = Number(m[1]);
    if (seen.has(p.file)) add(`${p.file}: duplicate`, n);
    seen.add(p.file);
    byPost.set(n, [...(byPost.get(n) ?? []), p.file]);
  }
  const postNs = new Set(posts.flatMap((p) => (p.group ? [p.group.n] : [])));
  for (const [n, files] of byPost) {
    if (!postNs.has(n)) add(`${files[0]}: no post for group ${n} this week`, n);
    if (files.length > MAX_PHOTOS)
      add(`group ${n}: ${files.length} photos, at most ${MAX_PHOTOS}`, n);
  }
  for (const p of posts) {
    if (!p.group) continue;
    const { n } = p.group;
    const listed = new Set(p.photos);
    for (const f of p.photos)
      if (!seen.has(f)) add(`${f}: listed by post ${n} but not in photos.json`, n);
    for (const f of byPost.get(n) ?? [])
      if (!listed.has(f)) add(`${f}: not on its '- Photos:' line (post ${n})`, n);
  }
  return errs;
}
