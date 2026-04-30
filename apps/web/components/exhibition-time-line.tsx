import type { TimeDisplay } from "@/lib/exhibition-time";

const TONE_CLASS = {
  red: "text-red-700",
  orange: "text-orange-700",
  green: "text-emerald-700",
} as const;

export function ExhibitionTimeLine({ display, suffix }: { display: TimeDisplay; suffix?: string }) {
  const tone = display.badge ? TONE_CLASS[display.badge.tone] : "text-[var(--color-text-muted)]";
  return (
    <p className={`text-xs leading-snug truncate ${tone}`}>
      {display.badge && (
        <span aria-hidden className="mr-1">
          {display.badge.emoji}
        </span>
      )}
      <span className={display.kind === "urgent" ? "font-semibold" : ""}>{display.text}</span>
      {suffix && <span className="text-[var(--color-text-muted)] font-normal"> · {suffix}</span>}
    </p>
  );
}
