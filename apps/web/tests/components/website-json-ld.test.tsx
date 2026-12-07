import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { WebsiteJsonLd } from "@/components/json-ld";

function schemaOf(locale: "en" | "zh") {
  const html = renderToStaticMarkup(<WebsiteJsonLd locale={locale} />);
  const json = html.match(/<script type="application\/ld\+json">([\s\S]*)<\/script>/)![1];
  return JSON.parse(json) as Record<string, unknown>;
}

/**
 * The real component, rendered — not a hand-copied schema. Google retired
 * the sitelinks search box in November 2024, so `potentialAction:
 * SearchAction` bought nothing, while Googlebot kept crawling its template as
 * if it were a page: Search Console on 2026-12-07 listed
 * `/?q={search_term_string}` and `/zh?search={search_term_string}` under
 * "Crawled - currently not indexed", and `/zh/?search={search_term_string}`
 * (a trailing slash, 308) under "Page with redirect".
 */
describe("WebsiteJsonLd", () => {
  it.each(["en", "zh"] as const)("%s: carries no SearchAction template", (locale) => {
    const schema = schemaOf(locale);
    expect(schema).not.toHaveProperty("potentialAction");
    expect(JSON.stringify(schema)).not.toContain("search_term_string");
  });

  it("still describes the site", () => {
    const schema = schemaOf("en");
    expect(schema["@type"]).toBe("WebSite");
    expect(schema.url).toBe("https://sgtoday.sg");
    expect(schema.inLanguage).toBe("en-SG");
  });
});
