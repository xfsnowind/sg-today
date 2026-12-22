import { getTranslations } from "next-intl/server";
import { localizedPath, type Locale } from "@/i18n/routing";
import { generateRelatedLinks } from "@/lib/ssg-utils";
import {
  DATE_LABELS,
  CATEGORY_LABELS,
  type DateParam,
  type CategoryParam,
} from "@/lib/ssg-constants";

// `locale` is explicit — see BrowseAllNav.
export async function RelatedLinks({
  date,
  category,
  locale,
}: {
  date: string;
  category?: string;
  locale: Locale;
}) {
  const t = await getTranslations({ locale, namespace: "relatedLinks" });
  const { sameDateLinks, sameCategoryLinks } = generateRelatedLinks(date, category);

  if (sameDateLinks.length === 0 && sameCategoryLinks.length === 0) return null;

  const dateLabel = DATE_LABELS[date as DateParam] ?? date;
  const categoryLabel = category
    ? (CATEGORY_LABELS[category as CategoryParam] ?? category)
    : undefined;

  return (
    <nav aria-label={t("ariaLabel")} className="mx-auto max-w-5xl px-4 pb-12 pt-8">
      <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-gray-500">
        {t("heading")}
      </h2>

      {sameDateLinks.length > 0 && (
        <div className="mb-3">
          <h3 className="mb-2 text-xs font-medium text-gray-400">
            {t("otherCategories", { dateLabel })}
          </h3>
          <div className="flex flex-wrap gap-2">
            {sameDateLinks.map((link) => (
              <a
                key={link.href}
                href={localizedPath(link.href, locale)}
                className="rounded-full border border-gray-200 px-3 py-1 text-xs text-gray-600 transition-colors hover:border-orange-300 hover:text-orange-600"
              >
                {link.label}
              </a>
            ))}
          </div>
        </div>
      )}

      {sameCategoryLinks.length > 0 && (
        <div>
          <h3 className="mb-2 text-xs font-medium text-gray-400">
            {categoryLabel ? t("otherDates", { categoryLabel }) : t("otherDatesNoCategory")}
          </h3>
          <div className="flex flex-wrap gap-2">
            {sameCategoryLinks.map((link) => (
              <a
                key={link.href}
                href={localizedPath(link.href, locale)}
                className="rounded-full border border-gray-200 px-3 py-1 text-xs text-gray-600 transition-colors hover:border-orange-300 hover:text-orange-600"
              >
                {link.label}
              </a>
            ))}
          </div>
        </div>
      )}
    </nav>
  );
}
