"use client";

import { useState } from "react";

const STORAGE_KEY = "sg-today-cookie-notice";

/**
 * "Reset cookie preferences" widget for /privacy. Clears the local
 * dismissal flag and downgrades GA4 `analytics_storage` back to `denied`
 * via Consent Mode v2. After clicking, the cookie notice will reappear
 * on the next page load (or after a refresh).
 */
export function ManageCookies() {
  const [done, setDone] = useState(false);

  function reset() {
    try {
      localStorage.removeItem(STORAGE_KEY);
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
        Reset cookie preferences
      </button>
      {done ? (
        <p
          role="status"
          aria-live="polite"
          className="mt-2 text-sm text-[var(--color-text-secondary)]"
        >
          Done — analytics consent set to <code>denied</code>. Refresh the page to see the cookie
          notice again.
        </p>
      ) : null}
    </div>
  );
}
