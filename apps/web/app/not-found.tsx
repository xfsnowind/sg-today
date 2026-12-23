import type { Metadata } from "next";
import { NotFoundPage } from "@/components/not-found-page";
import en from "@/messages/en.json";
import zh from "@/messages/zh.json";

// The 404 page for a path that matches no route (/no-such-page, a typo'd link
// in an old post). Without this file Next serves its own bare page: no nav, no
// link back to the site, English on /zh (#355).
//
// Sync on purpose, like the root layout: an async component here would flag
// the route non-static and move _not-found onto the Node runtime, which the
// Cloudflare Pages adapter refuses to build (app/layout.tsx). The locale is
// read from the path in the client, because one prerendered page answers every
// unknown path — see <NotFoundPage>.
export const dynamic = "force-static";

export const metadata: Metadata = {
  // Next's built-in page titled itself "404: This page could not be found.".
  // One page answers both locales, so the title cannot be either language's.
  title: "404 | SG Today",
};

export default function NotFound() {
  return <NotFoundPage messages={{ en, zh }} />;
}
