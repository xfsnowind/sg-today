"use client";

import { useTranslations } from "next-intl";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("common");
  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="text-center">
        <h2 className="text-xl font-semibold mb-2">{t("errorTitle")}</h2>
        <p className="text-[var(--color-text-muted)] text-sm mb-4">
          {error.message || t("errorBody")}
        </p>
        <button
          onClick={reset}
          className="px-4 py-2 rounded-lg bg-[var(--color-orange)] text-white text-sm font-medium hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-orange)]"
        >
          {t("tryAgain")}
        </button>
      </div>
    </div>
  );
}
