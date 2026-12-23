import { SITE_URL } from "@/lib/page-metadata";

/**
 * Strip the query string from a URL for analytics payloads — keeps origin +
 * pathname only. Audit item #145: avoid sending UTM-stamped 200+ char URLs
 * into `event_card_click.link_url`. Falls back to the bare input on any
 * parsing failure (relative paths, mailto:, tel:, malformed URLs).
 */
export function stripQuery(href: string): string {
  try {
    const u = new URL(href);
    return u.origin + u.pathname;
  } catch {
    return href;
  }
}

/**
 * Build a share URL with WhatsApp UTM tracking params.
 * Used by the share button on event cards.
 */
export function buildShareUrl(sourceUrl: string | null, title: string): string {
  const base =
    sourceUrl && sourceUrl.length > 0
      ? sourceUrl
      : `${SITE_URL}/?search=${encodeURIComponent(title)}`;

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

/**
 * Stamp UTM params on outbound event-card click URLs so source venues can
 * attribute referral traffic to SG Today instead of seeing it as direct.
 * Falls back to the bare URL if `URL` parsing fails (e.g. mailto:, tel:).
 */
export function buildOutboundUrl(sourceUrl: string, source: string): string {
  try {
    const url = new URL(sourceUrl);
    url.searchParams.set("utm_source", "sgtoday");
    url.searchParams.set("utm_medium", "event_card");
    url.searchParams.set("utm_campaign", source);
    return url.toString();
  } catch {
    return sourceUrl;
  }
}

/**
 * Stamp UTM params on outbound social-link URLs. `placement` distinguishes
 * top-nav vs footer occurrences so we can compare which placement actually
 * drives outbound clicks in GA4.
 */
export function buildSocialOutboundUrl(
  href: string,
  network: string,
  placement: "footer" | "header" = "footer",
): string {
  try {
    const url = new URL(href);
    url.searchParams.set("utm_source", "sgtoday");
    url.searchParams.set("utm_medium", placement);
    url.searchParams.set("utm_campaign", network);
    return url.toString();
  } catch {
    return href;
  }
}
