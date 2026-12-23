"use client";

import { lazy } from "react";

/**
 * <NotFoundPage> behind its own chunk. Every page's payload names the root
 * not-found component (app/not-found.tsx) and the browser preloads the script
 * of each client component a payload names, so this small module is what every
 * page loads. The page itself, with its copy in both languages, loads only
 * where it renders. The lazy() has to sit in a client module: in a server
 * component the payload would name <NotFoundPage> directly.
 *
 * React's lazy, not next/dynamic: that one would preload the chunk from
 * 404.html, but puts 1 KB more script (gzipped) on every page.
 */
const NotFoundPage = lazy(() =>
  import("@/components/not-found-page").then(
    (m) => ({ default: m.NotFoundPage }),
    // The chunk did not load: stay suspended. React then leaves the prerendered
    // page as it is, with working links, in English also under /zh. An error
    // would replace it with global-error's "Something went wrong" and no link.
    () => new Promise<never>(() => {}),
  ),
);

// A function, not the lazy() itself: the payload hands React this export as a
// lazy reference, and a lazy of a lazy throws (#306).
export function LazyNotFoundPage() {
  return <NotFoundPage />;
}
