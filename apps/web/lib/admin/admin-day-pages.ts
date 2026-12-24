/**
 * Page-size options for `/admin/runs`, whose page unit is a DAY rather than a
 * row — a day of scraper history is 18+ rows, so the row-count options of the
 * other lists (`app/admin/pager.tsx`) would be nonsense there. The page and its
 * route read them from here: the route cannot import a "use client" module.
 */
export const DAY_PAGE_SIZE_OPTIONS = [3, 7, 14, 30] as const;
export const DEFAULT_DAY_PAGE_SIZE = 7;
