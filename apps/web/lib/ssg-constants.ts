import { CATEGORY_IDS, type CategoryId } from "@sg-today/types";

export const DATES = ["today", "tomorrow", "weekend", "week", "next-week"] as const;
export type DateParam = (typeof DATES)[number];

export function isDateParam(value: string): value is DateParam {
  return (DATES as readonly string[]).includes(value);
}

/** Events in the JSON-LD of a list page. The hidden list for crawlers shows the first 20 of them. */
export const MAX_LISTED_EVENTS = 50;

/** In tab order, which is also the order of the prerendered pages and of the sitemap. */
export const CATEGORIES = CATEGORY_IDS;
export type CategoryParam = CategoryId;

export function isCategoryParam(value: string): value is CategoryParam {
  return (CATEGORIES as readonly string[]).includes(value);
}

/**
 * The key a date param has under the `seo` messages (`seo.dates.*`,
 * `seo.dateDescriptions.*`) — "next-week" is not a valid message key.
 */
export const DATE_MESSAGE_KEYS: Record<
  DateParam,
  "today" | "tomorrow" | "weekend" | "week" | "nextWeek"
> = {
  today: "today",
  tomorrow: "tomorrow",
  weekend: "weekend",
  week: "week",
  "next-week": "nextWeek",
};

/**
 * English labels. Metadata, the hero and the JSON-LD read the translated
 * `seo.dates.*` messages instead; these remain for the English-only surfaces
 * (the crawler block, Decision 7.4 of the i18n spec) and English defaults.
 */
export const DATE_LABELS: Record<DateParam, string> = {
  today: "Today",
  tomorrow: "Tomorrow",
  weekend: "This Weekend",
  week: "This Week",
  "next-week": "Next Week",
};

export const CATEGORY_LABELS: Record<CategoryParam, string> = {
  music: "Music & Nightlife",
  arts: "Arts & Culture",
  food: "Food & Drink",
  sports: "Sports & Fitness",
  family: "Family & Kids",
  workshops: "Workshops & Classes",
  tech: "Tech",
  others: "Other",
};
