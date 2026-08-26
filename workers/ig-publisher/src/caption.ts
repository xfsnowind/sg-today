/**
 * Normalise a caption for Instagram, which renders NO markdown.
 *
 * `**bold**` reaches the feed as literal asterisks. Not hypothetical: the
 * 2026-08-25 post on sgtodaysg still shows `**Sisterhood of Speakers**`
 * verbatim. That one was published by hand — which is the argument for doing
 * this in code, since the manual path already forgot once and an unattended path
 * has nobody to catch it.
 *
 * Only the API payload is normalised. `caption.md` keeps its markdown: it is a
 * reviewable source file, and other platforms may render it.
 *
 * Deliberately narrow — it unwraps emphasis and links, and does nothing else.
 * Captions carry emoji, hashtags and blank-line layout that all matter, so a
 * broad "sanitise" would do more harm than the problem it solves.
 */

export function captionForInstagram(caption: string): string {
  return (
    caption
      // Links first: `[text](url)` → `text url`, so the brackets do not survive
      // into the emphasis pass.
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1 $2")
      // Paired emphasis only. Requiring a non-space, non-marker character inside
      // is what keeps a standalone `*` (e.g. "2 * 3") intact.
      .replace(/\*\*([^*\n]+)\*\*/g, "$1")
      .replace(/__([^_\n]+)__/g, "$1")
      .replace(/\*([^*\s][^*\n]*?)\*/g, "$1")
      .replace(/_([^_\s][^_\n]*?)_/g, "$1")
      // Trailing spaces per line, then trailing blank lines — internal blank
      // lines are load-bearing for how the caption reads in the feed.
      .replace(/[ \t]+$/gm, "")
      .replace(/\s+$/, "")
  );
}
