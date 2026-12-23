/**
 * Cross-post variety: which templates, cover, title shape and body structure a
 * post should use, and the gate that checks it did.
 *
 * WHY THIS EXISTS. On 2026-10-18 Xiaohongshu issued the account a PERMANENT
 * warning (账号审核详情) naming 16 notes for "长期使用相似套路发文 — 封面、标题、
 * 正文都像套用同一模板". It was right:
 *
 *   - titles: every RN title of the week was "{主题词}｜N场", N almost always 17;
 *   - bodies: 32 of 69 captions said "按时间排好👇" over a 1️⃣…1️⃣7️⃣ list and
 *     closed with the same 收藏 line and the same 10 tags;
 *   - slides: within a post no template repeated, but ACROSS posts 11 of the 30
 *     thumbnails carried 60% of all slides, and each theme kept its cover
 *     (live-music always C02, week-preview always Swiss, tech always C05).
 *
 * Each post's designer runs in parallel and cannot see the others, so variety
 * cannot be the designers' job — they converged precisely because each made a
 * locally good choice. It is decided here, once, in Phase A (serial, sees the
 * whole fortnight on disk), written into `_persist.json` as `variety`, and
 * checked afterwards by `social:variety-lint`.
 *
 * Rotation is least-RECENTLY-used over a ±14-day window on the same platform,
 * ties to the least-used, then catalogue order — deterministic, so a re-run
 * plans the same thing. Least-used-FIRST was tried and converged again: the
 * history's rarely-used templates led every post's pool for a week until they
 * caught up (a simulated week put the same 4 on all 7 posts). Recency is what
 * makes consecutive posts differ.
 */
import { THEMES, type Platform } from "./types.js";

/** Every theme's own words — a title's shape is what is left without them. */
export const ALL_TITLE_HINTS: readonly string[] = Object.values(THEMES).map(
  (t) => t.rednoteTitleHint,
);

/** The 30 event-slide thumbnails in `_shared/template-thumbs/` (variety.test pins the directory). */
export const SLIDE_TEMPLATES: readonly string[] = [
  ...Array.from({ length: 16 }, (_, i) => `P${String(i + 1).padStart(2, "0")}`),
  ...Array.from({ length: 14 }, (_, i) => `S${String(i + 1).padStart(2, "0")}`),
];

/** Cover templates, keyed as Phase A's `cover_template`. */
export const COVER_TEMPLATES = [
  "C02-grid-overlay",
  "C03-duotone-type",
  "C04-editorial-masthead",
  "C05-programme-listing",
  "C06-photo-grid-stacked",
  "C07-swiss-color-block",
] as const;
export type CoverKey = (typeof COVER_TEMPLATES)[number];

/** Designers write either the key or the thumbnail name into selection.json. */
const COVER_THUMB: Record<string, string> = {
  "sgtoday-duotone-gradient": "C03-duotone-type",
  "sgtoday-editorial-masthead": "C04-editorial-masthead",
  "sgtoday-listing-programme": "C05-programme-listing",
  "sgtoday-photo-grid": "C06-photo-grid-stacked",
  "sgtoday-swiss-color-block": "C07-swiss-color-block",
};

export interface Style {
  key: string;
  /** What the designer writes — quoted into the brief and the skill. */
  rule: string;
}

/**
 * RedNote title shapes. Every one keeps the theme's own words
 * (`rednoteTitleHint`, direct-design §3 — the 2026-10-01 "半年现场清单" rule);
 * what rotates is the structure around them. `hint-bar` is the shape the
 * warning was about, so it sorts last and only comes round when the rest have.
 */
export const TITLE_STYLES: readonly Style[] = [
  { key: "count-lead", rule: "数量开头：「{N}场{主题词}，{一句具体角度}」" },
  { key: "question", rule: "问句开头：「{读者会问的问题}？{主题词}…」" },
  { key: "headliner", rule: "头牌开头：「{最强一场的中文名}{动作}｜{主题词}」" },
  { key: "angle", rule: "主题词 + 冒号 + 角度：「{主题词}：{免费/带娃/下班等具体角度}」" },
  { key: "date-lead", rule: "日期开头：「{10/24-25 或 周六}{主题词}{补一句}」" },
  { key: "hint-bar", rule: "旧格式：「{主题词}｜{数量或日期}」" },
];

/**
 * RedNote body structures. All keep the list in carousel (chronological) order —
 * the auditor's consistency axis needs caption order = slide order — so what
 * rotates is how the list is grouped and marked, and how the prose sits around it.
 */
