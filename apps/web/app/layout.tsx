import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { Outfit, DM_Sans } from "next/font/google";
import { GA4Script } from "@/components/ga4-script";
import { AnalyticsInit } from "@/components/analytics-init";
import { OrganizationJsonLd, WebsiteJsonLd } from "@/components/json-ld";
import { Nav } from "@/components/nav";
import "./globals.css";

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

export const metadata: Metadata = {
  metadataBase: new URL(BASE_URL),
  title: {
    default: "SG Today — Singapore Events & Things to Do",
    template: "%s | SG Today",
  },
  description:
    "Find what's on in Singapore today — concerts, exhibitions, markets, workshops. Refreshed every 6 hours from 20+ sources, always free.",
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
  openGraph: {
    type: "website",
    locale: "en_SG",
    url: BASE_URL,
    siteName: "SG Today",
    title: "SG Today — Singapore Events & Things to Do",
    description:
      "Find what's on in Singapore today — concerts, exhibitions, markets, workshops. Refreshed every 6 hours from 20+ sources, always free.",
  },
  twitter: {
    card: "summary_large_image",
    title: "SG Today — Singapore Events & Things to Do",
    description:
      "Find what's on in Singapore today — concerts, exhibitions, markets, workshops. Refreshed every 6 hours from 20+ sources, always free.",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const ga4Id = process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID;
  return (
    <html lang="en" className={`${outfit.variable} ${dmSans.variable}`}>
      <head>
        {/* Self-hosted image-resize Worker (workers/image-proxy) — every event
            card image goes through here, so open the connection early. */}
        <link rel="preconnect" href="https://img.sgtoday.sg" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://img.sgtoday.sg" />

        {/* RSS feed of today's events — picked up by Bing/Brave/Kagi indexers
            and feed-readers. Served by app/feed.xml/route.ts. */}
        <link
          rel="alternate"
          type="application/rss+xml"
          title="SG Today — What's on in Singapore today"
          href="/feed.xml"
        />

        {/* Consent Mode v2 default. Runs before GA4 loads so analytics_storage
            is set per region (EU/UK/EEA = denied, SG/RoW = granted) plus
            localStorage opt-in upgrade for returning visitors who already
            dismissed the cookie notice. Region comes from middleware-set
            `sg-consent-default` cookie (cf-ipcountry). */}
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
        <OrganizationJsonLd />
        <WebsiteJsonLd />
        {/* Nav lives at the root so Next.js Suspense fallback (loading.tsx)
            only replaces page content, not the chrome — issue #30. Nav
            self-skips on /admin* via usePathname. The Suspense wrapper is
            required because <SearchBar> reads useSearchParams(); without
            it Next.js fails to prerender static pages like /_not-found. */}
        <Suspense fallback={null}>
          <Nav />
        </Suspense>
        {children}
        {ga4Id && <GA4Script measurementId={ga4Id} />}
        {ga4Id && <AnalyticsInit />}
      </body>
    </html>
  );
}
