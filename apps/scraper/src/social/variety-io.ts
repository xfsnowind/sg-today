/**
 * Disk side of `variety.ts`: turn `output/social/{date}/{platform}/{theme}/`
 * folders into the PostRecords the rotation and the gate compare.
 *
 * Sources, in order of authority: `selection.json` is what the designer
 * actually used (templates, cover); `caption.md` is the posted caption (the
 * publish skills read it, not post.json); `post.json` carries the recorded
 * styles. A Phase A placeholder has none of those yet, so its `variety` PLAN
 * stands in — that is what lets the next job in the same serial run rotate
 * away from it.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Platform } from "./types.js";
import { THEMES, type ThemeKey } from "./types.js";
import {
  coverKey,
  inferBodyStyle,
  inferTitleStyle,
  slideCode,
  type PostRecord,
  type VarietyPlan,
} from "./variety.js";

function readJson(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function section(text: string, heading: string): string | null {
  const m = new RegExp(
    `^##[ \\t]*${heading}[^\\n]*\\r?\\n([\\s\\S]*?)(?=^##[ \\t]|$(?![\\s\\S]))`,
    "m",
  ).exec(text);
  return m ? m[1].trim() : null;
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function readPostRecord(dir: string): PostRecord | null {
  const post = readJson(join(dir, "post.json"));
  if (!post) return null;
  const theme = basename(dir);
  const platform = basename(dirname(dir)) as Platform;
  const date = basename(dirname(dirname(dir)));
  const repost = typeof post.repost_of === "string";
  const plan = (post.variety ?? null) as VarietyPlan | null;

  const sel = repost ? null : readJson(join(dir, "selection.json"));
  const slides = Array.isArray(sel?.slides)
    ? (sel.slides as Array<{ template?: string; off_pool?: string }>)
    : [];
  const slideTemplates = slides
    .map((s) => (s.template ? slideCode(s.template) : null))
    .filter((c): c is string => !!c);
  const offPool = slides
    .filter((s) => s.off_pool && s.template)
    .map((s) => slideCode(s.template!))
    .filter((c): c is string => !!c);
  const selCover = (sel?.cover as { template?: string } | undefined)?.template;
  const cover =
    (selCover && coverKey(selCover)) ||
    (str(post.cover_template) && coverKey(post.cover_template as string)) ||
    (plan?.cover_template ?? null);

  const capPath = join(dir, "caption.md");
  const cap = existsSync(capPath) ? readFileSync(capPath, "utf8") : null;
  let title: string | null = null;
  let body: string | null = null;
  let tags: string[] = [];
  if (cap && platform === "rednote") {
    title = section(cap, "标题")?.split("\n")[0].trim() ?? null;
    body = section(cap, "正文");
    tags = (body?.match(/#[^#\s]+/g) ?? []).map((t) => t.slice(1));
  } else if (cap) {
    tags = ((section(cap, "Hashtags") ?? cap).match(/#[^#\s]+/g) ?? []).map((t) => t.slice(1));
  }

  const hint = THEMES[theme as ThemeKey]?.rednoteTitleHint ?? "";
  return {
    date,
    platform,
    theme,
    repost,
    slideTemplates: slideTemplates.length || !plan ? slideTemplates : [...plan.template_pool],
    offPool,
    cover,
    title,
    body,
    tags,
    titleStyle:
      str(post.title_style) ??
      plan?.title_style ??
      (title && hint ? inferTitleStyle(title, hint) : null),
    bodyStyle: str(post.body_style) ?? plan?.body_style ?? (body ? inferBodyStyle(body) : null),
    hookStyle: str(post.hook_style) ?? plan?.hook_style ?? null,
  };
}

const DATE_DIR = /^\d{4}-\d{2}-\d{2}$/;

/** Every post on `platform` dated within ±`windowDays` of `date` (the post itself included). */
export function loadPostRecords(
  root: string,
  platform: Platform,
  date: string,
  windowDays: number,
): PostRecord[] {
  if (!existsSync(root)) return [];
  const centre = Date.parse(`${date}T00:00:00Z`);
  const out: PostRecord[] = [];
  for (const d of readdirSync(root)
    .filter((n) => DATE_DIR.test(n))
    .sort()) {
    if (Math.abs(Date.parse(`${d}T00:00:00Z`) - centre) > windowDays * 86_400_000) continue;
    const pdir = join(root, d, platform);
    if (!existsSync(pdir)) continue;
    for (const theme of readdirSync(pdir).sort()) {
      const r = readPostRecord(join(pdir, theme));
      if (r) out.push(r);
    }
  }
  return out;
}

/** The post's Phase A plan (`_persist.json` `variety`), or null for a post that predates it. */
export function readPlan(dir: string): VarietyPlan | null {
  const v = readJson(join(dir, "_persist.json"))?.variety;
  return v && typeof v === "object" ? (v as VarietyPlan) : null;
}
