/**
 * Paths that never existed on the site but that our own posts linked to.
 *
 * The 2026-08-07..08-14 Facebook and Threads captions linked
 * `/events/this-weekend`, `/events/this-weekend/family` and
 * `/events/this-week`; the real routes are `/events/weekend` and
 * `/events/week`. Search Console also found a bare `/events` link on Facebook.
 * The generators were fixed, but the posts are still up, so every click on
 * one landed on a 404 (Search Console "Not found (404)", 2026-12-07).
 *
 * Permanent (308), and the query string is kept, so the UTM attribution on
 * those links survives the hop. Served by next.config `redirects()`, which
 * next-on-pages runs in its router before the middleware.
 */
export interface LegacyRedirect {
  source: string;
  destination: string;
  permanent: true;
}

export const LEGACY_REDIRECTS: LegacyRedirect[] = [
  { source: "/events", destination: "/", permanent: true },
  { source: "/events/this-weekend", destination: "/events/weekend", permanent: true },
  {
    source: "/events/this-weekend/:category",
    destination: "/events/weekend/:category",
    permanent: true,
  },
  { source: "/events/this-week", destination: "/events/week", permanent: true },
  { source: "/events/this-week/:category", destination: "/events/week/:category", permanent: true },
];
