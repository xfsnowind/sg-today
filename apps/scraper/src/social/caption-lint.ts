/**
 * Deterministic length/shape checks for generated social captions.
 *
 * WHY THIS EXISTS. An audit of the 28 most recent caption files (2026-08-26)
 * found 10 violations of limits the skills ALREADY stated — including every
 * Instagram caption, whose posted body ran 436-1395 chars against a documented
 * "200-500 characters". None had ever been flagged, because:
 *
 *   - the numbers were spread across three SKILL.md files, some as prose
 *     ("~250 words") rather than bounds;
 *   - the weekly-batch Phase D audit scores six VISUAL axes and never counts a
 *     character;
 *   - the final verify step asks a human to read all 16 files, which is how a
 *     ~36% violation rate went unnoticed for weeks.
 *
 * A character count is a computable fact. Asking a model to police itself
 * against a prose limit is what failed; this module makes it measurable and
 * fails the batch instead.
 *
 * TWO KINDS OF LIMIT, deliberately distinguished:
 *
 *   - PLATFORM-ENFORCED (publishing breaks if exceeded): Instagram refuses >2200
 *     chars or >30 hashtags; Threads silently disables "Add to thread" past 500
 *     chars per post, which breaks the publish skill's chaining loop; Xiaohongshu
 *     truncates titles past 20 chars.
 *   - EDITORIAL (ours, for consistent voice): the Facebook above-the-fold hook,
 *     minimum body lengths.
 *
 * The Instagram case is why that distinction matters: the old "500 chars" was an
 * editorial rule that the SAME skill made unreachable by mandating 9 event
 * slides, each needing a caption line. The rule was wrong, not the output. Its
 * replacement is anchored on what Instagram actually enforces.
 */

import { hasUrl } from "./html-gates.js";
import { rednoteTagProblems } from "./rednote-topics.js";

export interface PlatformLimits {
  /** Section heading whose content is the posted text. */
  bodySection: string;
  bodyMin: number;
  bodyMax: number;
  /** Hard per-post cap where the platform enforces one, else null. */
  perPostMax: number | null;
  tagsMax: number | null;
  titleSection?: string;
  titleMax?: number;
  forbiddenTags?: string[];
  requiredSections?: string[];
}

export const PLATFORM_LIMITS: Record<string, PlatformLimits> = {
  // Instagram's own ceiling is 2200 chars / 30 hashtags, but 500 is a DELIBERATE
  // editorial cap: a wall of text past the "more" fold hurts the post more than
  // the extra detail helps. Owner's call (2026-08-26), not a platform limit.
  //
  // This is reachable, contrary to an earlier note in this file claiming the
  // 9-slide mandate forced ~1200 chars: the 9-event floor applies to reel
  // SLIDES, not caption lines. 3 of the 4 most recent captions enumerate zero
  // events and still ran 777-1181 chars — they were simply verbose. Only the
  // first 125 chars show before the fold, so the hook has to carry the post.
  instagram: {
    bodySection: "Caption",
    bodyMin: 150,
    bodyMax: 500,
    perPostMax: 2200,
    tagsMax: 30,
  },
  // Xiaohongshu: title truncates past 20 chars. `#SGToday` is banned outright —
  // it has no search volume in the Chinese index, so it spends a tag slot for
  // nothing (there are only 10).
  rednote: {
    bodySection: "正文",
    bodyMin: 600,
    bodyMax: 800,
    perPostMax: null,
    tagsMax: 10,
    titleSection: "标题",
    titleMax: 20,
    forbiddenTags: ["#SGToday"],
  },
  // Threads enforces 500 chars PER POST, and each variant is its own post.
  // Threads enforces 500 chars PER POST, and the `## Threads post` section holds
  // the main post PLUS its chained reply variants — so the section total is
  // meaningless and only the per-post checks below apply. bodyMax is the sum
  // ceiling for a main + 4 variants, purely a runaway guard.
  threads: {
    bodySection: "Threads post",
    bodyMin: 80,
    bodyMax: 2600,
    perPostMax: 500,
    tagsMax: null,
  },
  // Facebook's own cap is huge; the binding constraint is the above-the-fold
  // hook, plus the Group variant that FB's no-spam norms require to differ.
  facebook: {
    bodySection: "Page post",
    bodyMin: 200,
    bodyMax: 2500,
    perPostMax: null,
    tagsMax: null,
    // `Group cross-post` is the pre-2026-06 heading for the same section.
    requiredSections: ["Group (?:cross-)?post"],
  },
};

const FB_HOOK_MIN = 60;
const FB_HOOK_MAX = 80;

/** Extract a `## Heading` section's body. */
/** Like `section` but treats `pattern` as a regex fragment, not a literal. */
function sectionRe(text: string, pattern: string): string | null {
  const re = new RegExp(
    `^##[ \\t]*${pattern}[^\\n]*\r?\n([\\s\\S]*?)(?=^##[ \\t]|$(?![\\s\\S]))`,
    "m",
  );
  const m = re.exec(text);
  return m ? m[1].trim() : null;
}

function section(text: string, heading: string): string | null {
  // `\Z` is not JS regex; anchor the tail on the next `## ` or end-of-string.
  // `heading` can contain CJK, so match it literally rather than as a word.
  const esc = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Headings sometimes carry a parenthetical note, e.g.
  // `## Threads post (text-only, conversational, ≤500 chars)` — match the name
  // then allow anything up to end-of-line, or the section is reported missing.
  const re = new RegExp(`^##[ \\t]*${esc}[^\\n]*\r?\n([\\s\\S]*?)(?=^##[ \\t]|$(?![\\s\\S]))`, "m");
  const m = re.exec(text);
  return m ? m[1].trim() : null;
}

