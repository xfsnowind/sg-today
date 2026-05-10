"use client";

import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { trackEvent } from "@sg-today/analytics";

export function ExhibitionEndCard({
  remaining,
  href = "/exhibitions",
}: {
  remaining: number;
  href?: string;
}) {
  const t = useTranslations("exhibitionRail");
  return (
    <Link
      href={href}
      onClick={() => trackEvent("exhibition_see_all_click", { placement: "rail_end", remaining })}
      aria-label={t("endCardAriaLabel", { remaining })}
      className="group relative flex flex-col h-full w-[200px] sm:w-[220px] shrink-0 rounded-xl overflow-hidden bg-white border border-[var(--color-border)] hover:shadow-md hover:-translate-y-0.5 hover:border-[var(--color-orange)] transition-all duration-200 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
    >
      <div className="relative aspect-[16/10] bg-gradient-to-br from-[var(--color-orange)]/15 via-[var(--color-surface-warm)] to-[var(--color-orange-light)]/25 flex items-center justify-center overflow-hidden">
        <span aria-hidden className="absolute -right-3 -bottom-2 text-7xl opacity-15 select-none">
          🏛️
        </span>
        <div className="relative flex flex-col items-center gap-0.5">
          <span className="text-3xl sm:text-4xl font-[family-name:var(--font-display)] font-extrabold text-[var(--color-orange)] leading-none">
            +{remaining}
          </span>
          <span className="text-[9px] uppercase tracking-[0.12em] font-bold text-[var(--color-orange)]/80">
            {t("more")}
          </span>
        </div>
      </div>
      <div className="p-2 sm:p-2.5 flex-1 flex flex-col justify-center">
        <p className="text-[13px] font-semibold leading-snug text-[var(--color-text-primary)] group-hover:text-[var(--color-orange)] transition-colors">
          {t("browseAll")}
        </p>
        <p className="text-[10px] text-[var(--color-text-muted)] mt-0.5 inline-flex items-center gap-1">
          {t("openFullGuide")}
          <span
            aria-hidden
            className="group-hover:translate-x-0.5 transition-transform duration-200 motion-reduce:transition-none"
          >
            →
          </span>
        </p>
      </div>
    </Link>
  );
}
