"use client";

import { useEffect } from "react";

/**
 * Keeps <html lang> on the page's locale. The root layout renders
 * <html lang="en"> for every route because it has to stay sync (an async root
 * layout moved /_not-found onto the Node runtime, which next-on-pages refuses),
 * so it cannot know the locale. The [locale] layout marks its content with a
 * lang wrapper for the server HTML and mounts this for the document element —
 * which is what browsers read to offer translation — including after a
 * client-side switch between / and /zh, which keeps the root layout mounted.
 */
export function HtmlLang({ lang }: { lang: string }) {
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return null;
}
