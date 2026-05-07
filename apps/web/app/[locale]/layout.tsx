import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { Outfit, DM_Sans } from "next/font/google";
import { notFound } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { GA4Script } from "@/components/ga4-script";
import { AnalyticsInit } from "@/components/analytics-init";
import { OrganizationJsonLd, WebsiteJsonLd } from "@/components/json-ld";
import { Nav } from "@/components/nav";
import { routing, buildAlternates, type Locale } from "@/i18n/routing";
import "../globals.css";

const outfit = Outfit({
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
  weight: ["400", "500", "600", "700", "800", "900"],
});

const dmSans = DM_Sans({
  subsets: ["latin"],
  variable: "--font-body",
  display: "swap",
  weight: ["400", "500", "600", "700"],
});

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
  const messages = await getMessages();
  const ga4Id = process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID;
  const htmlLang = locale === "zh" ? "zh-Hans-SG" : "en";

  return (
    <html lang={htmlLang} className={`${outfit.variable} ${dmSans.variable}`}>
      <head>
        <link rel="preconnect" href="https://img.sgtoday.sg" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://img.sgtoday.sg" />
        <link
          rel="alternate"
          type="application/rss+xml"
          title="SG Today — What's on in Singapore today"
          href="/feed.xml"
        />
        {ga4Id && (
          <script
            // eslint-disable-next-line react/no-danger
            dangerouslySetInnerHTML={{
              __html: `(function(){window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}var c={};document.cookie.split('; ').forEach(function(p){var i=p.indexOf('=');if(i>0)c[p.substring(0,i)]=p.substring(i+1);});var d=false;try{d=localStorage.getItem('sg-today-cookie-notice')==='dismissed';}catch(e){}var v=(c['sg-consent-default']==='denied'&&!d)?'denied':'granted';gtag('consent','default',{analytics_storage:v,ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',wait_for_update:500});})();`,
            }}
          />
        )}
      </head>
      <body className="font-[family-name:var(--font-body)] bg-white text-[var(--color-text-primary)]">
        <NextIntlClientProvider locale={locale} messages={messages}>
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
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
