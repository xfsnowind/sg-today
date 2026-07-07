import type { Locale } from "@/i18n/routing";

const SGT = "Asia/Singapore";

/**
 * BCP-47 tag for Intl formatting — the site's two locales map onto the
 * Singapore variants. One definition for the ternary that had been
 * copy-pasted across the codebase (PR #46 review F15).
 */
export function localeToBCP47(locale: Locale): "zh-Hans-SG" | "en-SG" {
  return locale === "zh" ? "zh-Hans-SG" : "en-SG";
}

export function formatMonthDay(date: Date, locale: Locale): string {
  if (locale === "zh") {
    // zh-Hans-SG → "6月23日"
    return new Intl.DateTimeFormat("zh-Hans-SG", {
      month: "long",
      day: "numeric",
      timeZone: SGT,
    }).format(date);
  }
  // en-SG short → "23 Jun"
  return new Intl.DateTimeFormat("en-SG", {
    month: "short",
    day: "numeric",
    timeZone: SGT,
  }).format(date);
}

export function formatDateRange(from: Date, to: Date, locale: Locale): string {
  return `${formatMonthDay(from, locale)} → ${formatMonthDay(to, locale)}`;
}

/**
 * Render a relative-day string. Positive `days` = past ("opened 3d ago" / "3 天前开放").
 * Negative `days` = future ("opens in 5d" / "5 天后开放").
 */
export function formatRelativeDays(
  days: number,
  locale: Locale,
  _verb: "opened" | "opens",
): string {
  const isPast = days >= 0;
  const abs = Math.abs(days);
  if (locale === "zh") {
    return isPast ? `${abs} 天前开放` : `${abs} 天后开放`;
  }
  // English: tense implied by past/future direction
  return isPast ? `opened ${abs}d ago` : `opens in ${abs}d`;
}
