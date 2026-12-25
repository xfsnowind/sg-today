import { readDonation } from "../handlers/_price-base.js";
import { withoutPlace } from "../handlers/onepa-description.js";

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
    "live in sg",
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
    "rugby",
    "aikido",
    "archery",
    "bouldering",
    "skating",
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
    "executive program",
    "executive programme",
  ],
  // Only distinctive multi-word or unambiguous single-word terms belong here —
  // this tier matches title AND description. Generic tokens (`tech`, `ai`,
  // `coding`) live in TITLE_ONLY_KEYWORDS below; tuned against 1,459 live
  // events, where description matches on those proved to be noise.
  tech: [
    "artificial intelligence",
    "machine learning",
    "generative ai",
    "genai",
    "llm",
    "large language model",
    "deep learning",
    "neural network",
    "data science",
    "data engineering",
    "software engineering",
    "web development",
    "app development",
    "cybersecurity",
    "cyber security",
    "infosec",
    "penetration testing",
    "devops",
    "kubernetes",
    "docker",
    "blockchain",
    "web3",
    "smart contract",
    "hackathon",
    "robotics",
    "internet of things",
    "cloud computing",
    "computer science",
    "tech talk",
    "tech meetup",
    "developer meetup",
    "coding workshop",
    "coding class",
    "learn to code",
    "programming workshop",
    "no-code",
    "low-code",
    "prompt engineering",
    "ai agent",
    "ai agents",
    "ai literacy",
    "chatgpt",
    "copilot",
    "claude code",
    "python",
    "javascript",
    "typescript",
    "kotlin",
    "golang",
    "react native",
    "node.js",
    "tensorflow",
    "pytorch",
    "aws community",
    "google cloud",
    "alibaba cloud",
    "microservices",
    "raspberry pi",
    "arduino",
    "digital literacy",
    "digital skills",
    "inclusive tech",
    "scratch programming",
    "micro:bit",
    "open source",
  ],
};

// Keywords that should ONLY match against the title (not description).
// Generic words like "walk", "run" cause too many false positives in descriptions
// (e.g., "will walk through a demo", "the programme will run for 6 months").
//
// The tech tokens are here for the same reason, measured on 1,459 live events:
// bare `code` matched "Read Chinese" reading clubs and a DIY Club via their
// descriptions ("dress code", "QR code"), and bare `ai` matched incidental
// prose. Note `digital` and `cloud` are absent from BOTH tiers on purpose —
// "Digital Light Canvas by teamLab" / "Introduction to Digital Art Workshop"
// and "Cloud Forest featuring Jurassic World" are art and nature attractions.
// The specific `digital literacy` / `cloud computing` forms above still match.
// `startup` is also deliberately absent: it tagged pure business-networking and
// investor-pitch events.
//
// The plural `sports` (#407), measured on 25,150 active events: in a description
// it is mostly "sports attire", "sports shoes" or "Delta Sports Hall". `climbing`
// and `trekking` misfire there too ("From climbing Mount Everest, to pioneering",
// "trekking routes in southern Vietnam").
const TITLE_ONLY_KEYWORDS: Record<string, string[]> = {
  sports: ["walk", "run", "sports", "climbing", "trekking"],
  tech: ["tech", "technology", "coding", "programming", "developer", "software", "ai", "cyber"],
};

// Phrases to strip from text before keyword matching (prevents false positives)
const FALSE_POSITIVE_PHRASES = [
  /\bwalk[- ]?ins?\b/gi, // "walk-in programme", "Sun walk-ins" → not sports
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
  // A venue, not an activity: "Blood Donation Drive at Bukit Canberra Sports Hall"
  /\bsports (?:hall|hub|park|cent(?:re|er)|pavilion|bar)s?\b/gi,
  // #260: praise, not a class. `\bclass\b` matches inside "world-class", which
  // filed rugby and concerts under workshops. The separator also takes the
  // no-break space, U+2010-U+2015 dashes and runs of whitespace scraped text
  // carries. "first class" and "top class" stay unstripped when spaced, because
  // "your first class is free" and "join our top class" are real classes.
  /\b(?:world|high)[\s\u00a0\u2010-\u2015-]+class\b/gi,
  /\b(?:first|top)[\u2010-\u2015-]class\b/gi,
];

