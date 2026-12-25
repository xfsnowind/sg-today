/** The price of an event as its row stores it. */
interface StoredPrice {
  source: string;
  is_free: boolean;
  price_min?: number | null;
  price_max?: number | null;
}

/**
 * What the dearest ticket costs of an event that has a free ticket and a paid one, else null
 * (#869). Its row has a price from 0 and `is_free: false`, so the free filters leave it out.
 *
 * Every place that prints a price asks this one and writes "Free – S$19": "S$0–S$19" hides the
 * free ticket, and so does printing nothing.
 *
 * Only for Eventbrite, whose scraper reads the tickets one by one. The 0 of another source can be
 * the rate of a toddler or a resident, as in the rows that onepa stored before #869.
 */
export function paidBesideFree({
  source,
  is_free,
  price_min,
  price_max,
}: StoredPrice): number | null {
  return source === "eventbrite" && !is_free && price_min === 0 && price_max ? price_max : null;
}
