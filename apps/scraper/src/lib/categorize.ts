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
    "musical",
    "live at",
    "asia tour",
    "unplugged",
    "tribute",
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
    "heritage",
    "book club",
    "literary",
    "peranakan",
    "导读",
    "读书会",
    "guided tour",
    "comedy",
    "comedian",
    "stand up",
    "crosstalk",
    "脱口秀",
    "德云社",
    "kebaya",
  ],
  food: [
    "food festival",
    "food tour",
    "hawker",
    "dining",
    "restaurant",
    "culinary",
    "cooking",
    "tasting",
    "brunch",
    "cocktail",
    "baking",
    "chef",
    "popiah",
    "pastry",
    "pub crawl",
    "dinner cruise",
    "sake",
    "barista",
    "fish ball",
    "banana pie",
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
    "tai chi",
    "volleyball",
    "pickleball",
    "bowling",
    "golf",
    "dragon boat",
    "esport",
    "esports",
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
    "pokémon",
    "pinkfong",
    "baby shark",
    "lego",
    "brick",
    "小朋友",
    "儿童",
    "亲子",
    "绘本",
    "fantastical tales",
    "fractured fairytales",
    "kidsread",
    "kids club",
    "小小书迷",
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
    "conference",
    "summit",
    "symposium",
    "craft",
    "sewing",
    "upcycling",
    "toastmasters",
    "makeit",
    "laser cutting",
    "3d printing",
    "starter session",
    "get crafty",
  ],
};

// Phrases to strip from text before keyword matching (prevents false positives)
const FALSE_POSITIVE_PHRASES = [
  /\bwalk[- ]?in\b/gi, // "walk-in programme" → not sports
  /\bfirst run\b/gi, // "since its first run" → not sports
  /\bstretch band\b/gi, // "stretch band" → not music
  /\bresistance band\b/gi, // "resistance band" → not music
  /\bmentor walks?\b/gi, // "Mentor Walks Singapore" → networking, not sports
  /\bboard games?\b/gi, // strip "board game" so food/supper in desc won't trigger food
  /\bcard games?\b/gi, // same for card games at venues
  /\bphoto walk\b/gi, // photography walk → not sports
];

// Use word boundary regex for each keyword to avoid substring false positives.
// CJK keywords don't need word boundaries — they match as-is.
const CJK_RANGE = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/;
const CATEGORY_PATTERNS: Record<string, RegExp[]> = {};
for (const [cat, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
  CATEGORY_PATTERNS[cat] = keywords.map((kw) =>
    CJK_RANGE.test(kw) ? new RegExp(kw, "i") : new RegExp(`\\b${kw}\\b`, "i"),
  );
}

export function categorizeEvent(
  title: string,
  description?: string | null,
  isFree?: boolean,
  source?: string,
  priceMin?: number | null,
  priceMax?: number | null,
): string[] {
  let text = `${title} ${description ?? ""}`;
  // Strip known false-positive phrases before matching
  for (const re of FALSE_POSITIVE_PHRASES) {
    text = text.replace(re, "");
  }
  const categories: string[] = [];

  for (const [category, patterns] of Object.entries(CATEGORY_PATTERNS)) {
    if (patterns.some((re) => re.test(text))) {
      categories.push(category);
    }
  }

  // Add "free" category: explicit isFree=true, or unknown pricing (isFree not set AND no prices)
  const effectivelyFree =
    isFree === true || (isFree == null && priceMin == null && priceMax == null);
  if (effectivelyFree && !categories.includes("free")) {
    categories.push("free");
  }

  // If no real category matched (only "free" or empty), add "others"
  if (categories.length === 0 || (categories.length === 1 && categories[0] === "free")) {
    categories.unshift("others");
  }

  return categories;
}
