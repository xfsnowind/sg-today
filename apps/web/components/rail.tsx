"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { trackEvent } from "@sg-today/analytics";
import { RailHeader } from "./rail-header";

interface RailProps {
  /** The rail's words. Both rails have the same keys, except the count's. */
  namespace: "concertRail" | "exhibitionRail";
  icon: string;
  countLabel: string;
  /** The page that lists all of its events. */
  href: string;
  /**
   * The GA4 event of both links to that page. Every rail needs its own: under
   * one name GA4 counts the clicks of one rail as the other's.
   */
  seeAllEvent: string;
  /** How many events there are. */
  total: number;
  /** How many of them are on the rail. */
  shown: number;
  /** The cards, each in its `listitem`. */
  children: ReactNode;
}

/** The shell of a home rail: a header, the cards in a row that scrolls, and "+N more" at its end. */
export function Rail({
  namespace,
  icon,
  countLabel,
  href,
  seeAllEvent,
  total,
  shown,
  children,
}: RailProps) {
  const t = useTranslations(namespace);
  const remaining = total - shown;

  return (
    <section className="mb-6" aria-label={t("ariaLabel")}>
      <RailHeader
        icon={icon}
        title={t("title")}
        countLabel={countLabel}
        href={href}
        seeAllLabel={t("seeAll", { count: total })}
        onSeeAllClick={() =>
          trackEvent(seeAllEvent, { placement: "rail_header", remaining: total })
        }
      />

      <div
        role="list"
        aria-label={t("featuredAriaLabel")}
        className="flex items-stretch gap-2 overflow-x-auto snap-x snap-mandatory scroll-smooth pb-1 [scrollbar-width:thin] [-webkit-overflow-scrolling:touch]"
        style={{ scrollPaddingLeft: "16px" }}
      >
        {children}
        {remaining > 0 && (
          <div className="snap-start flex">
            <RailEndCard
              namespace={namespace}
              icon={icon}
              href={href}
              remaining={remaining}
              onClick={() => trackEvent(seeAllEvent, { placement: "rail_end", remaining })}
            />
          </div>
        )}
      </div>
    </section>
  );
}

function RailEndCard({
  namespace,
  icon,
  href,
  remaining,
  onClick,
}: Pick<RailProps, "namespace" | "icon" | "href"> & { remaining: number; onClick: () => void }) {
  const t = useTranslations(namespace);
  return (
    <Link
      href={href}
      onClick={onClick}
      aria-label={t("endCardAriaLabel", { remaining })}
      className="group relative flex flex-col h-full w-[200px] sm:w-[220px] shrink-0 rounded-xl overflow-hidden bg-white border border-[var(--color-border)] hover:shadow-md hover:-translate-y-0.5 hover:border-[var(--color-orange)] transition-all duration-200 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
    >
      <div className="relative aspect-[16/10] bg-gradient-to-br from-[var(--color-orange)]/15 via-[var(--color-surface-warm)] to-[var(--color-orange-light)]/25 flex items-center justify-center overflow-hidden">
        <span aria-hidden className="absolute -right-3 -bottom-2 text-7xl opacity-15 select-none">
          {icon}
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
