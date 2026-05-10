"use client";

import { useState, useEffect } from "react";
import { useTranslations } from "next-intl";
import { trackEvent } from "@sg-today/analytics";

export function ScrollToTop() {
  const t = useTranslations("common");
  const [show, setShow] = useState(false);

  // Show whenever the user has scrolled past ~500px, including all the way
  // to the footer. The footer was reordered so its nav links live on the
  // left of the row — the FAB at bottom-6 right-6 only overlaps cosmetic
  // copyright text, so there's no need to hide it on the footer anymore.
  useEffect(() => {
    function onScroll() {
      setShow(window.scrollY > 500);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <button
      onClick={() => {
        trackEvent("scroll_to_top_click", {});
        window.scrollTo({ top: 0, behavior: "smooth" });
      }}
      className={`fixed bottom-6 right-6 z-50 p-3 rounded-full bg-[var(--color-orange)] text-white shadow-lg shadow-[var(--color-orange)]/25 hover:shadow-xl hover:scale-105 active:scale-95 transition-all duration-300 cursor-pointer ${
        show ? "opacity-100 translate-y-0" : "opacity-0 translate-y-4 pointer-events-none"
      }`}
      aria-label={t("backToTop")}
    >
      <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
        <path
          fillRule="evenodd"
          d="M14.707 12.707a1 1 0 01-1.414 0L10 9.414l-3.293 3.293a1 1 0 01-1.414-1.414l4-4a1 1 0 011.414 0l4 4a1 1 0 010 1.414z"
          clipRule="evenodd"
        />
      </svg>
    </button>
  );
}
