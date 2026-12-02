import { defineRouting } from "next-intl/routing";

export const routing = defineRouting({
  locales: ["en", "zh"] as const,
  defaultLocale: "en",
  // English at /, Chinese at /zh/... — Decision 1.
  localePrefix: "as-needed",
  // Disable auto-detection so /accept-language never triggers a redirect — Decision 2.
  localeDetection: false,
});

export type Locale = (typeof routing.locales)[number];

/** The path a route has in `locale` ("/about" → "/zh/about", "/" → "/zh"). */
export function localizedPath(path: string, locale: Locale): string {
  if (locale === routing.defaultLocale) return path;
  return path === "/" ? `/${locale}` : `/${locale}${path}`;
}

/**
 * Build the alternates block for a route's metadata: the page's OWN canonical
 * plus the hreflang pair. Pass the path as it appears for the default English
 * locale (e.g., "/", "/about", "/events/today/music").
 *
 * The canonical is per locale. From 2026-05-06 to 2026-12-02 this helper
 * returned the English URL for both, which told search engines that every /zh
 * page was a duplicate of its English page; `scripts/check-prerender.mjs`
 * now fails the build on that.
 */
export function buildAlternates(
  canonicalPath: string,
  locale: Locale,
): {
  canonical: string;
  languages: { en: string; "zh-Hans": string; "x-default": string };
} {
  const en = canonicalPath;
  const zh = localizedPath(canonicalPath, "zh");
  return {
    canonical: localizedPath(canonicalPath, locale),
    languages: { en, "zh-Hans": zh, "x-default": en },
  };
}
