/** Strip all HTML tags and collapse whitespace */
export function stripHtmlTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Resolve a relative URL against a base URL */
export function resolveUrl(href: string, baseUrl: string): string {
  if (!href) return "";
  return href.startsWith("http") ? href : `${baseUrl}${href.startsWith("/") ? "" : "/"}${href}`;
}

/** Generate a URL slug from a URL path, falling back to title-based slug */
export function slugFromUrl(url: string | null, fallbackTitle: string, maxLen = 120): string {
  if (url) {
    try {
      const fullUrl = url.startsWith("http") ? url : `https://example.com${url}`;
      const slug = new URL(fullUrl).pathname.split("/").filter(Boolean).pop();
      if (slug) return slug.slice(0, maxLen);
    } catch {
      /* fallback */
    }
  }
  return fallbackTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLen);
}
