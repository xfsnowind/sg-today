import {
  isCategoryParam,
  isDateParam,
  type CategoryParam,
  type DateParam,
} from "@/lib/ssg-constants";

/** The pages with a markdown twin besides the event lists, in the order the 404 names them. */
export const MARKDOWN_PAGES = [
  "about",
  "faq",
  "contact",
  "privacy",
  "exhibitions",
  "concerts",
] as const;
export type MarkdownPage = (typeof MARKDOWN_PAGES)[number];

export type MarkdownRoute =
  | { kind: "home" }
  | { kind: "page"; page: MarkdownPage }
  | { kind: "events"; date: DateParam; category?: CategoryParam };

/**
 * The page a path's segments name, or null when it has no markdown twin. The
 * middleware asks what to rewrite and `/api/md` what to render, so neither can
 * know a path that the other does not. This file is in the middleware bundle:
 * import no renderer here.
 */
export function parseMarkdownRoute(segments: readonly string[]): MarkdownRoute | null {
  const [first, date, category] = segments;
  if (first === undefined) return { kind: "home" };
  if (first === "events") {
    if (segments.length > 3 || date === undefined || !isDateParam(date)) return null;
    if (category === undefined) return { kind: "events", date };
    return isCategoryParam(category) ? { kind: "events", date, category } : null;
  }
  const page = MARKDOWN_PAGES.find((name) => name === first);
  return page && segments.length === 1 ? { kind: "page", page } : null;
}

function normalize(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.slice(0, -1);
  return pathname;
}

export function isMarkdownSupportedPath(pathname: string): boolean {
  const path = normalize(pathname).slice(1);
  return parseMarkdownRoute(path === "" ? [] : path.split("/")) !== null;
}

export function markdownRewriteTarget(pathname: string): string {
  const p = normalize(pathname);
  if (p === "/" || p === "") return "/api/md";
  return `/api/md${p}`;
}
