export interface MandaiPriceResult {
  price_min: number | null;
  price_max: number | null;
  currency: "SGD";
  is_free: boolean;
}

export function extractMandaiPrice(
  description: string | null | undefined,
): MandaiPriceResult | null {
  if (!description) return null;
  const match = description.match(/\$(\d+(?:\.\d+)?)\s*(?:per\s+person|per\s+pax|each|onwards)?/i);
  if (!match) return null;
  const value = Number(match[1]);
  return { price_min: value, price_max: value, currency: "SGD", is_free: false };
}
