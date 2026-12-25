import { Fragment, Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { GA4Script } from "@/components/ga4-script";
import { AnalyticsInit } from "@/components/analytics-init";
import { OrganizationJsonLd, WebsiteJsonLd } from "@/components/json-ld";
import { Nav } from "@/components/nav";
import { HtmlLang } from "@/components/html-lang";
import { RenderClockProvider } from "@/lib/render-clock";
import { localeToBCP47 } from "@/lib/format-date";
import { SITE_URL, absoluteUrl } from "@/lib/page-metadata";
import { SOURCE_COUNT } from "@/lib/source-utils";
import { routing, buildAlternates, type Locale } from "@/i18n/routing";

// <html>/<body>, fonts, globals.css and the consent-default <script> live in
// the root layout. This [locale] layer adds public-only chrome (Nav,
// JSON-LD, NextIntl provider, GA4) on top — admin pages skip all of it.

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
    metadataBase: new URL(SITE_URL),
    title: { default: t("siteTitle"), template: `%s | ${t("siteShortName")}` },
    description: t("siteDescription", { sources: SOURCE_COUNT }),
    keywords: [
      "things to do in Singapore",
      "Singapore events today",
      "free events Singapore",
      "Singapore weekend activities",
      "Singapore concerts",
      "family events Singapore",
    ],
    authors: [{ name: "SG Today", url: SITE_URL }],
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
    alternates: buildAlternates("/", locale),
    openGraph: {
      type: "website",
      locale: locale === "zh" ? "zh_CN" : "en_SG",
      url: absoluteUrl("/", locale),
      siteName: t("siteShortName"),
      title: t("siteTitle"),
      description: t("siteDescription", { sources: SOURCE_COUNT }),
    },
    // No title or description: every page would keep them on X. Next fills them,
    // and the picture, from the page's openGraph.
    twitter: { card: "summary_large_image" },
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
  // chrome (production /zh/events/today, 2026-12-02). setRequestLocale was not
  // enough: Next renders loading.tsx before this segment's params resolve, the
  // implicit getTranslations it made until #356 cached English for the request
  // first, and getLocale() still said "en" right after setRequestLocale("zh").
  // scripts/check-prerender.mjs fails the build if a /zh page regresses.
  const messages = await getMessages({ locale });
  const tSeo = await getTranslations({ locale, namespace: "seo" });
  const lang = localeToBCP47(locale as Locale);
  const ga4Id = process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID;

  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      {/* The server's render time — the BUILD time on a prerendered page —
          so the hydrating render reproduces the HTML (lib/render-clock.tsx). */}
      <RenderClockProvider renderedAt={Date.now()}>
        {/* The root layout's <html lang> is always "en" (it must stay sync,
            see app/layout.tsx), so the content carries its own lang:
            `contents` keeps the wrapper out of the layout, and lang is
            inherited through the DOM. <HtmlLang> then moves <html lang> to
            match once hydrated. scripts/check-prerender.mjs fails the build
            if a /zh page loses the wrapper. */}
        <HtmlLang lang={lang} />
        <OrganizationJsonLd />
        <WebsiteJsonLd locale={locale as Locale} description={tSeo("websiteDescription")} />
        {/* Nav lives in the layout so Next.js Suspense fallback
          (loading.tsx) only replaces page content, not the chrome —
          issue #30. Admin pages are outside [locale] and get no Nav.
          The Suspense wrapper is required because <SearchBar> reads
          useSearchParams(); without it Next.js fails to prerender
          static pages like /_not-found.
          `children` is a lazy node until error.tsx's script has run, and the
          React in Next 15.5 claims the <div> twice when a lazy DIRECT child
          resolves while React waits: #418, and the page is rebuilt (#296,
          facebook/react#35494). So a Fragment holds it, with a key, because
          a Fragment without one is dropped from the page's payload. */}
        <div lang={lang} className="contents">
          <Suspense fallback={null}>
            <Nav />
          </Suspense>
          <Fragment key="page">{children}</Fragment>
        </div>
        {ga4Id && <GA4Script measurementId={ga4Id} />}
        {ga4Id && <AnalyticsInit />}
      </RenderClockProvider>
    </NextIntlClientProvider>
  );
}
