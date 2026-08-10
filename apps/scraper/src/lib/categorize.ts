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
    "live in singapore",
    "live in sg",
    "tour in singapore",
    "sing-along",
    "sing along",
    "melodies",
    "harmonies",
    "k-pop",
    "kpop",
    "tintinnabuli",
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
    "passionart",
    "nagomi",
    "odissi",
    "stained glass",
    "tapestry",
    "noh",
    "one-man show",
    "festival",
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
    "running club",
    "polo",
    "fitnessx",
    "competition",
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
    "kidz",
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
    "craft",
    "sewing",
    "upcycling",
    "toastmasters",
    "makeit",
    "laser cutting",
    "3d printing",
    "starter session",
    "get crafty",
    "meditation",
    "meditate",
    "lecture",
    "talk",
  ],
};

// Keywords that should ONLY match against the title (not description).
// Generic words like "walk", "run" cause too many false positives in descriptions
// (e.g., "will walk through a demo", "the programme will run for 6 months").
const TITLE_ONLY_KEYWORDS: Record<string, string[]> = {
  sports: ["walk", "run"],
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
  /\bstorytime\b/gi, // "Storytime at Library" → family, not sports
  /\bsingles night\b/gi, // dating event → not music
  /\bjalan jalan\b/gi, // Malay for stroll/trip → not sports
  /\bcardio dance\b/gi, // "Cardio Dance Fitness" → sports, not arts (strip "dance")
  /\bdance health\b/gi, // "Dance Health & Fitness" → sports, not arts
  /\bperfume making\b/gi, // "Perfume Making Workshop" → workshops, not sports
];

// Extra regex patterns per category (for patterns too complex for simple keywords)
const EXTRA_PATTERNS: Record<string, RegExp[]> = {
  music: [
    /\btour\b.*\bin singapore\b/i, // "XXX Tour [anything] in Singapore" → music
  ],
  family: [
    /k.?dz/i, // "K!DZ", "KIDZ" etc. — stylized "kids"
  ],
};

// Sources whose events are almost always arts/exhibitions
const ARTS_SOURCES = new Set(["gbtb", "natgallery"]);

// Sources that primarily host music concerts — used for music hinting
const MUSIC_SOURCES = new Set(["sistic", "sportshub"]);

// Detect prices mentioned in description text (e.g., "$10", "SGD 25", "from $30")
// Returns true if the description likely mentions a non-zero price
const PRICE_PATTERNS = [
  /\$\s*[1-9]\d*/i, // "$10", "$ 25", "$100"
  /\bsgd\s*[1-9]\d*/i, // "SGD 25", "SGD10"
  /\bfrom\s+\$\s*[1-9]\d*/i, // "from $30"
  /\bfee[:\s]+\$\s*[1-9]\d*/i, // "fee: $15"
  /\bcost[:\s]+\$\s*[1-9]\d*/i, // "cost: $20"
  /\bprice[:\s]+\$\s*[1-9]\d*/i, // "price: $50"
];

function descriptionMentionsPrice(description: string): boolean {
  return PRICE_PATTERNS.some((re) => re.test(description));
}

