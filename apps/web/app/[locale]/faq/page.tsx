import { Link } from "@/i18n/navigation";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { absoluteUrl, pageMetadata } from "@/lib/page-metadata";
import { FAQ_SECTIONS as FAQ_EN } from "./faq-data.en";
import { FAQ_SECTIONS as FAQ_ZH } from "./faq-data.zh";
import { Footer } from "@/components/footer";
import { BrowseAllNav } from "@/components/browse-all-nav";
import { FaqAnchor } from "@/components/faq-anchor";
import { FaqDetails } from "@/components/faq-details";
import { FAQPageJsonLd, StaticBreadcrumbJsonLd } from "@/components/json-ld";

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
  const t = await getTranslations({ locale, namespace: "faq" });
  return pageMetadata({
    locale,
    path: "/faq",
    title: t("metaTitle"),
    description: t("metaDescription"),
  });
}

export default async function FaqPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "faq" });
  const tSeo = await getTranslations({ locale, namespace: "seo" });
  const tFooter = await getTranslations({ locale, namespace: "footer" });

  const FAQ_SECTIONS = locale === "zh" ? FAQ_ZH : FAQ_EN;

  const faqItems = FAQ_SECTIONS.flatMap((section) =>
    section.items.map((item) => ({
      id: item.id,
      question: item.question,
      plainAnswer: item.plainAnswer,
    })),
  );

  return (
    <div className="min-h-screen bg-[var(--color-surface)] flex flex-col">
      <FAQPageJsonLd items={faqItems} locale={locale} />
      <StaticBreadcrumbJsonLd
        items={[
          { name: tSeo("breadcrumbHome"), url: absoluteUrl("/", locale) },
          { name: tFooter("faq"), url: absoluteUrl("/faq", locale) },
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
          <p className="text-[var(--color-text-secondary)] mb-2">
            {t("subtitlePre")}
            <code className="text-xs bg-[var(--color-surface-warm)] px-1 py-0.5 rounded">
              {t("subtitleCode")}
            </code>
            {t("subtitlePost")}
          </p>
          <p className="text-sm text-[var(--color-text-muted)]">
            {t("subtitleAboutPre")}
            <Link href="/about" className="underline hover:text-[var(--color-orange)]">
              {t("subtitleAboutLinkText")}
            </Link>
            {t("subtitleAboutMid")}
            <Link href="/contact" className="underline hover:text-[var(--color-orange)]">
              {t("subtitleContactLinkText")}
            </Link>
            {t("subtitleAboutPost")}
          </p>

          {FAQ_SECTIONS.map((section) => (
            <section key={section.id} className="mt-12">
              <h2 id={section.id} className="scroll-mt-20 text-xl font-semibold mb-1">
                {section.title}
              </h2>
              {section.description && (
                <p className="text-sm text-[var(--color-text-muted)] mb-4">{section.description}</p>
              )}
              <div className="flex flex-col gap-2">
                {section.items.map((item) => (
                  <FaqDetails key={item.id} id={item.id} question={item.question}>
                    {item.answer}
                  </FaqDetails>
                ))}
              </div>
            </section>
          ))}

          <div className="mt-16 p-5 bg-[var(--color-surface-warm)] border border-[var(--color-border)] rounded-xl text-sm text-[var(--color-text-secondary)]">
            <strong>{t("notFoundPre")}</strong>
            <Link
              href="/contact"
              className="text-[var(--color-orange)] hover:underline font-medium"
            >
              {t("notFoundLinkText")}
            </Link>
            {t("notFoundPost")}
          </div>
        </div>
      </div>
      <FaqAnchor />
      <BrowseAllNav locale={locale} />
      <Footer />
    </div>
  );
}
