import type { AbstractIntlMessages } from "next-intl";
import { vi } from "vitest";
import en from "../../messages/en.json";
import zh from "../../messages/zh.json";

const CATALOGUES: Record<"en" | "zh", AbstractIntlMessages> = { en, zh };

/**
 * `t(key, values)` as a component calls it. The function is next-intl's own
 * translator, so `t.rich`, `t.has` and the rest work at run time.
 */
type Translate = (key: string, values?: Record<string, string | number | Date>) => string;

/**
 * A `next-intl` module for `vi.mock` that formats every key from the real
 * catalogue of `locale` with next-intl's own formatter, so a test reads the
 * copy a user reads, plurals and parameters included. A key the catalogue
 * lacks, or a message given too few parameters, throws instead of rendering a
 * fallback.
 *
 *   vi.mock("next-intl", () => import("./helpers/intl").then((m) => m.nextIntl("zh")));
 */
export async function nextIntl(locale: keyof typeof CATALOGUES = "en") {
  const { createTranslator } = await vi.importActual<typeof import("next-intl")>("next-intl");
  return {
    useLocale: () => locale,
    useTranslations: (namespace?: string) =>
      createTranslator({
        locale,
        messages: CATALOGUES[locale],
        namespace,
        onError: (error) => {
          throw error;
        },
      }) as unknown as Translate,
  };
}
