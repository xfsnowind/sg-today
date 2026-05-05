import { formatMonthDay } from "@/lib/format-date";
import type { TimeDisplay } from "@/lib/exhibition-time";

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
  const { emoji, tone, text } = render(display);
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

function render(display: TimeDisplay): {
  emoji: string | null;
  tone: "red" | "orange" | "green" | null;
  text: string;
} {
  const locale = "en";
  switch (display.kind) {
    case "future":
      return {
        emoji: "🔜",
        tone: "green",
        text: `Opens ${formatMonthDay(display.opens, locale)}`,
      };
    case "urgent": {
      const dayWord = display.daysLeft === 1 ? "1 day" : `${display.daysLeft} days`;
      const wd = display.ends.toLocaleString("en-US", {
        weekday: "short",
        timeZone: "Asia/Singapore",
      });
      return { emoji: "🔥", tone: "red", text: `Last ${dayWord} · ends ${wd}` };
    }
    case "new": {
      const since =
        display.daysSinceOpen === 0
          ? "opened today"
          : display.daysSinceOpen === 1
            ? "opened yesterday"
            : `opened ${display.daysSinceOpen}d ago`;
      return { emoji: "✨", tone: "orange", text: `New · ${since}` };
    }
    case "daily":
      return { emoji: null, tone: null, text: "Daily" };
    case "limited":
      return {
        emoji: null,
        tone: null,
        text: `Until ${formatMonthDay(display.until, locale)} · ${display.daysLeft}d left`,
      };
  }
}
