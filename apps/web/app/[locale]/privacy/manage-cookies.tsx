"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { NOTICE_STORAGE_KEY } from "@/lib/consent-state";

/**
 * "Reset cookie preferences" widget for /privacy. Clears the local
 * dismissal flag and downgrades GA4 `analytics_storage` back to `denied`
 * via Consent Mode v2. After clicking, the cookie notice will reappear
 * on the next page load (or after a refresh).
 */
export function ManageCookies() {
  const t = useTranslations("privacy");
  const [done, setDone] = useState(false);

  function reset() {
    try {
      localStorage.removeItem(NOTICE_STORAGE_KEY);
    } catch {
      // ignore (private mode / SSR)
    }
    (window as unknown as { gtag?: (...args: unknown[]) => void }).gtag?.("consent", "update", {
      analytics_storage: "denied",
    });
    setDone(true);
  }

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={reset}
        className="text-sm font-medium rounded-lg border border-[var(--color-border)] hover:border-[var(--color-orange)]/40 hover:text-[var(--color-orange)] px-3 py-1.5 transition-colors cursor-pointer"
      >
        {t("resetButton")}
      </button>
      {done ? (
        <p
          role="status"
          aria-live="polite"
          className="mt-2 text-sm text-[var(--color-text-secondary)]"
        >
          {t("resetDone")}
          <code>{t("resetDoneCode")}</code>
          {t("resetDonePost")}
        </p>
      ) : null}
    </div>
  );
}
