export interface MandaiPriceResult {
  price_min: number | null;
  price_max: number | null;
  currency: "SGD";
  is_free: boolean;
}

const FEE_CONTEXT = /(fee|deposit|service charge|surcharge|cancellation|refundable)/i;

export function extractMandaiPrice(
  description: string | null | undefined,
): MandaiPriceResult | null {
  if (!description) return null;
  if (/\b(free admission|complimentary|free entry|no charge)\b/i.test(description)) {
    return { price_min: null, price_max: null, currency: "SGD", is_free: true };
  }
  const rangeMatch = description.match(/\$(\d+(?:\.\d+)?)\s*[-–—]\s*\$(\d+(?:\.\d+)?)/);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    const idx = rangeMatch.index ?? 0;
    const ctx = description.slice(Math.max(0, idx - 30), idx + rangeMatch[0].length + 30);
    if (!FEE_CONTEXT.test(ctx)) {
      return {
        price_min: Math.min(a, b),
        price_max: Math.max(a, b),
        currency: "SGD",
        is_free: false,
      };
    }
  }
  const re = /(?<context>[^.]*?)\$(?<amount>\d+(?:\.\d+)?)(?<suffix>[^.]*)/gi;
  for (const match of description.matchAll(re)) {
    const ctx = `${match.groups!.context} ${match.groups!.suffix}`;
    if (FEE_CONTEXT.test(ctx)) continue;
    const value = Number(match.groups!.amount);
    return { price_min: value, price_max: value, currency: "SGD", is_free: false };
  }
  return null;
}
