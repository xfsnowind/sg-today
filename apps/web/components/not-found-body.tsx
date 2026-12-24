"use client";

import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";

/**
 * The site's 404 copy, used by both not-found pages: the boundary
 * `app/[locale]/not-found.tsx` that notFound() renders inside the [locale]
 * chrome, and `app/not-found.tsx` for a path that matches no route at all.
 *
 * A client component, so the copy comes from the nearest
 * NextIntlClientProvider, which names its locale. Every server call on a
 * prerendered page has to name the locale (app/[locale]/layout.tsx) and a
 * not-found page cannot: Next gives it no params, and a prerender has no
 * request to resolve one from, so `getTranslations("common")` here rendered
 * English copy under Chinese chrome (#356). The <Link> is the client one from
 * @/i18n/navigation for the same reason (#353).
 */
export function NotFoundBody() {
  const t = useTranslations("common");
  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="text-center">
        <h2 className="text-4xl font-bold mb-2">{t("notFoundHeading")}</h2>
        <p className="text-[var(--color-text-muted)] mb-4">{t("notFoundTitle")}</p>
        <Link href="/" className="text-sm font-medium text-[var(--color-orange)] hover:underline">
          {t("backHome")}
        </Link>
      </div>
    </div>
  );
}
