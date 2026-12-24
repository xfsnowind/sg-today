/** Tables that the pages draw from: categories, the sections of a day, the colours of a card without a photo. */

export const CATEGORIES = [
  { id: "all", label: "All", icon: "✦" },
  { id: "music", label: "Music & Nightlife", icon: "🎵" },
  { id: "arts", label: "Arts & Culture", icon: "🎨" },
  { id: "food", label: "Food & Drink", icon: "🍜" },
  { id: "sports", label: "Sports & Fitness", icon: "⚽" },
  { id: "family", label: "Family & Kids", icon: "👨‍👩‍👧" },
  { id: "tech", label: "Tech", icon: "💻" },
  { id: "workshops", label: "Workshops & Classes", icon: "🎓" },
  { id: "others", label: "Others", icon: "📌" },
] as const;

/** A category an event can carry; "all" is only the filter's first tab. */
export type CategoryId = Exclude<(typeof CATEGORIES)[number]["id"], "all">;

export const CATEGORY_IDS: readonly CategoryId[] = CATEGORIES.flatMap((c) =>
  c.id === "all" ? [] : [c.id],
);

// `label` is a fallback only — apps/web resolves `id` through next-intl
// (`timeSection.morning|afternoon|evening`) so the section heading follows
// the active locale. Keeping the English label here lets non-i18n consumers
// (scraper logs, CLI utilities) print a sensible name without pulling in
// translation files.
export const TIME_SECTIONS = [
  { id: "morning", label: "Early Birds", icon: "🌅", startHour: 0, endHour: 12 },
  { id: "afternoon", label: "Afternoon Plans", icon: "☀️", startHour: 12, endHour: 18 },
  { id: "evening", label: "After Dark", icon: "🌙", startHour: 18, endHour: 24 },
] as const;

export const CATEGORY_GRADIENTS: Record<string, [string, string]> = {
  music: ["#f0e8ff", "#e8f0ff"],
  food: ["#fff5e0", "#fff0e0"],
  sports: ["#e0fff5", "#e0f5ff"],
  arts: ["#e0f0ff", "#ece0ff"],
  workshops: ["#fff0e0", "#fff5e0"],
  tech: ["#e0f0ff", "#e0e8ff"],
  family: ["#ffe8f0", "#ffe0e8"],
  free: ["#e0fff5", "#e8fff0"],
  others: ["#f0f0f0", "#e8e8e8"],
};