export const BODY_STYLES: readonly Style[] = [
  { key: "by-day", rule: "按天分组：【周六】【周日】小标题，下面「· 14:00 活动 · 地点」，不用 1️⃣" },
  {
    key: "by-period",
    rule: "按时段分组：上午 / 下午 / 晚上 小标题，下面「▪️ 活动 · 地点」，不用 1️⃣",
  },
  {
    key: "highlights-first",
    rule: "先用 2–3 段写最值得去的 3 场（为什么去、怎么去），再用「· 时间 活动」列出全部，不用 1️⃣",
  },
  { key: "timeline", rule: "时间轴：每行「周六 09:00｜活动 · 地点」，不分组、不编号" },
  { key: "numbered", rule: "旧格式：1️⃣ 2️⃣ … 编号列表" },
];

/** Opening hooks (post.json `hook_style`, rotated on both platforms). */
export const HOOK_STYLES: readonly Style[] = [
  { key: "scene", rule: "场景开头：写一个具体画面（周六早上的植物园、下班后的滨海湾）" },
  { key: "data", rule: "数据开头：一个具体数字（免费几场、最早几点、最远在哪）" },
  { key: "suspense", rule: "悬念开头：先说一个反常识或少有人知的点" },
  { key: "exclamation", rule: "感叹开头：一句情绪强的话" },
  { key: "question", rule: "问句开头" },
];

/**
 * Phrases that ARE the template: each ran in a third or more of the RN
 * captions up to 2026-10-18. `安排好` is ordinary Chinese and is not banned.
 */
export const BURNED_PHRASES: ReadonlyArray<{ re: RegExp; label: string }> = [
  { re: /(?<!安)排好/, label: "排好（按时间排好 / 帮你排好 / 一周排好）" },
  { re: /收藏起来照着走/, label: "收藏起来照着走" },
  { re: /先别刷手机/, label: "先别刷手机" },
  { re: /挑一个就出门/, label: "挑一个就出门" },
];

export const VARIETY_WINDOW_DAYS = 14;
/** Templates in the pool beyond one per event, so the photos still choose. */
export const POOL_SLACK = 5;
/** Max tags a RN post may share with one posted within ±TAG_WINDOW_DAYS. */
export const MAX_SHARED_TAGS = 6;
const TAG_WINDOW_DAYS = 2;
/** A theme's previous / next edition is 7 days away (Friday's two themes: 0). */
const SAME_THEME_DAYS = 8;
/** Copied opening / closing lines are compared across the posting week. */
const CAPTION_WINDOW_DAYS = 7;
/**
 * Title shapes: ±2 days. Six title styles cannot cover a week of seven RN posts
 * without one repeat, so the window is the run a feed reader scrolls past
 * together; the rotation spreads the repeats as far apart as it can.
 */
const TITLE_WINDOW_DAYS = 2;

/** One existing (or Phase-A-planned) post, as the variety rules see it. */
export interface PostRecord {
  date: string;
  platform: Platform;
  theme: string;
  /** A repeat post (`repost_of`): its slides are its source's, not its own. */
  repost: boolean;
  /** Slide template codes (`P06`), carousel order. */
  slideTemplates: string[];
  /** Codes selection.json marks with an `off_pool` reason. */
  offPool: string[];
  cover: string | null;
  title: string | null;
  /** The `## 正文` section, tags included. */
  body: string | null;
  tags: string[];
  titleStyle: string | null;
  bodyStyle: string | null;
  hookStyle: string | null;
}

export interface VarietyPlan {
  /** Slide templates this post may use, least-recently-used first. */
  template_pool: string[];
  cover_template: string;
  /** RedNote only. */
  title_style?: string;
  /** RedNote only. */
  body_style?: string;
  hook_style?: string;
}

export function slideCode(t: string): string | null {
  const m = /^([PS]\d{2})(?:-|$)/.exec(t);
  return m ? m[1] : null;
}

export function coverKey(t: string): string | null {
  if (COVER_THUMB[t]) return COVER_THUMB[t];
  const m = /^(C0\d)(?:-|$)/.exec(t);
  return m ? (COVER_TEMPLATES.find((c) => c.startsWith(m[1])) ?? null) : null;
}

function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
}

const SEPARATORS: Record<string, string> = {
  "｜": "｜",
  "|": "｜",
  "：": "：",
  ":": "：",
  "？": "？",
  "?": "？",
  "！": "！",
  "!": "！",
  "，": "，",
  ",": "，",
  "、": "、",
  "·": "·",
};

