/**
 * Map of scraper source slugs to human-readable names + canonical URLs.
 * Used by JSON-LD `Event.organizer` so Google sees a real publisher name
 * instead of the raw slug ("eventbrite", "sistic", ...).
 */

/**
 * Canonical source count, derived from `apps/scraper/src/sources/` and the
 * row count in `/data-sources.txt`. Used everywhere we mention "N official
 * sources" so the public number stays in sync. Update this constant — and
 * SOURCE_LABELS / SOURCE_URLS / data-sources.txt — when a scraper is added
 * or removed.
 */
export const SOURCE_COUNT = 18;

export const SOURCE_LABELS: Record<string, string> = {
  eventbrite: "Eventbrite",
  sistic: "SISTIC",
  meetup: "Meetup",
  onepa: "PA (People's Association)",
  nlb: "National Library Board",
  nparks: "National Parks Board",
  natgallery: "National Gallery Singapore",
  gbtb: "Gardens by the Bay",
  esplanade: "Esplanade",
  sentosa: "Sentosa",
  mandai: "Mandai Wildlife Reserve",
  sportshub: "Singapore Sports Hub",
  visitsg: "Visit Singapore",
  activesg: "ActiveSG",
  luma: "Luma",
  "heritage-museum": "Heritage SG — Museums",
  "heritage-fest": "Singapore HeritageFest",
};

export const SOURCE_URLS: Record<string, string> = {
  eventbrite: "https://www.eventbrite.sg",
  sistic: "https://www.sistic.com.sg",
  meetup: "https://www.meetup.com",
  onepa: "https://www.onepa.gov.sg",
  nlb: "https://www.nlb.gov.sg",
  nparks: "https://www.nparks.gov.sg",
  natgallery: "https://www.nationalgallery.sg",
  gbtb: "https://www.gardensbythebay.com.sg",
  esplanade: "https://www.esplanade.com",
  sentosa: "https://www.sentosa.com.sg",
  mandai: "https://www.mandai.com",
  sportshub: "https://www.thekallang.com.sg",
  visitsg: "https://www.visitsingapore.com",
  activesg: "https://activesgcircle.gov.sg",
  luma: "https://luma.com",
  "heritage-museum": "https://www.heritage.sg",
  "heritage-fest": "https://www.heritage.sg/sgheritagefest",
};

export function prettySourceName(slug: string): string {
  return SOURCE_LABELS[slug] ?? slug;
}

export function sourceUrl(slug: string): string | null {
  return SOURCE_URLS[slug] ?? null;
}
