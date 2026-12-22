import { describe, expect, it } from "vitest";
import { nextIntl } from "./intl";

describe("nextIntl", () => {
  it("formats a key from the locale's real catalogue, plural and parameters included", async () => {
    const en = (await nextIntl("en")).useTranslations("feedback.form");
    const zh = (await nextIntl("zh")).useTranslations("feedback.form");

    expect(en("fileTooLarge", { name: "a.pdf", count: 1, maxMb: 10 })).toBe(
      '"a.pdf" exceeds 10 MB — skipped',
    );
    expect(zh("fileTooLarge", { name: "a.pdf", count: 1, maxMb: 10 })).toBe(
      "「a.pdf」超过 10 MB — 已跳过",
    );
  });

  // A hand-written mock returned the key, so a component asking for a key
  // the catalogue lacks still rendered something a test could match.
  it("throws on a key the catalogue lacks", async () => {
    const t = (await nextIntl("en")).useTranslations("feedback.form");

    expect(() => t("noSuchKey")).toThrow(/noSuchKey/);
  });
});
