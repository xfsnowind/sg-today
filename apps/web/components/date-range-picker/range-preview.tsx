import type { useTranslations } from "next-intl";
import type { IsoDay } from "@sg-today/types";
import type { Locale } from "@/i18n/routing";
import { formatMonthDay } from "@/lib/format-date";
import {
  dayToDate,
  type DraftPreview,
  type DraftStatus,
  type RangeBounds,
} from "@/lib/range-calendar";

interface RangePreviewProps {
  status: DraftStatus;
  preview: DraftPreview;
  bounds: RangeBounds;
  t: ReturnType<typeof useTranslations<"dateRange">>;
  locale: Locale;
}

/** Under the calendar: what the draft covers, or why it cannot be applied. */
export function RangePreview(props: RangePreviewProps) {
  return (
    <div className="px-4 pt-2.5 pb-3 min-h-[2rem]">
      <PreviewLine {...props} />
    </div>
  );
}

const ERROR = "text-xs font-semibold text-red-600";
const MUTED = "text-xs text-[var(--color-text-muted)]";
const DAYS = "text-xs text-[var(--color-text-secondary)]";
const STRONG = "font-semibold text-[var(--color-text-primary)]";

function PreviewLine({ status, preview, bounds: { min, max }, t, locale }: RangePreviewProps) {
  const label = (day: IsoDay) => formatMonthDay(dayToDate(day), locale);
  if (status === "inverted") return <p className={ERROR}>{t("errInvalidRange")}</p>;
  if (status === "outOfBounds") {
    return (
      <p className={ERROR}>
        {t("errOutOfBounds", { min: label(min), max: max ? label(max) : "" })}
      </p>
    );
  }
  switch (preview.kind) {
    case "pick":
      return <p className={MUTED}>{t("previewPickRange")}</p>;
    case "from":
      return <p className={MUTED}>{t("previewOpenFrom", { date: label(preview.from) })}</p>;
    case "until":
      return <p className={MUTED}>{t("previewEndBy", { date: label(preview.to) })}</p>;
    case "sameDay":
      return (
        <p className={DAYS}>
          <span className={STRONG}>
            {label(preview.day)} → {label(preview.day)}
          </span>{" "}
          <span className="text-[var(--color-text-muted)]">· {t("previewSameDay")}</span>
        </p>
      );
    case "span": {
      const { from, to, nights } = preview;
      return (
        <p className={DAYS}>
          <span className={STRONG}>
            {t("preview", { from: label(from), to: label(to), nights })}
          </span>
        </p>
      );
    }
  }
}
