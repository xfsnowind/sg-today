const CATEGORY_KEYWORDS: Record<string, string[]> = {
  music: [
    "concert",
    "music",
    "jazz",
    "band",
    "dj",
    "live",
    "gig",
    "orchestra",
    "choir",
    "nightclub",
    "zouk",
    "club",
  ],
  arts: [
    "art",
    "exhibition",
    "gallery",
    "theatre",
    "theater",
    "museum",
    "dance",
    "performance",
    "film",
    "cinema",
    "opera",
  ],
  food: [
    "food",
    "hawker",
    "dining",
    "restaurant",
    "cook",
    "culinary",
    "taste",
    "eat",
    "brunch",
    "supper",
    "cafe",
  ],
  sports: [
    "run",
    "marathon",
    "yoga",
    "fitness",
    "sport",
    "swim",
    "gym",
    "football",
    "basketball",
    "cycling",
    "hike",
  ],
  family: [
    "family",
    "kids",
    "children",
    "toddler",
    "storytelling",
    "puppet",
    "playground",
    "child",
  ],
  workshops: [
    "workshop",
    "class",
    "course",
    "seminar",
    "learn",
    "tutorial",
    "training",
    "masterclass",
    "lecture",
  ],
};

export function categorizeEvent(title: string, description?: string | null): string[] {
  const text = `${title} ${description ?? ""}`.toLowerCase();
  const categories: string[] = [];

  for (const [category, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    if (keywords.some((kw) => text.includes(kw))) {
      categories.push(category);
    }
  }

  return categories.length > 0 ? categories : ["arts"];
}
