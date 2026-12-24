import type { Metadata } from "next";
import { buildAlternates, localizedPath, type Locale } from "@/i18n/routing";

export const SITE_URL = "https://sgtoday.sg";

// Matches the layout's site-wide openGraph.locale.
const OG_LOCALE: Record<Locale, string> = { en: "en_SG", zh: "zh_CN" };

/** Absolute URL of `path` in `locale`; the English home page is the bare origin. */
export function absoluteUrl(path: string, locale: Locale): string {
  const p = localizedPath(path, locale);
  return p === "/" ? SITE_URL : `${SITE_URL}${p}`;
}

/**
 * The picture an app shows for a shared link, the same one on every page.
 * app/opengraph-image.tsx draws it and takes its size and alt text from here.
 * The alt text is English in both locales, like the words in the picture.
 * Apps keep a picture by its address: when it is redrawn, add `?v=2`.
 */
export const SHARE_IMAGE = {
  url: `${SITE_URL}/opengraph-image`,
  width: 1200,
  height: 630,
  type: "image/png",
  alt: "SG Today — Things to Do in Singapore Today",
};

/**
 * Title, description, canonical + hreflang and a COMPLETE openGraph block for
 * one page in one locale. Next replaces the layout's openGraph object instead
 * of merging into it, so a page that set only `{ title, description }` lost
 * og:locale, og:siteName and og:url — every /zh page but the content pages
 * had no og:locale at all (2026-12-02). The picture of an opengraph-image file
 * goes the same way, so no page had an og:image (#831). Next copies the title,
 * description and picture from here into the twitter tags.
 */
export function pageMetadata({
  locale,
  path,
  title,
  description,
  ogTitle = title,
}: {
  locale: Locale;
  /** The page's English path, e.g. "/", "/concerts", "/events/today". */
  path: string;
  title: string;
  description: string;
  /** og:title when it differs from <title> (the home page's is shorter). */
  ogTitle?: string;
}): Metadata {
  return {
    title,
    description,
    alternates: buildAlternates(path, locale),
    openGraph: {
      type: "website",
      siteName: "SG Today",
      locale: OG_LOCALE[locale],
      url: absoluteUrl(path, locale),
      title: ogTitle,
      description,
      images: [SHARE_IMAGE],
    },
  };
}
