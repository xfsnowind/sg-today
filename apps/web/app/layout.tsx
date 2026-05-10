import type { ReactNode } from "react";
import { Outfit, DM_Sans } from "next/font/google";
import "./globals.css";

// Next.js requires the root layout to render <html> and <body>. Everything
// that applies to EVERY route (Tailwind, fonts, consent script, preconnect)
// lives here so admin / [locale] / 404 all get them. Per-route specifics
// (Nav, JSON-LD, NextIntlClientProvider, lang="zh-Hans-SG" override) stay
// in `app/[locale]/layout.tsx` since they only apply to public localized
// pages.
//
// Sync on purpose: making this an `async` server component (e.g. to pull
// the active locale via `getLocale()`) flags every descendant route as
// non-static and forces _not-found onto the Node runtime, which the
// Cloudflare Pages adapter then refuses to build. <html lang> defaults
// to "en"; the [locale] layout sets `lang="zh-Hans-SG"` on its own
// wrapper for /zh routes (HTML5 nested-lang inheritance is honoured by
// search engines + screen readers).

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

export default function RootLayout({ children }: { children: ReactNode }) {
  const ga4Id = process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID;

  return (
    <html lang="en" className={`${outfit.variable} ${dmSans.variable}`}>
      <head>
        <link rel="preconnect" href="https://img.sgtoday.sg" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://img.sgtoday.sg" />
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
        {children}
      </body>
    </html>
  );
}
