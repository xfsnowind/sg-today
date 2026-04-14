const CATEGORY_KEYWORDS: Record<string, string[]> = {
  music: [
    "concert",
    "music",
    "jazz",
    "band",
    "dj set",
    "live music",
    "gig",
    "orchestra",
    "choir",
    "nightclub",
    "zouk",
    "karaoke",
    "singing",
    "piano",
    "violin",
    "guitar",
    "recital",
    "symphony",
    "world tour",
    "singer",
    "rapper",
    "hip hop",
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
    "painting",
    "sculpture",
    "photography",
    "drama",
    "ballet",
    "cultural",
  ],
  food: [
    "food",
    "hawker",
    "dining",
    "restaurant",
    "culinary",
    "cooking",
    "tasting",
    "brunch",
    "supper",
    "cafe",
    "cocktail",
    "wine",
    "coffee",
    "baking",
    "chef",
    "popiah",
    "pastry",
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
    "hiking",
    "walking tour",
    "triathlon",
    "badminton",
    "tennis",
    "soccer",
    "bootcamp",
    "workout",
    "hiit",
    "jog",
    "walk",
    "meditation",
    "pilates",
    "zumba",
    "kpopx",
    "taekwondo",
    "martial",
    "kayak",
    "fishing",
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
    "parenting",
    "baby",
    "storytime",
    "pony",
    "pokemon",
    "pinkfong",
    "baby shark",
    "lego",
    "brick",
  ],
  free: ["free admission", "free entry", "free event", "complimentary"],
  workshops: [
    "workshop",
    "masterclass",
    "hands-on",
    "tutorial",
    "training session",
    "seminar",
    "webinar",
    "bootcamp",
    "course",
    "class",
    "lesson",
    "calligraphy",
    "batik",
    "pottery",
    "letterpress",
    "sketching",
  ],
};

// Use word boundary regex for each keyword to avoid substring false positives
const CATEGORY_PATTERNS: Record<string, RegExp[]> = {};
for (const [cat, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
  CATEGORY_PATTERNS[cat] = keywords.map((kw) => new RegExp(`\\b${kw}\\b`, "i"));
}

// Source-based default categories when keyword matching fails
const SOURCE_DEFAULTS: Record<string, string> = {
  sportshub: "music", // mostly concerts
  nlb: "workshops", // library programmes
  onepa: "workshops", // community activities
  zouk: "music", // nightclub
  meetup: "workshops", // community meetups
};

export function categorizeEvent(
  title: string,
  description?: string | null,
  isFree?: boolean,
  source?: string,
  priceMin?: number | null,
  priceMax?: number | null,
): string[] {
  const text = `${title} ${description ?? ""}`;
  const categories: string[] = [];

  for (const [category, patterns] of Object.entries(CATEGORY_PATTERNS)) {
    if (patterns.some((re) => re.test(text))) {
      categories.push(category);
    }
  }

  // Add "free" category if explicitly free or has no price info
  const effectivelyFree = isFree || (priceMin == null && priceMax == null);
  if (effectivelyFree && !categories.includes("free")) {
    categories.push("free");
  }

  // Use source-based default if no keywords matched, fall back to "others"
  if (categories.length === 0 || (categories.length === 1 && categories[0] === "free")) {
    const fallback = (source && SOURCE_DEFAULTS[source]) || "others";
    categories.unshift(fallback);
  }

  return categories;
}
