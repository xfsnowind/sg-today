import { getTranslations } from "next-intl/server";
import { localizedPath, type Locale } from "@/i18n/routing";

// Server-rendered "Browse all events" hub link grid (5 dates + 6 categories).
// Lifted out of home-client.tsx so the 11 hub links live in SSR HTML for
// non-JS crawlers. The matching client copy is hidden via `hideBrowseAll`.
// `locale` is explicit: on a prerendered page an implicit getTranslations
// falls back to English (see app/[locale]/layout.tsx).
export async function BrowseAllNav({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale, namespace: "browseAll" });

  const DATE_LINKS = [
    { href: "/events/today", labelKey: "today" as const },
    { href: "/events/tomorrow", labelKey: "tomorrow" as const },
    { href: "/events/weekend", labelKey: "thisWeekend" as const },
    { href: "/events/week", labelKey: "thisWeek" as const },
    { href: "/events/next-week", labelKey: "nextWeek" as const },
  ];

  const CATEGORY_LINKS = [
    { href: "/events/today/music", labelKey: "music" as const },
    { href: "/events/today/arts", labelKey: "arts" as const },
    { href: "/events/today/food", labelKey: "food" as const },
    { href: "/events/today/sports", labelKey: "sports" as const },
    { href: "/events/today/family", labelKey: "family" as const },
    { href: "/events/today/workshops", labelKey: "workshops" as const },
  ];

  return (
    <nav
      aria-label={t("ariaLabel")}
      className="max-w-[1200px] mx-auto px-6 sm:px-10 pt-6 pb-12 border-t border-[var(--color-border)] mt-4"
    >
      <h2 className="text-sm font-semibold uppercase tracking-wide text-[var(--color-text-muted)] mb-4">
        {t("heading")}
      </h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-12 gap-y-6">
        <div>
          <h3 className="text-xs font-medium text-[var(--color-text-muted)] mb-2">{t("byDate")}</h3>
          <div className="flex flex-wrap gap-2">
            {DATE_LINKS.map((l) => (
              <a
                key={l.href}
                href={localizedPath(l.href, locale)}
                className={LINK_CLS}
                data-browse-all="date"
              >
                {t(l.labelKey)}
              </a>
            ))}
          </div>
        </div>
        <div>
          <h3 className="text-xs font-medium text-[var(--color-text-muted)] mb-2">
            {t("byCategory")}
          </h3>
          <div className="flex flex-wrap gap-2">
            {CATEGORY_LINKS.map((l) => (
              <a
                key={l.href}
                href={localizedPath(l.href, locale)}
                className={LINK_CLS}
                data-browse-all="category"
              >
                {t(l.labelKey)}
              </a>
            ))}
          </div>
        </div>
      </div>
    </nav>
  );
}

const LINK_CLS =
  "text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:border-[var(--color-orange)]/40 hover:text-[var(--color-orange)] text-[var(--color-text-secondary)] transition-colors";
