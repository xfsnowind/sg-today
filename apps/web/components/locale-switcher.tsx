"use client";

import { useLocale } from "next-intl";
import { usePathname, useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";

interface Props {
  variant: "nav" | "footer";
}

export function LocaleSwitcher({ variant }: Props) {
  const locale = useLocale() as Locale;
  const pathname = usePathname();
  const router = useRouter();
  const target: Locale = locale === "en" ? "zh" : "en";

  const handleClick = () => {
    document.cookie = `sg-locale=${target};path=/;max-age=31536000;SameSite=Lax`;
    // Filters live in the query string (?from/?to/?date/?category/?search) —
    // carry it (and any hash) across the locale switch instead of resetting
    // the view. Read at click time from location rather than
    // useSearchParams(), which would demand a Suspense boundary in the root
    // layout for a value only needed inside this handler.
    const qs = typeof window === "undefined" ? "" : window.location.search + window.location.hash;
    router.replace(`${pathname}${qs}`, { locale: target, scroll: false });
  };

  const label = target === "zh" ? "Switch to Chinese" : "Switch to English";
  const text = locale === "en" ? "中" : "EN";

  if (variant === "nav") {
    return (
      <button
        type="button"
        onClick={handleClick}
        aria-label={label}
        className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-orange)] transition-colors w-7 h-7 inline-flex items-center justify-center rounded-md border border-[var(--color-border)]"
      >
        {text}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label={label}
      className="text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-orange)] transition-colors whitespace-nowrap"
    >
      {text}
    </button>
  );
}
