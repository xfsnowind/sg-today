import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { GA4Script } from "@/components/ga4-script";
import { AnalyticsInit } from "@/components/analytics-init";
import { OrganizationJsonLd, WebsiteJsonLd } from "@/components/json-ld";
import { Nav } from "@/components/nav";
import { RenderClockProvider } from "@/lib/render-clock";
import { routing, buildAlternates, type Locale } from "@/i18n/routing";

// <html>/<body>, fonts, globals.css and the consent-default <script> live in
// the root layout. This [locale] layer adds public-only chrome (Nav,
// JSON-LD, NextIntl provider, GA4) on top — admin pages skip all of it.

const BASE_URL = "https://sgtoday.sg";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "metadata" });
  return {
    metadataBase: new URL(BASE_URL),
    title: { default: t("siteTitle"), template: `%s | ${t("siteShortName")}` },
    description: t("siteDescription"),
    keywords: [
      "things to do in Singapore",
      "Singapore events today",
      "free events Singapore",
      "Singapore weekend activities",
      "Singapore concerts",
      "family events Singapore",
    ],
    authors: [{ name: "SG Today", url: BASE_URL }],
    creator: "SG Today",
    publisher: "SG Today",
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        "max-image-preview": "large",
        "max-snippet": -1,
        "max-video-preview": -1,
      },
    },
    ...(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION && {
      verification: { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION },
    }),
    alternates: buildAlternates("/"),
    openGraph: {
      type: "website",
      locale: locale === "zh" ? "zh_CN" : "en_SG",
      url: BASE_URL,
      siteName: t("siteShortName"),
      title: t("siteTitle"),
      description: t("siteDescription"),
    },
    twitter: {
      card: "summary_large_image",
      title: t("siteTitle"),
      description: t("siteDescription"),
    },
  };
}

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!routing.locales.includes(locale as Locale)) {
    notFound();
  }
  // The locale is passed EXPLICITLY, here and in every [locale] page and the
  // server components they render. A prerendered page has no request, so an
  // implicit next-intl call cannot read the locale the middleware sets and
  // falls back to English — every /zh page built at build time had English
  // chrome (production /zh/events/today, 2026-12-02). setRequestLocale is not
  // enough: Next renders loading.tsx before this segment's params resolve, its
  // implicit getTranslations caches English for the request first, and
  // getLocale() still said "en" right after setRequestLocale("zh").
  // scripts/check-prerender.mjs fails the build if a /zh page regresses.
  const messages = await getMessages({ locale });
  const ga4Id = process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID;

  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      {/* The server's render time — the BUILD time on a prerendered page —
          so the hydrating render reproduces the HTML (lib/render-clock.tsx). */}
      <RenderClockProvider renderedAt={Date.now()}>
        <OrganizationJsonLd />
        <WebsiteJsonLd locale={locale as Locale} />
        {/* Nav lives in the layout so Next.js Suspense fallback
          (loading.tsx) only replaces page content, not the chrome —
          issue #30. Nav self-skips on /admin* via usePathname.
          The Suspense wrapper is required because <SearchBar> reads
          useSearchParams(); without it Next.js fails to prerender
          static pages like /_not-found. */}
        <Suspense fallback={null}>
          <Nav />
        </Suspense>
        {children}
        {ga4Id && <GA4Script measurementId={ga4Id} />}
        {ga4Id && <AnalyticsInit />}
      </RenderClockProvider>
    </NextIntlClientProvider>
  );
}
