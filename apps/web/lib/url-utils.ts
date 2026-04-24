/**
 * Build a share URL with WhatsApp UTM tracking params.
 * Used by the share button on event cards.
 */
export function buildShareUrl(sourceUrl: string | null, title: string): string {
  const base =
    sourceUrl && sourceUrl.length > 0
      ? sourceUrl
      : `https://sgtoday.sg/?q=${encodeURIComponent(title)}`;

  try {
    const url = new URL(base);
    url.searchParams.set("utm_source", "whatsapp_share");
    url.searchParams.set("utm_medium", "social");
    url.searchParams.set("utm_campaign", "share");
    return url.toString();
  } catch {
    return base;
  }
}
