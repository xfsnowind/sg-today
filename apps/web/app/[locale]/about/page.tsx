import { Link } from "@/i18n/navigation";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { absoluteUrl, pageMetadata } from "@/lib/page-metadata";
import { SOURCE_COUNT } from "@/lib/source-utils";

import { BrowseAllNav } from "@/components/browse-all-nav";
import { Footer } from "@/components/footer";
import { PersonJsonLd, StaticBreadcrumbJsonLd } from "@/components/json-ld";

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
  const t = await getTranslations({ locale, namespace: "about" });
  return pageMetadata({
    locale,
    path: "/about",
    title: t("metaTitle"),
    description: t("metaDescription", { sources: SOURCE_COUNT }),
  });
}

export default async function AboutPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "about" });
  const tSeo = await getTranslations({ locale, namespace: "seo" });
  const tFooter = await getTranslations({ locale, namespace: "footer" });
  return (
    <div className="min-h-screen bg-[var(--color-surface)] flex flex-col">
      <StaticBreadcrumbJsonLd
        items={[
          { name: tSeo("breadcrumbHome"), url: absoluteUrl("/", locale) },
          { name: tFooter("about"), url: absoluteUrl("/about", locale) },
        ]}
      />
      {/*
        Person/founder schema (#104) — referenced from Organization.founder.
        Surfaces an E-E-A-T "Experience" axis to LLM crawlers and Google's
        knowledge panel without exposing PII on the visible page.
      */}
      <PersonJsonLd />
      <div className="flex-1 px-4 py-12">
        <div className="max-w-2xl mx-auto">
          <Link
            href="/"
            className="text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] transition-colors"
          >
            {t("backLink")}
          </Link>

          <h1 className="text-3xl font-bold mt-4 mb-3">{t("h1")}</h1>
          <p className="text-[var(--color-text-secondary)]">
            {t("introPre")}
            <strong>{t("introStrong")}</strong>
            {t("introPost")}
            <Link href="/faq" className="underline hover:text-[var(--color-orange)]">
              {t("introFaqLinkText")}
            </Link>
            {t("introPost2")}
          </p>

          <h2 className="text-xl font-semibold mt-10 mb-2">{t("whatWeDoH2")}</h2>
          <ul className="list-disc pl-6 text-[var(--color-text-secondary)] space-y-1">
            <li>{t("doItem1")}</li>
            <li>{t("doItem2")}</li>
            <li>{t("doItem3")}</li>
            <li>{t("doItem4")}</li>
          </ul>

          <h2 className="text-xl font-semibold mt-10 mb-2">{t("whatWeDontDoH2")}</h2>
          <ul className="list-disc pl-6 text-[var(--color-text-secondary)] space-y-1">
            <li>{t("dontItem1")}</li>
            <li>{t("dontItem2")}</li>
            <li>{t("dontItem3")}</li>
            <li>{t("dontItem4")}</li>
            <li>{t("dontItem5")}</li>
          </ul>

          <h2 className="text-xl font-semibold mt-10 mb-2">{t("questionsH2")}</h2>
          <p className="text-[var(--color-text-secondary)]">
            {t("questionsPre")}
            <Link href="/faq" className="text-[var(--color-orange)] hover:underline font-medium">
              {t("questionsFaqLinkText")}
            </Link>
            {t("questionsPost")}
          </p>

          <h2 className="text-xl font-semibold mt-10 mb-2">{t("touchH2")}</h2>
          <p className="text-[var(--color-text-secondary)]">
            {t("touchPre")}
            <Link
              href="/contact"
              className="text-[var(--color-orange)] hover:underline font-medium"
            >
              {t("touchContactLinkText")}
            </Link>
            {t("touchPost")}
          </p>

          <p className="text-[var(--color-text-secondary)] mt-3">
            {t("socialPre")}
            <a
              href="https://www.instagram.com/sgtodaysg/"
              target="_blank"
              rel="me noopener noreferrer"
              className="text-[var(--color-orange)] hover:underline font-medium"
            >
              {t("socialInstagramLinkText")}
            </a>
            {t("socialMid1")}
            <a
              href="https://www.facebook.com/profile.php?id=61589266501043"
              target="_blank"
              rel="me noopener noreferrer"
              className="text-[var(--color-orange)] hover:underline font-medium"
            >
              {t("socialFacebookLinkText")}
            </a>
            {t("socialMid")}
            <a
              href="https://www.xiaohongshu.com/user/profile/6990235d000000002101375b"
              target="_blank"
              rel="me noopener noreferrer"
              className="text-[var(--color-orange)] hover:underline font-medium"
            >
              {t("socialXhsLinkText")}
            </a>
            {t("socialPost")}
          </p>
        </div>
      </div>
      <BrowseAllNav locale={locale} />
      <Footer />
    </div>
  );
}
