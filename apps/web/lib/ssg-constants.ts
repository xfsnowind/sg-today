export const DATES = ["today", "tomorrow", "weekend", "week", "next-week"] as const;
export type DateParam = (typeof DATES)[number];

export const CATEGORIES = [
  "music",
  "arts",
  "food",
  "sports",
  "family",
  "free",
  "workshops",
  "others",
] as const;
export type CategoryParam = (typeof CATEGORIES)[number];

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
  free: "Free",
  workshops: "Workshops & Classes",
  others: "Other",
};
