import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Metadata } from "next";
import { accumulateMetadata } from "next/dist/lib/metadata/resolve-metadata";

// What a reader's app shows for a shared link: a picture, and the page's own
// title and description. Until #831 no page named a picture in og:image, so
// Facebook, WhatsApp, Telegram and LinkedIn showed none, and X showed the home
// page's title for every page.
//
// The tags come out of Next's merge of the layout with the page, and that merge
// REPLACES the layout's openGraph and twitter objects. So these tests run the
// merge itself, for every page under [locale] on disk: a new page is covered as
// soon as its file exists. scripts/check-prerender.mjs reads the same tags in
// the built HTML, but only a deploy runs it.

// Next's bundler gives its server files an empty "server-only". Node has none.
await vi.hoisted(async () => {
  const { default: Module } = (await import("node:module")) as unknown as {
    default: { _load: (id: string, ...rest: unknown[]) => unknown };
  };
  const load = Module._load;
  Module._load = (id, ...rest) => (id === "server-only" ? {} : load(id, ...rest));
});
// Only the metadata is read: nothing here renders a link.
vi.mock("@/i18n/navigation", () => ({ Link: null, usePathname: null, useRouter: null }));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const en = (await import("../../messages/en.json")).default;
  const zh = (await import("../../messages/zh.json")).default;
  const messages = { en, zh } as const;
  return {
    getTranslations: async ({ locale, namespace }: { locale: "en" | "zh"; namespace: string }) =>
      createTranslator({ locale, messages: messages[locale], namespace: namespace as never }),
  };
});

type Params = { locale: "en" | "zh"; date: string; category: string };
type Segment = {
  generateMetadata?: (props: { params: Promise<Params> }) => Promise<Metadata>;
};

const LOCALE_DIR = path.resolve(__dirname, "../../app/[locale]");
const PAGES = readdirSync(LOCALE_DIR, { recursive: true })
  .map(String)
  .filter((file) => path.basename(file) === "page.tsx");

const PICTURE = {
  url: "https://sgtoday.sg/opengraph-image",
  width: 1200,
  height: 630,
  type: "image/png",
  alt: "SG Today — Things to Do in Singapore Today",
};

async function sharedAs(file: string, locale: Params["locale"]) {
  const params = Promise.resolve({ locale, date: "weekend", category: "family" });
  const metadataOf = async (segment: string) => {
    const mod: Segment = await import(path.join(LOCALE_DIR, segment));
    return (await mod.generateMetadata?.({ params })) ?? null;
  };
  const page = await metadataOf(file);
  const merged = await accumulateMetadata(
    file,
    [
      [await metadataOf("layout.tsx"), null],
      [page, null],
    ],
    Promise.resolve("/"),
    { trailingSlash: false, isStaticMetadataRouteFile: false },
  );
  // As text, the way the tags print it: a URL object becomes its address.
  const { openGraph, twitter } = JSON.parse(JSON.stringify(merged));
  return { page, openGraph, twitter };
}

describe.each(["en", "zh"] as const)("a shared %s link", (locale) => {
  it.each(PAGES)("shows a picture and the page's own title: %s", async (file) => {
    const { page, openGraph, twitter } = await sharedAs(file, locale);

    expect(openGraph.images).toEqual([PICTURE]);
    expect(twitter.images).toEqual([PICTURE]);
    expect(twitter.card).toBe("summary_large_image");

    const title: string = openGraph.title.absolute;
    expect(title).not.toBe("");
    // The home page's og:title is its <title> without the tail.
    expect(String(page?.title).slice(0, title.length)).toBe(title);
    expect(twitter.title.absolute).toBe(title);
    expect(openGraph.description).toBe(page?.description);
    expect(twitter.description).toBe(page?.description);
  });
});
