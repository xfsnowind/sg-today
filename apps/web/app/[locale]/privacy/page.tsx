import { Link } from "@/i18n/navigation";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { absoluteUrl, pageMetadata } from "@/lib/page-metadata";

import { Footer } from "@/components/footer";
import { BrowseAllNav } from "@/components/browse-all-nav";
import { StaticBreadcrumbJsonLd } from "@/components/json-ld";
import { ManageCookies } from "./manage-cookies";

// Prerendered at build time, never per request (Workers Free-plan CPU cap).
// Rules, the next-on-pages patch and the build gate: docs/deployment-and-ops.md
// → "Prerendered pages".
export const dynamic = "force-static";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "privacy" });
  return pageMetadata({
    locale,
    path: "/privacy",
    title: t("metaTitle"),
    description: t("metaDescription"),
  });
}

export default async function PrivacyPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "privacy" });
  const tSeo = await getTranslations({ locale, namespace: "seo" });
  const tFooter = await getTranslations({ locale, namespace: "footer" });
  return (
    <div className="min-h-screen bg-[var(--color-surface)] flex flex-col">
      <StaticBreadcrumbJsonLd
        items={[
          { name: tSeo("breadcrumbHome"), url: absoluteUrl("/", locale) },
          { name: tFooter("privacy"), url: absoluteUrl("/privacy", locale) },
        ]}
      />
      <div className="flex-1 px-4 py-12">
        <div className="max-w-2xl mx-auto">
          <Link
            href="/"
            className="text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] transition-colors"
          >
            {t("backLink")}
          </Link>

          <h1 className="text-3xl font-bold mt-4 mb-3">{t("h1")}</h1>
          <p className="text-[var(--color-text-secondary)]">{t("intro")}</p>

          <h2 className="text-xl font-semibold mt-10 mb-2">{t("collectH2")}</h2>
          <p className="text-[var(--color-text-secondary)]">
            {t("collectPara")}
            <code>{t("collectGaCookie1")}</code>
            {t("collectGaMid")}
            <code>{t("collectGaCookie2")}</code>
            {t("collectGaPost")}
          </p>
          <p className="text-[var(--color-text-secondary)] mt-3">{t("collectCfPara")}</p>
          <p className="text-[var(--color-text-secondary)] mt-3">{t("collectBadgePara")}</p>
          <p className="text-[var(--color-text-secondary)] mt-3">{t("collectConsentPara")}</p>

          <h2 className="text-xl font-semibold mt-10 mb-2">{t("cookiesH2")}</h2>
          <ul className="list-disc pl-6 text-[var(--color-text-secondary)] space-y-1">
            <li>
              <code>_ga</code> / <code>_ga_*</code>
              {t("cookiesItem")}
            </li>
          </ul>

          <h2 className="text-xl font-semibold mt-10 mb-2">{t("formsH2")}</h2>
          <p className="text-[var(--color-text-secondary)]">{t("formsPara")}</p>

          <h2 className="text-xl font-semibold mt-10 mb-2">{t("rightsH2")}</h2>
          <p className="text-[var(--color-text-secondary)]">
            {t("rightsPre")}
            <a
              href="mailto:ops@sgtoday.sg"
              className="text-[var(--color-orange)] hover:underline font-medium"
            >
              {t("rightsEmailLinkText")}
            </a>
            {t("rightsPost")}
          </p>

          <h2 className="text-xl font-semibold mt-10 mb-2">{t("manageH2")}</h2>
          <p className="text-[var(--color-text-secondary)]">{t("managePara")}</p>
          <ManageCookies />

          <h2 className="text-xl font-semibold mt-10 mb-2">{t("updatesH2")}</h2>
          <p className="text-[var(--color-text-secondary)]">{t("updatesPara")}</p>
        </div>
      </div>
      <BrowseAllNav locale={locale} />
      <Footer />
    </div>
  );
}