/**
 * A title's template, with its content removed: the theme words become `H`, a
 * number or date `#`, and only the separators stay. "周末必看｜10/17-18共17场"
 * and "亲子活动推荐｜17场全免费" are both `H｜#` — one template, which is what
 * the platform saw.
 */
export function titleShape(title: string, hints: readonly string[]): string {
  let s = title;
  for (const h of [...hints].sort((a, b) => b.length - a.length)) s = s.split(h).join("\u0001");
  s = s.replace(/\d+(?:[/.\-–~月日]\d+)*/g, "\u0002");
  let out = "";
  for (const ch of s) {
    const tok = ch === "\u0001" ? "H" : ch === "\u0002" ? "#" : SEPARATORS[ch];
    if (tok && !(tok === "#" && out.endsWith("#"))) out += tok;
  }
  return out;
}

export function inferTitleStyle(title: string, hint: string): string | null {
  return new RegExp(`^${hint.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[｜|]`).test(title)
    ? "hint-bar"
    : null;
}

const KEYCAP = /\d️?⃣|🔟/u;

export function inferBodyStyle(body: string): string | null {
  return KEYCAP.test(body) ? "numbered" : null;
}

/** Least-recently-used first (never used leads); ties to the least-used; then catalogue order. */
function rotate(
  catalogue: readonly string[],
  uses: ReadonlyArray<{ key: string; distance: number }>,
): string[] {
  const count = new Map<string, number>();
  const nearest = new Map<string, number>();
  for (const u of uses) {
    count.set(u.key, (count.get(u.key) ?? 0) + 1);
    nearest.set(u.key, Math.min(nearest.get(u.key) ?? Infinity, u.distance));
  }
  return catalogue
    .map((key, i) => ({ key, i }))
    .sort(
      (a, b) =>
        (nearest.get(b.key) ?? Infinity) - (nearest.get(a.key) ?? Infinity) ||
        (count.get(a.key) ?? 0) - (count.get(b.key) ?? 0) ||
        a.i - b.i,
    )
    .map((x) => x.key);
}

export function planVariety(input: {
  date: string;
  platform: Platform;
  theme: string;
  eventCount: number;
  /** `rankCoverTemplates(signals)` — only these covers suit the post's photos. */
  coverRanked: readonly string[];
  history: readonly PostRecord[];
}): VarietyPlan {
  const { date, platform, theme } = input;
  const recent = input.history.filter(
    (h) =>
      h.platform === platform &&
      Math.abs(dayDiff(h.date, date)) <= VARIETY_WINDOW_DAYS &&
      !(h.date === date && h.theme === theme),
  );
  const dist = (h: PostRecord) => Math.abs(dayDiff(h.date, date));
  const usesOf = (pick: (h: PostRecord) => Array<string | null>) =>
    recent.flatMap((h) =>
      pick(h)
        .filter((k): k is string => !!k)
        .map((key) => ({ key, distance: dist(h) })),
    );

  const poolSize = Math.min(SLIDE_TEMPLATES.length, input.eventCount + POOL_SLACK);
  const template_pool = rotate(
    SLIDE_TEMPLATES,
    usesOf((h) => (h.repost ? [] : h.slideTemplates)),
  ).slice(0, poolSize);

  // The cover: never the adjacent day's (the de-collision Phase A always had),
  // never this theme's previous edition; then least-recently-used, ties by signal rank.
  const banned = new Set(
    recent
      .filter((h) => dist(h) <= 1 || (h.theme === theme && dist(h) <= SAME_THEME_DAYS))
      .map((h) => h.cover)
      .filter((c): c is string => !!c),
  );
  const allowed = input.coverRanked.filter((c) => !banned.has(c));
  const coverPick = rotate(
    allowed.length ? allowed : input.coverRanked,
    usesOf((h) => [h.cover]),
  )[0];

  const keys = (s: readonly Style[]) => s.map((x) => x.key);
  const plan: VarietyPlan = {
    template_pool,
    cover_template: coverPick ?? input.coverRanked[0],
    hook_style: rotate(
      keys(HOOK_STYLES),
      usesOf((h) => [h.hookStyle]),
    )[0],
  };
  if (platform === "rednote") {
    plan.title_style = rotate(
      keys(TITLE_STYLES),
      usesOf((h) => [h.titleStyle]),
    )[0];
    plan.body_style = rotate(
      keys(BODY_STYLES),
      usesOf((h) => [h.bodyStyle]),
    )[0];
  }
  return plan;
}

/** Letters and CJK only — a line's words, without its numbers, emoji or punctuation. */
function words(s: string): string {
  return s.replace(/[^\p{L}]/gu, "").toLowerCase();
}

