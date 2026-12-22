import type { AbstractIntlMessages } from "next-intl";
import { vi } from "vitest";
import en from "../../messages/en.json";
import zh from "../../messages/zh.json";

const CATALOGUES: Record<"en" | "zh", AbstractIntlMessages> = { en, zh };
type Locale = keyof typeof CATALOGUES;

/**
 * `t(key, values)` as a component calls it. The function is next-intl's own
 * translator, so `t.rich`, `t.has` and the rest work at run time.
 */
type Translate = (key: string, values?: Record<string, string | number | Date>) => string;

async function translatorFor(locale: Locale) {
  const { createTranslator } = await vi.importActual<typeof import("next-intl")>("next-intl");
  return (namespace?: string) =>
    createTranslator({
      locale,
      messages: CATALOGUES[locale],
      namespace,
      onError: (error) => {
        throw error;
      },
    }) as unknown as Translate;
}

/**
 * A `next-intl` module for `vi.mock` that formats every key from the real
 * catalogue of `locale` with next-intl's own formatter, so a test reads the
 * copy a user reads, plurals and parameters included. A key the catalogue
 * lacks, or a message given too few parameters, throws instead of rendering a
 * fallback.
 *
 *   vi.mock("next-intl", () => import("./helpers/intl").then((m) => m.nextIntl("zh")));
 */
export async function nextIntl(locale: Locale = "en") {
  const translate = await translatorFor(locale);
  return {
    useLocale: () => locale,
    useTranslations: (namespace?: string) => translate(namespace),
  };
}

/**
 * A `next-intl/server` module for `vi.mock`, over the same real catalogues and
 * with the same errors. A prerendered page must name its locale in every
 * server call (see app/[locale]/layout.tsx), so a `getTranslations` call
 * without one throws.
 *
 *   vi.mock("next-intl/server", () => import("./helpers/intl").then((m) => m.nextIntlServer()));
 */
export async function nextIntlServer() {
  const translate = { en: await translatorFor("en"), zh: await translatorFor("zh") };
  return {
    getTranslations: async (options?: { locale?: Locale; namespace?: string }) => {
      const locale = options?.locale;
      if (!locale || !(locale in translate)) {
        throw new Error(`getTranslations needs a locale, got ${JSON.stringify(options)}`);
      }
      return translate[locale](options.namespace);
    },
  };
}
