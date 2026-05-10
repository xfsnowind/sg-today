// Localize event titles for Xiaohongshu (rednote) slides.
//
// No external translation API. Strategy:
// 1. Caller may provide a translation override (keyed by source_url or title).
// 2. Title already mostly Chinese → keep as-is.
// 3. Title is mixed CJK + Latin (typical for SG bilingual posters) → extract the
//    CJK segment so we don't render Pinyin on slides.
// 4. Otherwise → fall back to the original English (caller can hand-translate
//    via the override map between runs).

const CJK = /[一-鿿]/;

export function isMostlyChinese(title: string): boolean {
  const cjk = (title.match(/[一-鿿]/g) ?? []).length;
  const latin = (title.match(/[a-zA-Z]/g) ?? []).length;
  return cjk > 0 && cjk >= latin;
}

export function extractChineseSegment(title: string): string | null {
  // Walk space-separated tokens and keep the leading run of CJK-bearing ones.
  // Stop at the first Latin-only token after we've seen CJK — avoids dragging
  // the Pinyin/translation half of bilingual titles like "余天《歌王之王》2026演唱会 Yu Tian – ...".
  const tokens = title.split(/\s+/);
  const out: string[] = [];
  for (const tok of tokens) {
    if (CJK.test(tok)) {
      out.push(tok);
    } else if (out.length > 0) {
      break;
    }
  }
  if (out.length === 0) return null;
  const joined = out.join(" ");
  const cjkCount = (joined.match(/[一-鿿]/g) ?? []).length;
  if (cjkCount < 2) return null;
  return joined;
}

const DAY_MAP: Record<string, string> = {
  Mon: "周一",
  Tue: "周二",
  Wed: "周三",
  Thu: "周四",
  Fri: "周五",
  Sat: "周六",
  Sun: "周日",
};

export function localizeTimeZh(time: string): string {
  // "Sat, 9:30 am" → "周六 上午 9:30"
  const m = time.match(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s*(\d{1,2}:\d{2})\s*(am|pm)$/i);
  if (!m) return time;
  const day = DAY_MAP[m[1]] ?? m[1];
  const hhmm = m[2];
  const meridiem = m[3].toLowerCase() === "am" ? "上午" : "下午";
  return `${day} ${meridiem} ${hhmm}`;
}

export interface TitleResolverInput {
  title: string;
  sourceUrl?: string;
}

export type TitleOverrides = Record<string, string>;

export function resolveTitleZh(input: TitleResolverInput, overrides: TitleOverrides = {}): string {
  // 1. exact match by source_url
  if (input.sourceUrl && overrides[input.sourceUrl]) return overrides[input.sourceUrl];
  // 2. exact match by original title
  if (overrides[input.title]) return overrides[input.title];
  // 3. already Chinese
  if (isMostlyChinese(input.title)) return input.title;
  // 4. mixed CJK+Latin — extract Chinese portion
  const cjk = extractChineseSegment(input.title);
  if (cjk) return cjk;
  // 5. fallback: return original (caller can add an override and re-run)
  return input.title;
}
