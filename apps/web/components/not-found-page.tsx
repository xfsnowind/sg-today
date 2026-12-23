"use client";

import { Suspense } from "react";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { HtmlLang } from "@/components/html-lang";
import { Nav } from "@/components/nav";
import { NotFoundBody } from "@/components/not-found-body";
import { localeToBCP47 } from "@/lib/format-date";
import { useHydrated } from "@/lib/url-state";
import { routing, type Locale } from "@/i18n/routing";

/** The locale a path is in: /zh and /zh/… are Chinese, anything else English. */
function localeFromPath(pathname: string): Locale {
  return pathname === "/zh" || pathname.startsWith("/zh/") ? "zh" : routing.defaultLocale;
}

/**
 * The 404 page for a path that matches no route, with the site chrome the
 * [locale] layout cannot give it: that layout is below this page, not above it.
 *
 * ONE prerendered artifact answers every unknown path in both locales — the
 * build output's routes manifest sends every unmatched src to /404, and
 * Cloudflare serves 404.html — so the locale cannot come from the build. It
 * comes from the visitor's path, read on the render AFTER the one that
 * hydrates the English HTML, the rule for anything a prerendered page learns
 * from the URL (lib/url-state.ts, #241). Both catalogues are props rather than
 * a client import so the switch costs no extra request.
 */
export function NotFoundPage({ messages }: { messages: Record<Locale, AbstractIntlMessages> }) {
  const locale = useHydrated() ? localeFromPath(window.location.pathname) : routing.defaultLocale;
  const lang = localeToBCP47(locale);
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={messages[locale]}
      // A provider rendered by a client component inherits nothing from the
      // server, and next-intl logs ENVIRONMENT_FALLBACK without a time zone.
      // The site is Singapore's, as every other formatter here assumes.
      timeZone="Asia/Singapore"
    >
      {/* The root layout's <html lang> is always "en" and has to stay sync
          (app/layout.tsx), so the content carries its own lang and <HtmlLang>
          moves the document's once hydrated — as on every [locale] page. */}
      <HtmlLang lang={lang} />
      <div lang={lang} className="contents">
        {/* Suspense because <SearchBar> reads useSearchParams(); without it
            Next.js cannot prerender this page (app/[locale]/layout.tsx). */}
        <Suspense fallback={null}>
          <Nav />
        </Suspense>
        <NotFoundBody />
      </div>
    </NextIntlClientProvider>
  );
}
