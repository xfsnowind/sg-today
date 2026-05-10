"use client";

import { useLocale, useTranslations } from "next-intl";
import { formatMonthDay } from "@/lib/format-date";
import type { TimeDisplay } from "@/lib/exhibition-time";
import type { Locale } from "@/i18n/routing";

const TONE_CLASS = {
  red: "text-red-700",
  orange: "text-orange-700",
  green: "text-emerald-700",
} as const;

interface Props {
  display: TimeDisplay;
  suffix?: string;
}

export function ExhibitionTimeLine({ display, suffix }: Props) {
  const t = useTranslations("eventCard");
  const locale = useLocale() as Locale;
  const { emoji, tone, text } = render(display, t, locale);
  const toneClass = tone ? TONE_CLASS[tone] : "text-[var(--color-text-muted)]";
  return (
    <p className={`text-xs leading-snug truncate ${toneClass}`}>
      {emoji && (
        <span aria-hidden className="mr-1">
          {emoji}
        </span>
      )}
      <span className={display.kind === "urgent" ? "font-semibold" : ""}>{text}</span>
      {suffix && <span className="text-[var(--color-text-muted)] font-normal"> · {suffix}</span>}
    </p>
  );
}

function render(
  display: TimeDisplay,
  t: ReturnType<typeof useTranslations<"eventCard">>,
  locale: Locale,
): { emoji: string | null; tone: "red" | "orange" | "green" | null; text: string } {
  switch (display.kind) {
    case "future":
      return {
        emoji: "🔜",
        tone: "green",
        text: t("openingSoon", { date: formatMonthDay(display.opens, locale) }),
      };
    case "urgent": {
      if (display.daysLeft === 0) {
        return { emoji: "🔥", tone: "red", text: t("endsToday") };
      }
      if (display.daysLeft === 1) {
        return { emoji: "🔥", tone: "red", text: t("endsTomorrow") };
      }
      const wd = display.ends.toLocaleString(locale === "zh" ? "zh-Hans-SG" : "en-US", {
        weekday: "short",
        timeZone: "Asia/Singapore",
      });
      return {
        emoji: "🔥",
        tone: "red",
        text: t("lastChanceDays", { days: display.daysLeft, weekday: wd }),
      };
    }
    case "new": {
      const since =
        display.daysSinceOpen === 0
          ? t("openedToday")
          : display.daysSinceOpen === 1
            ? t("openedYesterday")
            : t("openedDaysAgo", { days: display.daysSinceOpen });
      return { emoji: "✨", tone: "orange", text: t("newOpened", { since }) };
    }
    case "daily":
      return { emoji: null, tone: null, text: t("daily") };
    case "limited":
      return {
        emoji: null,
        tone: null,
        text: t("until", { date: formatMonthDay(display.until, locale), days: display.daysLeft }),
      };
  }
}