function countTags(s: string): number {
  // `#` followed by non-space, non-`#` — covers CJK tags, which `\w` misses.
  return (s.match(/#[^#\s]+/g) ?? []).length;
}

/** Strip the `**Label:**` markers so counts reflect posted text, not scaffolding. */
function stripLabels(s: string): string {
  return s.replace(/^\*\*[^*]+:\*\*\s*/gm, "").trim();
}

/**
 * Lint one caption file. Returns [] when clean, else one message per problem.
 * Messages name the measured value AND the bound, so the fix needs no re-reading
 * of the skill.
 */
/**
 * Xiaohongshu restricted a note for 网址/站外 links on 2026-10-22; the first
 * batch written without the sgtoday.sg CTA is 2026-10-24. Earlier RedNote
 * captions stay as they were published and are not URL-checked.
 */
export const RN_NO_URL_FROM = "2026-10-24";

/** `date` is the caption's publish-date directory; undated means a new caption. */
export function lintCaption(platform: string, text: string, date?: string): string[] {
  const lim = PLATFORM_LIMITS[platform];
  if (!lim) return [`unknown platform "${platform}" — no limits defined`];

  const errs: string[] = [];
  const raw = section(text, lim.bodySection);
  if (raw === null) {
    errs.push(`missing "## ${lim.bodySection}" section`);
    return errs;
  }
  const body = stripLabels(raw);

  if (body.length < lim.bodyMin) {
    errs.push(`${lim.bodySection} body ${body.length} chars < min ${lim.bodyMin}`);
  }
  if (body.length > lim.bodyMax) {
    errs.push(`${lim.bodySection} body ${body.length} chars > max ${lim.bodyMax}`);
  }

  // Threads: every post in the chain is capped independently.
  if (platform === "threads") {
    const main = /\*\*Main thread:\*\*([\s\S]*?)(?=\n\*\*|\n##|$(?![\s\S]))/.exec(text);
    if (main && main[1].trim().length > 500) {
      errs.push(`Main thread ${main[1].trim().length} chars > 500 HARD (per-post limit)`);
    }
    for (const m of text.matchAll(
      // Letters are what the skills and parse_caption.py write ("Variant A").
      /\*\*(Variant (?:\d+|[A-Z]))[^*]*:\*\*([\s\S]*?)(?=\n\*\*|\n##|$(?![\s\S]))/g,
    )) {
      const len = m[2].trim().length;
      if (len > 500) errs.push(`${m[1]} ${len} chars > 500 HARD (per-post limit)`);
    }
  }

  // Facebook: the hook is the first non-empty line of the Page post.
  if (platform === "facebook") {
    const hook =
      body
        .split("\n")
        .find((l) => l.trim().length > 0)
        ?.trim() ?? "";
    if (hook.length < FB_HOOK_MIN || hook.length > FB_HOOK_MAX) {
      errs.push(`hook ${hook.length} chars outside ${FB_HOOK_MIN}-${FB_HOOK_MAX} (above the fold)`);
    }
  }

  if (lim.titleSection) {
    const titleSec = section(text, lim.titleSection);
    if (titleSec === null) errs.push(`missing "## ${lim.titleSection}" section`);
    else {
      // Only the FIRST line is the title — some files add a note beneath it.
      const title = titleSec.split("\n")[0].trim();
      if (lim.titleMax && title.length > lim.titleMax) {
        errs.push(`title ${title.length} chars > max ${lim.titleMax} (truncates on platform)`);
      }
    }
  }

  if (lim.tagsMax !== null) {
    // Tags may sit in their own section (IG) or inline in the body (rednote).
    const tagArea = section(text, "Hashtags") ?? raw;
    const n = countTags(tagArea);
    if (n > lim.tagsMax) errs.push(`${n} hashtags > max ${lim.tagsMax}`);
  }

  for (const bad of lim.forbiddenTags ?? []) {
    if (text.includes(bad)) errs.push(`forbidden tag ${bad} present`);
  }

  // RedNote: every tag must be a MEASURED live 话题 ≥ 10万 浏览 (2026-11-20 —
  // #新加坡本周 at 868 浏览 came from the skill's own palette; an unmeasured
  // name may not exist and gets minted as an empty new topic).
  if (platform === "rednote") {
    const tags = (raw.match(/#[^#\s]+/g) ?? []).filter((t) => t !== "#SGToday");
    errs.push(...rednoteTagProblems(tags));
    // No URL and no sgtoday.sg anywhere (see RN_NO_URL_FROM). The slides get
    // the same check in html-gates.
    if (date === undefined || date >= RN_NO_URL_FROM) {
      for (const line of text.split("\n")) {
        if (hasUrl(line)) errs.push(`url in caption: "${line.trim()}"`);
      }
    }
  }

  for (const req of lim.requiredSections ?? []) {
    // `req` is a regex fragment (it may carry an alternation for a renamed
    // heading), so pass it through unescaped via sectionRe.
    if (sectionRe(text, req) === null) {
      errs.push(`missing required "## ${req.replace("(?:cross-)?", "")}" section`);
    }
  }

  return errs;
}
