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
