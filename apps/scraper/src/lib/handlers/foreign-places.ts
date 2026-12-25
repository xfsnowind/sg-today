/**
 * Cities and halls abroad, for the sources whose texts name a place and no country: the SISTIC
 * scraper (`sistic-place.ts`) and the social posts (`social/event-facts.ts`).
 */

/**
 * Foreign place tokens that appear in a VENUE name. Overseas resale listings
 * reach the SISTIC feed (`axs-` ids) carrying their real venue.
 *
 * ADD freely. Do NOT extend this to titles: for the live-music theme, Japanese
 * and Korean acts playing Singapore are the norm, so a title match would drop
 * real events — "YOASOBI Asia Tour" at Singapore Indoor Stadium is exactly the
 * kind of pick the theme exists for.
 */
export const FOREIGN_VENUE_TOKENS = [
  "yokohama",
  "tokyo",
  "osaka",
  "nagoya",
  "saitama",
  "fukuoka",
  "sapporo",
  "kyoto",
  "seoul",
  "busan",
  "incheon",
  "taipei",
  "kaohsiung",
  "hong kong",
  "macau",
  "shanghai",
  "beijing",
  "guangzhou",
  "shenzhen",
  "chengdu",
  "bangkok",
  "jakarta",
  "surabaya",
  "manila",
  "kuala lumpur",
  "johor",
  "penang",
  "genting",
  "hanoi",
  "ho chi minh",
  "phnom penh",
  "sydney",
  "melbourne",
  "brisbane",
  "perth",
  "auckland",
  "mumbai",
  "delhi",
  "bengaluru",
  "dubai",
  "london",
  "paris",
  "berlin",
  "new york",
  "los angeles",
  "san francisco",
  "seattle",
  // Foreign halls whose names carry no city. "Ciputra Artpreneur Theater" is
  // Jakarta (UNDERTALE Symphony, SISTIC, 2026-09-28 live-music).
  "ciputra",
];

/** Whether a venue text names a place abroad, and not Singapore. */
export function namesForeignPlace(text: string): boolean {
  const venue = text.toLowerCase();
  return (
    !venue.includes("singapore") && FOREIGN_VENUE_TOKENS.some((place) => venue.includes(place))
  );
}
