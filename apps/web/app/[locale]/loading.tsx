"use client";

import { useTranslations } from "next-intl";

// A client component, so the copy comes from the [locale] layout's
// NextIntlClientProvider, which names its locale. Next gives a loading
// fallback no `params`, and a prerender has no request to resolve a locale
// from, so `getTranslations("common")` here put "Loading events..." into every
// /zh page (#356).
export default function Loading() {
  const t = useTranslations("common");
  return (
    <div className="min-h-screen flex items-center justify-center">
      <p className="text-[var(--color-text-muted)] text-lg">{t("loadingEvents")}</p>
    </div>
  );
}
