import React from "react";
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Marketing-audit #12: /exhibitions emitted CollectionPage + ItemList JSON-LD
// but no BreadcrumbList, unlike every [date]/[category] cell. This test locks
// a Home → Exhibitions breadcrumb trail onto the page.

// Stub the heavy client subtree + data layer; keep the real json-ld components
// so we assert the actual emitted schema.
vi.mock("@sg-today/supabase-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sg-today/supabase-client")>()),
  getEvents: () => Promise.resolve({ data: [] }),
}));
vi.mock("@/lib/supabase-server", () => ({ getServerSupabase: () => ({}) }));
vi.mock("@/app/[locale]/exhibitions/exhibitions-client", () => ({
  ExhibitionsClient: () => null,
}));
vi.mock("@/components/browse-all-nav", () => ({ BrowseAllNav: () => null }));
vi.mock("@/components/static-events", () => ({ StaticEventsForCrawlers: () => null }));
// The page names its JSON-LD from the real messages (the breadcrumb's
// "Exhibitions" is nav.exhibitions), so translate with them.
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const en = (await import("../messages/en.json")).default;
  return {
    getTranslations: async ({ namespace }: { namespace: string }) =>
      createTranslator({ locale: "en", messages: en, namespace: namespace as never }),
  };
});

import ExhibitionsPage from "@/app/[locale]/exhibitions/page";

// The page takes its locale from params: it is prerendered, so next-intl calls
// must name the locale (see app/[locale]/layout.tsx).
const EN_PARAMS = { params: Promise.resolve({ locale: "en" as const }) };

describe("/exhibitions BreadcrumbList JSON-LD (#12)", () => {
  it("emits a Home → Exhibitions breadcrumb trail", async () => {
    const markup = renderToStaticMarkup(await ExhibitionsPage(EN_PARAMS));
    // Find the BreadcrumbList JSON-LD script and parse it.
    const scripts = [
      ...markup.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs),
    ].map((m) => JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&")));
    const breadcrumb = scripts.find((s) => s["@type"] === "BreadcrumbList");
    expect(breadcrumb, "no BreadcrumbList JSON-LD on /exhibitions").toBeDefined();
    const names = breadcrumb.itemListElement.map((li: { name: string }) => li.name);
    expect(names).toContain("Exhibitions");
    expect(breadcrumb.itemListElement[0].item).toBe("https://sgtoday.sg");
    expect(breadcrumb.itemListElement.at(-1).item).toBe("https://sgtoday.sg/exhibitions");
  });
});