// Use word boundary regex for each keyword to avoid substring false positives.
// CJK keywords don't need word boundaries — they match as-is.
const CJK_RANGE = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/;
const CATEGORY_PATTERNS: Record<string, RegExp[]> = {};
for (const [cat, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
  const kwPatterns = keywords.map((kw) =>
    CJK_RANGE.test(kw) ? new RegExp(kw, "i") : new RegExp(`\\b${kw}\\b`, "i"),
  );
  CATEGORY_PATTERNS[cat] = [...kwPatterns, ...(EXTRA_PATTERNS[cat] ?? [])];
}

// Build title-only patterns separately
const TITLE_ONLY_PATTERNS: Record<string, RegExp[]> = {};
for (const [cat, keywords] of Object.entries(TITLE_ONLY_KEYWORDS)) {
  TITLE_ONLY_PATTERNS[cat] = keywords.map((kw) => new RegExp(`\\b${kw}\\b`, "i"));
}

/**
 * Issue #5 — DB-aware category rule shape. Mirrors the projection in
 * `lib/category-keyword-cache.ts:CategoryKeyword`. Re-declared inline to
 * avoid a runtime dependency on supabase from this pure function.
 */
export interface CategoryKeywordRule {
  keyword: string;
  category: string;
  source: string | null;
  match_scope: "title" | "description" | "both";
  priority: number;
}

/** Collapse whitespace runs, mirroring `extractCategoryKeyword`'s `\s+` -> " ". */
function collapseWs(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

const ALNUM = "A-Za-z0-9";
const boundaryCache = new Map<string, RegExp>();

/**
 * Match a learned keyword against a haystack, requiring a word boundary at each
 * ASCII-alphanumeric edge of the keyword.
 *
 * Plain `includes()` let a short anchor fire inside unrelated words: `"chit"`
 * (learned from "Zone 7 Chit Chat") hit 29 production events, 24 with a
 * different stored category; `"wec"` hit 193 / 165 disagreeing. Because a Step 0
 * hit sets `dbMatched` and skips the hardcoded block entirely, those were not
 * additive noise — they REPLACED a correct hardcoded classification.
 *
 * The guard is applied per-edge and only for ASCII alphanumerics:
 *   - CJK has no word boundaries, so guarding `陪你看报纸` (22 production
 *     events) would make it unmatchable inside a longer Chinese title.
 *   - Keywords with punctuation edges (`"[limbang"`, `"k!dz"`) keep plain
 *     substring behaviour on that side.
 * A separator such as `-` still counts as a boundary, so `"chit"` continues to
 * match `"chit-chat"` (the series it was learned from) while missing
 * `"chitchat"`.
 */
function matchesKeyword(haystack: string, keyword: string): boolean {
  if (!keyword) return false;
  let re = boundaryCache.get(keyword);
  if (!re) {
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const lead = new RegExp(`^[${ALNUM}]`).test(keyword) ? `(?<![${ALNUM}])` : "";
    const trail = new RegExp(`[${ALNUM}]$`).test(keyword) ? `(?![${ALNUM}])` : "";
    re = new RegExp(`${lead}${escaped}${trail}`, "u");
    boundaryCache.set(keyword, re);
  }
  return re.test(haystack);
}

export function categorizeEvent(
  title: string,
  description?: string | null,
  isFree?: boolean,
  source?: string,
  priceMin?: number | null,
  priceMax?: number | null,
  dbKeywords?: CategoryKeywordRule[],
): string[] {
  let text = `${title} ${description ?? ""}`;
  // Normalize punctuation inside words so "K!DZ" → "KDZ" for matching
  text = text.replace(/(?<=\w)[!@#$%^&*](?=\w)/g, "");
  // Strip known false-positive phrases before matching
  for (const re of FALSE_POSITIVE_PHRASES) {
    text = text.replace(re, "");
  }

  // Also prepare title-only text with same preprocessing
  let titleText = title;
  titleText = titleText.replace(/(?<=\w)[!@#$%^&*](?=\w)/g, "");
  for (const re of FALSE_POSITIVE_PHRASES) {
    titleText = titleText.replace(re, "");
  }

  const categories: string[] = [];

  // Issue #5 Step 0 — DB-aware rules (sticky learning). When at least one
  // DB rule fires, we trust the DeepSeek-learned classification and skip
  // the hardcoded keyword block entirely. This is what makes the
  // recompute path on every cron's upsertEvents reproduce DeepSeek's
  // correction instead of clobbering it (closes issue #7).
  let dbMatched = false;
  if (dbKeywords?.length) {
    // Collapse whitespace to match how `extractCategoryKeyword` builds the
    // anchor (it applies `\s+` -> " "). Without this the two sides disagree and
    // a title containing a double space produces an anchor that cannot match
    // its OWN title — 13 such events in production ("AHG Taijiquan  220626"),
    // silently breaking the issue #5/#7 guarantee that the recompute reproduces
    // DeepSeek's correction for that event.
    const titleLower = collapseWs(titleText.toLowerCase());
    const descLower = collapseWs((description ?? "").toLowerCase());
    const bothLower = `${titleLower} ${descLower}`;
    for (const rule of dbKeywords) {
      if (rule.source != null && rule.source !== source) continue;
      const haystack =
        rule.match_scope === "title"
          ? titleLower
          : rule.match_scope === "description"
            ? descLower
            : bothLower;
      if (matchesKeyword(haystack, rule.keyword.toLowerCase())) {
        dbMatched = true;
        if (!categories.includes(rule.category)) categories.push(rule.category);
      }
    }
  }

  if (!dbMatched) {
    for (const [category, patterns] of Object.entries(CATEGORY_PATTERNS)) {
      if (patterns.some((re) => re.test(text))) {
        categories.push(category);
      }
    }

    // Check title-only keywords (generic words that cause false positives in descriptions)
    for (const [category, patterns] of Object.entries(TITLE_ONLY_PATTERNS)) {
      if (!categories.includes(category) && patterns.some((re) => re.test(titleText))) {
        categories.push(category);
      }
    }

    // Source-aware: gbtb/natgallery events default to arts
    if (source && ARTS_SOURCES.has(source) && !categories.includes("arts")) {
      categories.push("arts");
    }

    // Source-aware: sistic/sportshub events with tour/live in title likely need "music"
    // Applies when not already tagged music, and title suggests a concert/tour
    if (
      source &&
      MUSIC_SOURCES.has(source) &&
      !categories.includes("music") &&
      /\b(tour|live)\b/i.test(title)
    ) {
      categories.push("music");
    }
  }

  // Detect prices in description to prevent false "free" tagging
  const descHasPrice = description ? descriptionMentionsPrice(description) : false;

  // Add "free" category: explicit isFree=true, or unknown pricing (isFree not set AND no prices)
  // But NOT if description mentions actual prices
  const effectivelyFree =
    isFree === true || (isFree == null && priceMin == null && priceMax == null && !descHasPrice);
  if (effectivelyFree && !categories.includes("free")) {
    categories.push("free");
  }

  // If no real category matched (only "free" or empty), add "others"
  if (categories.length === 0 || (categories.length === 1 && categories[0] === "free")) {
    categories.unshift("others");
  }

  return categories;
}
