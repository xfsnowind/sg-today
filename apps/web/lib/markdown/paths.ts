import { DATES, CATEGORIES } from "@/lib/ssg-constants";

const STATIC_PAGES = new Set([
  "/about",
  "/faq",
  "/contact",
  "/privacy",
  "/exhibitions",
  "/concerts",
]);
const DATE_SET = new Set<string>(DATES);
const CATEGORY_SET = new Set<string>(CATEGORIES);

function normalize(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.slice(0, -1);
  return pathname;
}

export function isMarkdownSupportedPath(pathname: string): boolean {
  const p = normalize(pathname);
  if (p === "" || p === "/") return true;
  if (STATIC_PAGES.has(p)) return true;
  if (p.startsWith("/events/")) {
    const segs = p.split("/").slice(2); // ["today"] or ["today", "music"]
    if (segs.length === 1) return DATE_SET.has(segs[0]);
    if (segs.length === 2) return DATE_SET.has(segs[0]) && CATEGORY_SET.has(segs[1]);
    return false;
  }
  return false;
}

export function markdownRewriteTarget(pathname: string): string {
  const p = normalize(pathname);
  if (p === "/" || p === "") return "/api/md";
  return `/api/md${p}`;
}
