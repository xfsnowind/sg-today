import { Link } from "@/i18n/navigation";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { absoluteUrl, pageMetadata } from "@/lib/page-metadata";
import { ContactForm } from "./contact-form";
import { Footer } from "@/components/footer";
import { BrowseAllNav } from "@/components/browse-all-nav";
import { StaticBreadcrumbJsonLd } from "@/components/json-ld";

// Prerendered, like every other public page. Until 2026-12-07 it read
// searchParams (?category=) on the server, which made it edge SSR — and on the
// edge runtime Next streams an SSR page's <title> and canonical into <body>,
// whatever the user agent. Google ignores a canonical there, so all six
// /contact?category= URLs were "Duplicate without user-selected canonical".
// The form reads ?category= itself; scripts/check-prerender.mjs gates both.
export const dynamic = "force-static";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "contact" });
  return pageMetadata({
    locale,
    path: "/contact",
    title: t("metaTitle"),
    description: t("metaDescription"),
  });
}

interface ContactPageProps {
  params: Promise<{ locale: Locale }>;
}

export default async function ContactPage({ params }: ContactPageProps) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "contact" });
  const tSeo = await getTranslations({ locale, namespace: "seo" });
  const tFooter = await getTranslations({ locale, namespace: "footer" });
  return (
    <div className="min-h-screen bg-[var(--color-surface)] flex flex-col">
      <StaticBreadcrumbJsonLd
        items={[
          { name: tSeo("breadcrumbHome"), url: absoluteUrl("/", locale) },
          { name: tFooter("contact"), url: absoluteUrl("/contact", locale) },
        ]}
      />
      <div className="flex-1 px-4 py-12">
        <div className="max-w-xl mx-auto">
          <div className="mb-8">
            <Link
              href="/"
              className="text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] transition-colors"
            >
              {t("backLink")}
            </Link>
            <h1 className="text-2xl font-bold mt-3 mb-1">{t("h1")}</h1>
            <p className="text-[var(--color-text-secondary)] text-sm">{t("intro")}</p>
          </div>

          <ContactForm />

          <div className="mt-6 text-xs text-[var(--color-text-muted)] text-center">
            {t("emailFallbackPre")}
            <a href="mailto:ops@sgtoday.sg" className="underline">
              ops@sgtoday.sg
            </a>
            {t("emailFallbackPost")}
          </div>
        </div>
      </div>
      <BrowseAllNav locale={locale} />
      <Footer />
    </div>
  );
}
