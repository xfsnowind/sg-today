import type { Metadata } from "next";
import { LazyNotFoundPage } from "@/components/not-found-page-lazy";

// The 404 page for a path that matches no route (/no-such-page, a typo'd link
// in an old post). Without this file Next serves its own bare page: no nav, no
// link back to the site, English on /zh (#355).
//
// Sync on purpose, like the root layout: an async component here would flag
// the route non-static and move _not-found onto the Node runtime, which the
// Cloudflare Pages adapter refuses to build (app/layout.tsx). The locale is
// read from the path in the client, because one prerendered page answers every
// unknown path — see <NotFoundPage>.
//
// Pass it no props. This element is the root layout's not-found boundary, so
// Next serialises it into the payload of EVERY page, HTML and .rsc alike: both
// message files as a prop made each of them 22 KB heavier.
export const dynamic = "force-static";

export const metadata: Metadata = {
  // Next's built-in page titled itself "404: This page could not be found.".
  // One page answers both locales, so the title cannot be either language's.
  title: "404 | SG Today",
};

export default function NotFound() {
  return <LazyNotFoundPage />;
}
