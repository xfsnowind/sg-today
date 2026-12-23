import { describe, expect, it } from "vitest";
import { categorizeEvent, type CategoryKeywordRule } from "../../src/lib/category/categorize.js";

/**
 * A golden table for `categorizeEvent`: each input maps to the whole output,
 * the categories in order and the learned keywords that fired. It records
 * today's behaviour, so a reshape of the function (SEXT-11 in #69: an object
 * signature, the fired keywords returned instead of written to a Set) must
 * keep every row equal.
 *
 * One row per branch of the function: each keyword table, the title-only
 * words, the false-positive strip, the punctuation fold, the source rules, the
 * free and "others" fallbacks, and Step 0's learned keywords.
 */

interface Row {
  title: string;
  description?: string | null;
  isFree?: boolean;
  source?: string;
  priceMin?: number | null;
  priceMax?: number | null;
  dbKeywords?: CategoryKeywordRule[];
}

const rule = (
  r: Partial<CategoryKeywordRule> & Pick<CategoryKeywordRule, "keyword" | "category">,
) => ({ source: null, match_scope: "both", priority: 1, ...r }) as CategoryKeywordRule;

const CHIT = rule({ keyword: "chit", category: "family", match_scope: "title" });

const TABLE: Array<[string, Row, { categories: string[]; fired: string[] }]> = [
  // One keyword table each.
  [
    "music keyword",
    { title: "Jazz Night at the Esplanade", isFree: false },
    { categories: ["music"], fired: [] },
  ],
  [
    "arts keyword",
    { title: "Monet Exhibition Opening", isFree: false },
    { categories: ["arts"], fired: [] },
  ],
  [
    "food keyword",
    { title: "Hawker Food Trail", isFree: false },
    { categories: ["food"], fired: [] },
  ],
  [
    "sports keyword",
    { title: "Sunrise Yoga in the Park", isFree: false },
    { categories: ["sports"], fired: [] },
  ],
  [
    "family keyword",
    { title: "Puppet Show for Toddlers", isFree: false },
    { categories: ["family"], fired: [] },
  ],
  [
    "workshops keyword",
    { title: "Pottery Workshop", isFree: false },
    { categories: ["workshops"], fired: [] },
  ],
  [
    "tech keyword",
    { title: "Kubernetes Meetup", isFree: false },
    { categories: ["tech"], fired: [] },
  ],
  [
    "the free keyword table tags free even when isFree is false",
    { title: "Free Admission Day at the Museum", isFree: false },
    { categories: ["arts", "free"], fired: [] },
  ],
  [
    "several tables, in table order",
    { title: "Kids Pottery Class with Live Music", isFree: false },
    { categories: ["music", "family", "workshops"], fired: [] },
  ],
  [
    "a keyword matches the whole word only",
    { title: "Brunch for Families", isFree: false },
    { categories: ["food"], fired: [] },
  ],
  [
    "a keyword in the description counts",
    { title: "Saturday Session", description: "An evening of jazz standards", isFree: false },
    { categories: ["music"], fired: [] },
  ],

  // Title-only words.
  [
    "title-only sports word",
    { title: "Night Run at Marina Bay", isFree: false },
    { categories: ["sports"], fired: [] },
  ],
  [
    "title-only tech word",
    { title: "AI for Beginners", isFree: false },
    { categories: ["tech"], fired: [] },
  ],
  [
    "a title-only word in the description does not count",
    {
      title: "Morning Session",
      description: "Bring shoes, we walk and run together",
      isFree: false,
    },
    { categories: ["others"], fired: [] },
  ],

  // False-positive phrases are stripped before matching.
  [
    "walk-in is stripped, so walk does not tag sports",
    { title: "Walk-in Calligraphy Session", isFree: false },
    { categories: ["workshops"], fired: [] },
  ],
  [
    "cardio dance is stripped, so dance does not tag arts",
    { title: "Cardio Dance Fitness", isFree: false },
    { categories: ["sports"], fired: [] },
  ],
  [
    "storytime is stripped, but family still reads it (#348)",
    { title: "Storytime at the Library", isFree: false },
    { categories: ["family"], fired: [] },
  ],
  [
    "storytime's family keeps its place in the category order",
    { title: "Storytime Concert", isFree: false },
    { categories: ["music", "family"], fired: [] },
  ],
  [
    "storytime's family comes before a category later in the table",
    { title: "Storytime & Craft Workshop", isFree: false },
    { categories: ["family", "workshops"], fired: [] },
  ],
  [
    "a learned keyword still skips storytime's family",
    {
      title: "Book Club Storytime",
      isFree: false,
      dbKeywords: [rule({ keyword: "book club", category: "arts" })],
    },
    { categories: ["arts"], fired: ["book club"] },
  ],

  // Punctuation fold and the extra patterns.
  [
    "K!DZ folds to KDZ and reads as kids",
    { title: "K!DZ Fun Day", isFree: false },
    { categories: ["family"], fired: [] },
  ],
  [
    "a tour in Singapore reads as music",
    { title: "Maroon 5 Tour 2027 in Singapore", isFree: false },
    { categories: ["music"], fired: [] },
  ],
  [
    "a CJK keyword matches without word boundaries",
    { title: "亲子绘本阅读", isFree: false },
    { categories: ["family"], fired: [] },
  ],

  // Source rules.
  [
    "gbtb defaults to arts",
    { title: "Orchid Display", isFree: false, source: "gbtb" },
    { categories: ["arts"], fired: [] },
  ],
  [
    "natgallery defaults to arts",
    { title: "Orchid Display", isFree: false, source: "natgallery" },
    { categories: ["arts"], fired: [] },
  ],
  [
    "a sistic title with live reads as music",
    { title: "Ed Sheeran Live", isFree: false, source: "sistic" },
    { categories: ["music"], fired: [] },
  ],
  [
    "the same title from no source is others",
    { title: "Ed Sheeran Live", isFree: false },
    { categories: ["others"], fired: [] },
  ],
  [
    "a sportshub Entertainment row at an arena reads as music",
    {
      title: "Entertainment Maroon 5 Asia 2027",
      description: "Venue: National Stadium",
      isFree: false,
      source: "sportshub",
    },
    { categories: ["music"], fired: [] },
  ],
  [
    "a sportshub Entertainment row off the arenas stays others",
    {
      title: "Entertainment Fan Meet",
      description: "Venue: OCBC Arena",
      isFree: false,
      source: "sportshub",
    },
    { categories: ["others"], fired: [] },
  ],
  [
    "a sportshub arena row without the Entertainment tag stays others",
    {
      title: "Community Day",
      description: "Venue: National Stadium",
      isFree: false,
      source: "sportshub",
    },
    { categories: ["others"], fired: [] },
  ],

  // Free and others.
  [
    "unknown price with no price anywhere is free",
    { title: "Community Picnic" },
    { categories: ["others", "free"], fired: [] },
  ],
  [
    "a price in the description is not free",
    { title: "Community Picnic", description: "Tickets from $15" },
    { categories: ["others"], fired: [] },
  ],
  [
    "a known minimum price is not free",
    { title: "Community Picnic", priceMin: 10 },
    { categories: ["others"], fired: [] },
  ],
  [
    "isFree true is free",
    { title: "Community Picnic", isFree: true },
    { categories: ["others", "free"], fired: [] },
  ],
  [
    "free follows a real category",
    { title: "Jazz Night", isFree: true },
    { categories: ["music", "free"], fired: [] },
  ],
  [
    "isFree false with no keyword is others",
    { title: "Community Picnic", isFree: false },
    { categories: ["others"], fired: [] },
  ],

  // Step 0: learned keywords replace the hardcoded tables when one fires.
  [
    "a learned keyword fires at a separator boundary",
    { title: "Chit-Chat Café", isFree: false, dbKeywords: [CHIT] },
    { categories: ["family"], fired: ["chit"] },
  ],
  [
    "a learned keyword inside a word does not fire",
    { title: "Chitchat Hour", isFree: false, dbKeywords: [CHIT] },
    { categories: ["others"], fired: [] },
  ],
  [
    "a learned keyword skips the hardcoded tables and reports its stored casing",
    {
      title: "Jazz Night",
      isFree: false,
      dbKeywords: [rule({ keyword: "Jazz Night", category: "arts" })],
    },
    { categories: ["arts"], fired: ["Jazz Night"] },
  ],
  [
    "a learned keyword of another source is skipped",
    {
      title: "Jazz Night",
      isFree: false,
      source: "esplanade",
      dbKeywords: [rule({ keyword: "jazz night", category: "arts", source: "sistic" })],
    },
    { categories: ["music"], fired: [] },
  ],
  [
    "a description-scoped keyword reads the description only",
    {
      title: "Evening Session",
      description: "a mahjong social",
      isFree: false,
      dbKeywords: [rule({ keyword: "mahjong", category: "family", match_scope: "description" })],
    },
    { categories: ["family"], fired: ["mahjong"] },
  ],
  [
    "a title-scoped keyword does not read the description",
    {
      title: "Evening Session",
      description: "a mahjong social",
      isFree: false,
      dbKeywords: [rule({ keyword: "mahjong", category: "family", match_scope: "title" })],
    },
    { categories: ["others"], fired: [] },
  ],
  [
    "two learned keywords fire in rule order, one category each",
    {
      title: "Chit-Chat and Mahjong",
      isFree: false,
      dbKeywords: [
        rule({ keyword: "mahjong", category: "arts" }),
        CHIT,
        rule({ keyword: "chat", category: "family" }),
      ],
    },
    { categories: ["arts", "family"], fired: ["mahjong", "chit", "chat"] },
  ],
  [
    "free still follows a learned category",
    { title: "Chit-Chat Café", isFree: true, dbKeywords: [CHIT] },
    { categories: ["family", "free"], fired: ["chit"] },
  ],
];

describe("categorizeEvent golden table", () => {
  it.each(TABLE)("%s", (_name, row, expected) => {
    const fired = new Set<string>();
    const categories = categorizeEvent(
      row.title,
      row.description,
      row.isFree,
      row.source,
      row.priceMin,
      row.priceMax,
      row.dbKeywords,
      fired,
    );
    expect({ categories, fired: [...fired] }).toEqual(expected);
  });
});
