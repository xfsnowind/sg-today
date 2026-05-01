import type { MandaiCard } from "../../sources/mandai.js";

export type FilterDecision = { ok: true; review?: "needs_review" } | { ok: false };

const ALLOWED_HOSTS = new Set([
  "www.mandai.com",
  "mandai.com",
  "tickets.mandai.com",
  "www.minecraftexperience.com",
  "minecraftexperience.com",
  "forms.gle",
  "docs.google.com",
]);

function ctaHost(cta: string): string | null {
  if (!cta) return null;
  if (cta.startsWith("/")) return "www.mandai.com";
  try {
    return new URL(cta).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function isLikelyMandaiEvent(card: MandaiCard): FilterDecision {
  const cta = card.ctaLink ?? "";
  if (/\.pdf(\?|#|$)/i.test(cta)) return { ok: false };
  if (cta.includes("/venues-for-hire/")) return { ok: false };
  if (cta.includes("/see-and-do/selfie-")) return { ok: false };
  const host = ctaHost(cta);
  if (host && !ALLOWED_HOSTS.has(host)) return { ok: false };
  const dl = card.dateLabels;
  const hasDate =
    (typeof dl === "string" && dl.trim().length > 0) ||
    (Array.isArray(dl) && dl.length > 0 && typeof dl[0] === "string" && dl[0].trim().length > 0);
  if (!hasDate) return { ok: false };
  const desc = (card.shortDescription ?? card.description ?? "").toString();
  if (/stay tuned|coming soon/i.test(desc)) return { ok: true, review: "needs_review" };
  return { ok: true };
}
