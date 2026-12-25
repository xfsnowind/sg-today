"use client";

import { useTranslations } from "next-intl";
import { SOURCE_COUNT } from "@/lib/source-utils";

// Server-rendered H1 + tight stat-row subtitle.
// Mounted on `/`, `/events/[date]`, `/events/[date]/[category]` so non-JS LLM
// crawlers and Google's first pass see the H1 + a citable single-sentence fact
// without depending on client hydration. The matching client copy in
// home-client.tsx is hidden via `hideHero` to avoid double-render.
//
// SG Today is an indexing page — it surfaces what's on, it does not compare
// pricing across providers. The hero deliberately reports a single statistic
// (total event count) and lets each event card carry its own price detail.

type TFunction = (key: string, params?: Record<string, unknown>) => string;
type TFunctionWithRich = TFunction & {
  rich: (key: string, params?: Record<string, unknown>) => React.ReactNode;
};

/** Sync inner component — used directly in tests via mock. */
export function HeroSummaryInner({
  t,
  totalCount,
  variant,
  dateLabel,
  categoryLabel,
}: {
  t: TFunctionWithRich;
  totalCount: number;
  variant: "home" | "date" | "date-category";
  dateLabel: string;
  categoryLabel?: string;
}) {
  const heading =
    variant === "home"
      ? t.rich("whatsOnHome", {
          dateLabel: dateLabel.toLowerCase(),
          span: (chunks: React.ReactNode) => (
            <span className="text-[var(--color-orange)]">{chunks}</span>
          ),
        })
      : variant === "date"
        ? t.rich("singaporeEvents", {
            dateLabel,
            span: (chunks: React.ReactNode) => (
              <span className="text-[var(--color-orange)]">{chunks}</span>
            ),
          })
        : t.rich("categoryEvents", {
            categoryLabel,
            dateLabel,
            span: (chunks: React.ReactNode) => (
              <span className="text-[var(--color-orange)]">{chunks}</span>
            ),
          });

  return (
    <div className="max-w-[1200px] mx-auto px-4 sm:px-10 pt-10 pb-2">
      <h1 className="font-[family-name:var(--font-display)] text-4xl sm:text-5xl font-black tracking-tight leading-[1.1]">
        {heading}
        {totalCount > 0 && (
          // Inline stat tail — sits at the end of the H1's last wrapped line
          // on every viewport. aria-hidden because the citation sr-only
          // sentence below already conveys the count to screen readers; we
          // don't want SR to hear "42" twice.
          <span
            aria-hidden
            className="ml-2 sm:ml-3 align-baseline whitespace-nowrap font-normal tracking-normal text-base sm:text-lg text-[var(--color-text-secondary)]"
          >
            <span className="font-bold text-[var(--color-green)] tabular-nums">{totalCount}</span>{" "}
            <span>{t("eventsWord", { count: totalCount })}</span>
          </span>
        )}
      </h1>
      {totalCount === 0 && (
        <p className="mt-3 text-base text-[var(--color-text-secondary)]">
          {t("noEvents", { dateLabel: dateLabel.toLowerCase() })}
        </p>
      )}
      {totalCount > 0 && (
        // Citation-friendly sentence for LLM crawlers and search engines.
        // Visually hidden but in DOM, so GPTBot/ClaudeBot/PerplexityBot and
        // Google can quote it without competing with the visible stat row.
        // `data-speakable` flags this paragraph for the page's
        // SpeakableSpecification (#102) so voice assistants and AI overviews
        // pick it as the answer. Mirrors the visible "indexing page, no price
        // comparison" stance.
        <p className="sr-only" data-speakable>
          {variant === "date-category" && categoryLabel
            ? t("citationCategory", {
                count: totalCount,
                categoryLabel: categoryLabel.toLowerCase(),
                dateLabel: dateLabel.toLowerCase(),
                sources: SOURCE_COUNT,
              })
            : t("citationDefault", {
                count: totalCount,
                dateLabel: dateLabel.toLowerCase(),
                sources: SOURCE_COUNT,
              })}
        </p>
      )}
    </div>
  );
}

/** Client component — uses useTranslations hook and delegates to HeroSummaryInner. */
export function HeroSummary({
  totalCount,
  variant,
  dateLabel,
  categoryLabel,
}: {
  totalCount: number;
  variant: "home" | "date" | "date-category";
  dateLabel: string;
  categoryLabel?: string;
}) {
  const rawT = useTranslations("hero");
  const t = rawT as unknown as TFunctionWithRich;

  return (
    <HeroSummaryInner
      t={t}
      totalCount={totalCount}
      variant={variant}
      dateLabel={dateLabel}
      categoryLabel={categoryLabel}
    />
  );
}
