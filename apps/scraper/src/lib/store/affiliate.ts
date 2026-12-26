/**
 * Tag event URLs with affiliate and UTM tracking parameters.
 * Applied in the upsert pipeline before writing to Supabase.
 */
export function tagAffiliateUrl(url: string | null, source: string): string | null {
  if (url === null) return null;

  try {
    const u = new URL(url);

    if (source === "eventbrite") u.searchParams.set("aff", "sgtoday");

    // UTM params (all sources)
    u.searchParams.set("utm_source", "sgtoday");
    u.searchParams.set("utm_medium", "event_card");
    u.searchParams.set("utm_campaign", source);

    return u.toString();
  } catch {
    return url;
  }
}
