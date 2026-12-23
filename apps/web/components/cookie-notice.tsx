"use client";

import { useEffect, useState } from "react";
import { Link } from "@/i18n/navigation";
import { useTranslations } from "next-intl";
import { trackEvent } from "@sg-today/analytics";
import { NOTICE_STORAGE_KEY } from "@/lib/consent-state";

export function CookieNotice() {
  const t = useTranslations("cookie");
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      if (localStorage.getItem(NOTICE_STORAGE_KEY) !== "dismissed") {
        setVisible(true);
      }
    } catch {
      // ignore storage access errors (private mode, SSR fallback)
    }
  }, []);

  function dismiss() {
    trackEvent("cookie_notice_dismiss", {});
    // Consent Mode v2: upgrade analytics_storage now that the visitor has
    // acknowledged the notice. window.gtag is set up by GA4Script and the
    // inline consent-default snippet in layout.tsx; safe no-op when absent.
    (window as unknown as { gtag?: (...args: unknown[]) => void }).gtag?.("consent", "update", {
      analytics_storage: "granted",
    });
    try {
      localStorage.setItem(NOTICE_STORAGE_KEY, "dismissed");
    } catch {
      // ignore
    }
    setVisible(false);
  }

  if (!visible) return null;

  return (
    <div
      role="region"
      aria-label={t("ariaLabel")}
      className="fixed bottom-4 left-4 right-4 sm:right-auto sm:left-4 sm:max-w-md bg-white border border-[var(--color-border)] shadow-lg rounded-xl p-4 z-50"
    >
      {/*
        flex-row-reverse so the "Got it" button renders on the LEFT visually
        while keeping the DOM order text-then-button — screen readers still
        hear the explanation before the action. The button used to sit on
        the right of the notice and overlapped the scroll-to-top FAB at
        bottom-6 right-6, which made it impossible to tap on mobile.
      */}
      <div className="flex flex-row-reverse items-center gap-3">
        <p className="text-sm text-[var(--color-text-secondary)] flex-1">
          {t("messagePre")}{" "}
          <Link href="/privacy" className="text-[var(--color-orange)] hover:underline font-medium">
            {t("privacyLink")}
          </Link>
          {t("messagePost")}
        </p>
        <button
          type="button"
          onClick={dismiss}
          className="shrink-0 bg-[var(--color-orange)] text-white text-sm font-medium rounded-lg px-3 py-1.5 hover:opacity-90 transition-opacity cursor-pointer"
        >
          {t("accept")}
        </button>
      </div>
    </div>
  );
}