// Keywords that FALSE_POSITIVE_PHRASES strips, read from the text before the
// strip. "storytime" used to sit in the family table, where it could never
// match, so a storytime-only event fell to "others" (#348).
const STRIPPED_KEYWORD_PATTERNS: Record<string, RegExp[]> = {
  family: [/\bstorytime\b/i],
};

// Extra regex patterns per category (for patterns too complex for simple keywords)
const EXTRA_PATTERNS: Record<string, RegExp[]> = {
  // "XXX Tour [anything] in Singapore" and "live in Singapore" → music. "In
  // Singapore's WWII history" names a subject, not the stop of a tour (#468),
  // unless a venue follows: "in Singapore's National Stadium".
  music: ["\\btour\\b.*", "\\blive "].map(
    (lead) =>
      new RegExp(
        `${lead}\\bin singapore\\b(?!['’]s\\b(?!(?: [\\w-]+){0,4} (?:stadium|arena|theatre|theater|hall|esplanade)\\b))`,
        "i",
      ),
  ),
  family: [
    /k.?dz/i, // "K!DZ", "KIDZ" etc. — stylized "kids"
  ],
};

// Sources whose events are almost always arts/exhibitions
const ARTS_SOURCES = new Set(["gbtb", "natgallery"]);

// Sources that primarily host music concerts — used for music hinting
const MUSIC_SOURCES = new Set(["sistic", "sportshub"]);

/**
 * thekallang's own show arenas, lower-cased for matching (#63).
 *
 * Deliberately NOT every venue the CMS reports: `Kallang Wave Mall`,
 * `OCBC Arena`, `Other Precinct Spaces` and `Stadium Roar` host fan meets,
 * community days and sport, so including them would mislabel those as shows.
 */
const ARENA_VENUES = ["national stadium", "singapore indoor stadium"];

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

/** One row of `category_keywords` as category matching reads it, without the admin-only columns. */
export interface CategoryKeywordRule {
  keyword: string;
  category: string;
  /** null = applies to all sources; otherwise restrict to this source name */
  source: string | null;
  match_scope: "title" | "description" | "both";
  priority: number;
}

/**
 * The text a learned anchor is cut from (`category-anchor.ts`) and matched against
 * (Step 0 below). One function for both, so an anchor always finds the title it
 * was learned from (#406).
 */
