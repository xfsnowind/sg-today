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

/**
 * Build the alternates.languages block for a route's metadata.
 * Pass the path as it appears for the default English locale (e.g., "/", "/about", "/events/today/music").
 */
export function buildAlternates(canonicalPath: string): {
  canonical: string;
  languages: { en: string; "zh-Hans": string; "x-default": string };
} {
  const en = canonicalPath;
  const zh = canonicalPath === "/" ? "/zh" : `/zh${canonicalPath}`;
  return {
    canonical: en,
    languages: { en, "zh-Hans": zh, "x-default": en },
  };
}
