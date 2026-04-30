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
  const re = /(?<context>[^.]*?)\$(?<amount>\d+(?:\.\d+)?)(?<suffix>[^.]*)/gi;
  for (const match of description.matchAll(re)) {
    const ctx = `${match.groups!.context} ${match.groups!.suffix}`;
    if (FEE_CONTEXT.test(ctx)) continue;
    const value = Number(match.groups!.amount);
    return { price_min: value, price_max: value, currency: "SGD", is_free: false };
  }
  return null;
}