export function anchorText(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

const ALNUM = "A-Za-z0-9";
const boundaryCache = new Map<string, RegExp>();

/**
 * Drop the punctuation inside a word, so "K!DZ" reads as "KDZ". An "@" or an
 * HTML entity stands between two words, so it must not join them (#468):
 * "Yoga@Bishan" became "YogaBishan", and "Children&rsquo;s" became
 * "Childrenrsquo;s". An entity may come encoded twice, as "&amp;rsquo;". The
 * "@" of an email address still joins: its parts are names, and
 * "music@example.com" says nothing about the event.
 */
function foldInWordPunctuation(text: string): string {
  return text
    .replace(/&amp;(?=#?\w+;)/gi, "&")
    .replace(/&(?:rsquo|apos|#39|#x27);/gi, "'")
    .replace(/&#?\w+;/g, " ")
    .replace(/(?<=\w)@(?=\w)(?![\w-]+\.\w)/g, " ")
    .replace(/(?<=\w)[!@#$%^&*](?=\w)/g, "");
}

/**
 * Match a learned keyword against a haystack, requiring a word boundary at each
 * ASCII-alphanumeric edge of the keyword.
 *
 * Plain `includes()` let a short anchor fire inside unrelated words — `"chit"`
 * hit 29 production events, 24 with a different stored category. Because a
 * Step 0 hit skips the hardcoded block entirely, that is not additive noise: it
 * REPLACES a correct hardcoded classification.
 *
 * The guard is applied per-edge and only for ASCII alphanumerics, because CJK has
 * no word boundaries — guarding `陪你看报纸` would make it unmatchable inside a
 * longer Chinese title. Keywords with punctuation edges keep plain substring
 * behaviour on that side. A separator such as `-` still counts as a boundary, so
 * `"chit"` keeps matching `"chit-chat"` (the series it was learned from) while
 * missing `"chitchat"`.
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

/**
 * In a title, or in the label that the source puts in front of one: the event is not for families,
 * whatever its text says of them. "You may have spoken to your friends and family" is in the text of
 * a support group for adults, in a bar (#895).
 */
const ADULTS_ONLY = /\badults?[- ]only\b/i;

/** "📍 Dance Studio (Tampines CC)": where the event is, not what it is (#405). */
const VENUE_ONLY = /^📍[^—]*$/u;

/** What the categorizer reads of one event. */
export interface CategorizeInput {
  title: string;
  description?: string | null;
  source: string;
  isFree?: boolean;
  priceMin?: number | null;
  priceMax?: number | null;
  /** The rows of `category_keywords`. */
  learnedRules?: readonly CategoryKeywordRule[];
}

export interface Categorized {
  categories: string[];
  /**
   * Every learned keyword that fired, in its STORED casing, for the caller to
   * stamp `last_used_at`: this function is pure by design.
   */
  fired: string[];
}

export function categorizeEvent(event: CategorizeInput): Categorized {
  const { title, source, isFree, priceMin, priceMax, learnedRules = [] } = event;
  const scraped = withoutPlace(event);
  const description = VENUE_ONLY.test(scraped) ? "" : scraped;

  // Step 0 — DB-aware rules (sticky learning). When at least one DB rule fires,
  // trust the DeepSeek-learned classification and skip the hardcoded keyword
  // block entirely. This is what makes every upsertEvents recompute reproduce
  // DeepSeek's correction instead of clobbering it.
  const learned = matchLearnedRules(learnedRules, title, description, source);
  const found =
    learned.fired.length > 0 ? learned.categories : matchHardcodedRules(title, description, source);
  const matched = ADULTS_ONLY.test(title) ? found.filter((c) => c !== "family") : found;

  // A paid event is not free for the "complimentary drink" in its text (#813), nor is
  // "Free admission. Donation of $10 welcome" (#511).
  const isPaid =
    isFree === false ||
    (priceMin ?? 0) > 0 ||
    (priceMax ?? 0) > 0 ||
    readDonation(`${title}\n${description}`) !== null;
  const categories = isPaid ? matched.filter((category) => category !== "free") : matched;

  // Detect prices in description to prevent false "free" tagging
  const descHasPrice = descriptionMentionsPrice(description);

  // Add "free" category: explicit isFree=true, or unknown pricing (isFree not set AND no prices)
  // But NOT if description mentions actual prices
  const effectivelyFree =
    !isPaid &&
    (isFree === true || (isFree == null && priceMin == null && priceMax == null && !descHasPrice));
  if (effectivelyFree && !categories.includes("free")) {
    categories.push("free");
  }

  // If no real category matched (only "free" or empty), add "others"
  if (categories.length === 0 || (categories.length === 1 && categories[0] === "free")) {
    categories.unshift("others");
  }

  return { categories, fired: learned.fired };
}

/** The categories of the learned rules that fire on the event, in rule order. */
function matchLearnedRules(
  rules: readonly CategoryKeywordRule[],
  title: string,
  description: string,
  source: string,
): Categorized {
  // The scraped text, not what `matchHardcodedRules` reads: the phrase strip and
  // the punctuation fold serve the hardcoded tables, and an anchor was cut
  // before either.
  const titleLower = anchorText(title);
  const descLower = anchorText(description);
  const haystacks = {
    title: titleLower,
    description: descLower,
    both: `${titleLower} ${descLower}`,
  };
  const firing = rules.filter(
    (rule) =>
      (rule.source == null || rule.source === source) &&
      matchesKeyword(haystacks[rule.match_scope], rule.keyword.toLowerCase()),
  );
  return {
    categories: [...new Set(firing.map((rule) => rule.category))],
    fired: [...new Set(firing.map((rule) => rule.keyword))],
  };
}

/** The categories of the keyword tables and the source rules, in table order. */
function matchHardcodedRules(title: string, description: string, source: string): string[] {
  const unstrippedText = foldInWordPunctuation(`${title} ${description}`);
  const text = stripFalsePositives(unstrippedText);
  const titleText = stripFalsePositives(foldInWordPunctuation(title));
  const categories = new Set<string>();

  for (const [category, patterns] of Object.entries(CATEGORY_PATTERNS)) {
    if (
      patterns.some((re) => re.test(text)) ||
      STRIPPED_KEYWORD_PATTERNS[category]?.some((re) => re.test(unstrippedText))
    ) {
      categories.add(category);
    }
  }

  // Check title-only keywords (generic words that cause false positives in descriptions)
  for (const [category, patterns] of Object.entries(TITLE_ONLY_PATTERNS)) {
    if (patterns.some((re) => re.test(titleText))) categories.add(category);
  }

  // Source-aware: gbtb/natgallery events default to arts
  if (ARTS_SOURCES.has(source)) categories.add("arts");

  // Source-aware: sistic/sportshub events with tour/live in title likely need "music"
  if (MUSIC_SOURCES.has(source) && /\b(tour|live)\b/i.test(title)) categories.add("music");

  // Source-aware: a sportshub show at one of its own arenas is a show (#63).
  //
  // The rule above reads the title's WORDING, which a stadium tour can dodge
  // entirely: "Maroon 5 Asia 2027" carries no tour/live/concert/band keyword,
  // so it fell through to `others` and dropped out of /events/[date]/music.
  // Artist names are unbounded, so no keyword table can close this.
  //
  // The venue can't be hidden by naming. thekallang's `venue` field is
  // CMS-authoritative and only ever names its own venues, so an ARENA venue
  // plus the CMS's own `Entertainment` tag identifies a show without reading
  // the title at all. Owner's call (2026-09-02): "Music & Nightlife" covers
  // shows generally — comedy and theatre included — so no genre split here.
  //
  // Deliberately narrow, because the arenas also host sport and community
  // events: BOTH the Entertainment tag AND an arena must be present. Mall /
  // OCBC Arena / precinct rows are excluded by ARENA_VENUES, and the tag keeps
  // tennis and pickleball at the National Stadium out.
  if (
    source === "sportshub" &&
    /\bEntertainment\b/i.test(titleText) &&
    ARENA_VENUES.some((v) => text.toLowerCase().includes(v))
  ) {
    categories.add("music");
  }

  return [...categories];
}

/** Drop the known phrases that hold a keyword and mean something else. */
function stripFalsePositives(text: string): string {
  return FALSE_POSITIVE_PHRASES.reduce((rest, re) => rest.replace(re, ""), text);
}

/**
 * A category answer with the event's own `free` tag. The tag says whether the
 * event is free now. A stored answer has what it was when the answer was
 * bought, or, through the title key, what another event was.
 */
export function withOwnFree(answer: string[], current: string[]): string[] {
  const categories = answer.filter((c) => c !== "free");
  return current.includes("free") ? [...categories, "free"] : categories;
}

/**
 * A cached DeepSeek answer plus what the hint added. The cached categories
 * stay first, so the row keeps the primary category it had, and `others` goes
 * once the hint supplies a real one.
 */
export function mergeCachedCategory(cached: string[], recomputed: string[]): string[] {
  const all = [...new Set([...cached, ...recomputed])];
  return withOwnFree(
    all.filter((c) => c !== "others"),
    recomputed,
  );
}

/**
 * Detect events whose computed category is "suspicious" enough to send to
 * DeepSeek for reclassification. Two signals:
 *
 *   1. `["others"]` is the only non-free category — no keyword matched at all,
 *      so the event landed in the fallback bucket.
 *   2. `sistic` / `sportshub` with `["arts"]` only — those venues host plenty of
 *      music concerts that miss the music keyword block.
 *
 * Shared by `runCategoryFix` and the upsert so the two stay in sync.
 */
export function isSuspiciousCategory(category: string[], source: string): boolean {
  const nonFree = category.filter((c) => c !== "free");

  if (nonFree.length === 1 && nonFree[0] === "others") return true;

  if (
    (source === "sistic" || source === "sportshub") &&
    nonFree.length === 1 &&
    nonFree[0] === "arts"
  ) {
    return true;
  }

  return false;
}

/**
 * Whether the answer DeepSeek gave about a row on an earlier run may replace
 * its category. `lifted`: the bare title is suspicious and only the source's
 * hint is not.
 */
export function takesCachedAnswer(
  row: { source: string; category: string[] | null },
  lifted: boolean,
): boolean {
  return lifted || isSuspiciousCategory(row.category ?? [], row.source);
}
