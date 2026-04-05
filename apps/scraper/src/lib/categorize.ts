const CATEGORY_KEYWORDS: Record<string, string[]> = {
  music: [
    "concert", "music", "jazz", "band", "dj set", "live music", "gig",
    "orchestra", "choir", "nightclub", "zouk", "karaoke", "singing",
    "piano", "violin", "guitar", "recital", "symphony",
  ],
  arts: [
    "art", "exhibition", "gallery", "theatre", "theater", "museum",
    "dance", "performance", "film", "cinema", "opera", "painting",
    "sculpture", "photography", "drama", "ballet", "cultural",
  ],
  food: [
    "food", "hawker", "dining", "restaurant", "culinary", "cooking",
    "tasting", "brunch", "supper", "cafe", "cocktail", "wine",
    "coffee", "baking", "chef",
  ],
  sports: [
    "run", "marathon", "yoga", "fitness", "sport", "swim", "gym",
    "football", "basketball", "cycling", "hike", "hiking", "walking tour",
    "triathlon", "badminton", "tennis", "soccer", "bootcamp", "workout",
  ],
  family: [
    "family", "kids", "children", "toddler", "storytelling", "puppet",
    "playground", "child", "parenting", "baby", "storytime",
  ],
  free: [
    "free admission", "free entry", "free event", "complimentary",
  ],
  workshops: [
    "workshop", "masterclass", "hands-on", "tutorial", "training session",
    "seminar", "webinar", "bootcamp",
  ],
};

// Use word boundary regex for each keyword to avoid substring false positives
const CATEGORY_PATTERNS: Record<string, RegExp[]> = {};
for (const [cat, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
  CATEGORY_PATTERNS[cat] = keywords.map((kw) => new RegExp(`\\b${kw}\\b`, "i"));
}

export function categorizeEvent(
  title: string,
  description?: string | null,
  isFree?: boolean,
): string[] {
  const text = `${title} ${description ?? ""}`;
  const categories: string[] = [];

  for (const [category, patterns] of Object.entries(CATEGORY_PATTERNS)) {
    if (patterns.some((re) => re.test(text))) {
      categories.push(category);
    }
  }

  // Add "free" category if the event is marked as free
  if (isFree && !categories.includes("free")) {
    categories.push("free");
  }

  return categories.length > 0 ? categories : ["arts"];
}