function prose(body: string): string[] {
  return body
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
}

function openingClause(body: string): string {
  return words(prose(body)[0]?.split(/[。！？!?，,]/)[0] ?? "");
}

function closingLine(body: string): string {
  const lines = prose(body);
  return words(lines[lines.length - 1] ?? "");
}

/**
 * The variety gate for one finished post. Returns [] when clean. `plan` is
 * the post's `_persist.json` `variety` (null for a post made before
 * 2026-10-18, or a repeat); `hint` is its theme's `rednoteTitleHint`.
 */
export function checkVariety(
  post: PostRecord,
  plan: VarietyPlan | null,
  neighbours: readonly PostRecord[],
  hint: string,
  allHints: readonly string[] = ALL_TITLE_HINTS,
): string[] {
  const errs: string[] = [];
  const near = neighbours.filter(
    (n) => n.platform === post.platform && !(n.date === post.date && n.theme === post.theme),
  );
  const dist = (n: PostRecord) => Math.abs(dayDiff(n.date, post.date));
  const at = (n: PostRecord) => `${n.date} ${n.theme}`;

  if (!post.repost) {
    const seen = new Map<string, number>();
    for (const t of post.slideTemplates) seen.set(t, (seen.get(t) ?? 0) + 1);
    if (post.slideTemplates.length <= SLIDE_TEMPLATES.length) {
      for (const [t, n] of seen) if (n > 1) errs.push(`slide template ${t} used ${n}× in one post`);
    }
    if (plan) {
      for (const t of seen.keys()) {
        if (!plan.template_pool.includes(t) && !post.offPool.includes(t)) {
          errs.push(
            `slide template ${t} is not in this post's template_pool (${plan.template_pool.join(" ")}) — pick from the pool, or give the slide an "off_pool" reason in selection.json`,
          );
        }
      }
    }
  }

  if (post.cover) {
    for (const n of near) {
      if (n.cover !== post.cover) continue;
      if (dist(n) <= 1) errs.push(`cover ${post.cover} is also on ${at(n)} (adjacent day)`);
      else if (n.theme === post.theme && dist(n) <= SAME_THEME_DAYS)
        errs.push(`cover ${post.cover} is also on ${at(n)} (same theme, the week before/after)`);
    }
  }

  if (post.platform !== "rednote") return errs;

  if (post.title !== null) {
    if (!post.title.includes(hint))
      errs.push(`title "${post.title}" does not contain the theme words "${hint}"`);
    const shape = titleShape(post.title, allHints);
    for (const n of near) {
      if (n.title && dist(n) <= TITLE_WINDOW_DAYS && titleShape(n.title, allHints) === shape)
        errs.push(`title shape "${shape}" repeats ${at(n)} ("${n.title}")`);
    }
  }

  if (post.body !== null) {
    for (const p of BURNED_PHRASES)
      if (p.re.test(post.body)) errs.push(`body uses the burned phrase ${p.label}`);
    const open = openingClause(post.body);
    const close = closingLine(post.body);
    for (const n of near) {
      if (!n.body || dist(n) > CAPTION_WINDOW_DAYS) continue;
      if (open.length >= 4 && openingClause(n.body) === open)
        errs.push(`opening line repeats ${at(n)}`);
      if (close.length >= 4 && closingLine(n.body) === close)
        errs.push(`closing line repeats ${at(n)} — reword the CTA (keep sgtoday.sg)`);
    }
    if (plan) {
      if (!post.bodyStyle) errs.push(`post.json body_style missing (plan: "${plan.body_style}")`);
      else if (post.bodyStyle === "numbered" && !KEYCAP.test(post.body))
        errs.push(`body_style "numbered" but the body has no 1️⃣ list`);
      else if (post.bodyStyle !== "numbered" && KEYCAP.test(post.body))
        errs.push(`body_style "${post.bodyStyle}" but the body is a 1️⃣ list`);
    }
    if (post.bodyStyle) {
      for (const n of near)
        if (dist(n) <= 1 && n.bodyStyle === post.bodyStyle)
          errs.push(`body_style "${post.bodyStyle}" is also on ${at(n)} (adjacent day)`);
    }
  }

  const tags = new Set(post.tags);
  for (const n of near) {
    if (dist(n) > TAG_WINDOW_DAYS) continue;
    const shared = n.tags.filter((t) => tags.has(t)).length;
    if (shared > MAX_SHARED_TAGS)
      errs.push(`${shared} tags shared with ${at(n)} (max ${MAX_SHARED_TAGS})`);
  }
  return errs;
}
