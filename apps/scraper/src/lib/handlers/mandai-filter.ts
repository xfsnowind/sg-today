import type { MandaiCard } from "../../sources/mandai.js";

export type FilterDecision = { ok: true; review?: "needs_review" } | { ok: false };

export function isLikelyMandaiEvent(card: MandaiCard): FilterDecision {
  const cta = card.ctaLink ?? "";
  if (/\.pdf(\?|#|$)/i.test(cta)) return { ok: false };
  if (cta.includes("/venues-for-hire/")) return { ok: false };
  if (cta.includes("/see-and-do/selfie-")) return { ok: false };
  return { ok: true };
}
