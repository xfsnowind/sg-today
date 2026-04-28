import type { Metadata, Viewport } from "next";
import { Outfit, DM_Sans } from "next/font/google";
import { GA4Script } from "@/components/ga4-script";
import { AnalyticsInit } from "@/components/analytics-init";
import { OrganizationJsonLd } from "@/components/json-ld";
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
    default: "SG Today — Things to Do in Singapore Today",
    template: "%s | SG Today",
  },
  description:
    "Discover events happening today across Singapore — concerts, exhibitions, family activities, workshops and more. Free and paid events from 20+ sources.",
  keywords: [
    "things to do in Singapore",
    "Singapore events today",
    "free events Singapore",
    "Singapore weekend activities",
    "Singapore concerts",
    "family events Singapore",
  ],
  ...(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION && {
    verification: { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION },
  }),
  openGraph: {
    type: "website",
    locale: "en_SG",
    url: BASE_URL,
    siteName: "SG Today",
    title: "SG Today — Things to Do in Singapore Today",
    description:
      "Discover events happening today across Singapore — concerts, exhibitions, family activities, workshops and more.",
  },
  twitter: {
    card: "summary_large_image",
    title: "SG Today — Things to Do in Singapore Today",
    description:
      "Discover events happening today across Singapore — concerts, exhibitions, family activities, workshops and more.",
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
      </head>
      <body className="font-[family-name:var(--font-body)] bg-white text-[var(--color-text-primary)]">
        <OrganizationJsonLd />
        {children}
        {ga4Id && <GA4Script measurementId={ga4Id} />}
        {ga4Id && <AnalyticsInit />}
      </body>
    </html>
  );
}
