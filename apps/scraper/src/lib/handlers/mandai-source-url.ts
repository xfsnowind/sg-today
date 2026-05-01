/**
 * Resolve a Mandai card's source/ticket URL.
 *
 * Mandai's CMS sets `ctaLink` to one of three things:
 *   1. A real per-event detail page (e.g. `/en/discover-mandai/events/.../*.html`)
 *   2. An external official page (Minecraft, Google Forms, ...)
 *   3. Nothing (`null` / empty), or a generic ticketing index that is not
 *      specific to the event (e.g. `/en/ticketing/admission-and-rides/parks-selection.html`)
 *
 * Cases 1 and 2 are honoured as-is. Case 3 is replaced with the most specific
 * Mandai page we can derive from the card's location tags / title, so users
 * land somewhere relevant to the event instead of a global index.
 */

const BASE_URL = "https://www.mandai.com";

const EVENTS_INDEX = `${BASE_URL}/en/discover-mandai/events.html`;
const KEEPER_TALKS_INDEX = `${BASE_URL}/en/see-and-do/keeper-talks.html`;

/**
 * Tag → landing-page map. Order matters: when a card carries multiple tags
 * we pick the FIRST entry in this list that the card also has, so a card
 * with both "Bird Paradise" and "Exploria" lands on Bird Paradise (the
 * primary destination is what users actually visit).
 */
const TAG_LANDING: Array<[string, string]> = [
  ["Bird Paradise", `${BASE_URL}/en/bird-paradise.html`],
  ["Singapore Zoo", `${BASE_URL}/en/singapore-zoo.html`],
  ["Night Safari", `${BASE_URL}/en/night-safari.html`],
  ["River Wonders", `${BASE_URL}/en/river-wonders.html`],
  ["Rainforest Wild ASIA", `${BASE_URL}/en/rainforest-wild-asia.html`],
  ["Exploria", `${BASE_URL}/en/exploria.html`],
  ["Curiosity Cove", `${BASE_URL}/en/curiosity-cove.html`],
  // Green Canvas has no dedicated page; route to its parent venue (Mandai Wildlife EAST).
  ["Green Canvas", `${BASE_URL}/en/mandai-wildlife-east.html`],
  ["Mandai Wildlife WEST", `${BASE_URL}/en/mandai-wildlife-west.html`],
  ["Mandai Wildlife EAST", `${BASE_URL}/en/mandai-wildlife-east.html`],
  ["Mandai Boardwalk", `${BASE_URL}/en/mandai-boardwalk.html`],
  ["Mandai Rainforest Resort", `${BASE_URL}/en/mandai-rainforest-resort.html`],
];

export interface MandaiCardLike {
  title?: string | null;
  ctaLink?: string | null;
  filterTagPropertiesList?: Array<{ title?: string | null }> | null;
}

function isGenericTicketingPath(cta: string): boolean {
  return cta.startsWith("/en/ticketing/");
}

function landingFromTags(card: MandaiCardLike): string | null {
  const tags = (card.filterTagPropertiesList ?? [])
    .map((t) => t?.title ?? "")
    .filter((s): s is string => s.length > 0);
  if (tags.length === 0) return null;
  for (const [tagName, url] of TAG_LANDING) {
    if (tags.includes(tagName)) return url;
  }
  return null;
}

export function resolveMandaiSourceUrl(card: MandaiCardLike): string {
  const title = card.title ?? "";
  const cta = card.ctaLink ?? "";

  // Keeper Talks: Mandai aggregates these on a single index page; route there
  // instead of guessing a non-existent per-talk detail URL.
  if (/keeper\s+talk/i.test(title)) return KEEPER_TALKS_INDEX;

  if (cta.startsWith("http://") || cta.startsWith("https://")) return cta;

  if (cta.startsWith("/")) {
    if (isGenericTicketingPath(cta)) {
      return landingFromTags(card) ?? EVENTS_INDEX;
    }
    return `${BASE_URL}${cta}`;
  }

  // No usable ctaLink — derive from tags, fall back to events index.
  return landingFromTags(card) ?? EVENTS_INDEX;
}
