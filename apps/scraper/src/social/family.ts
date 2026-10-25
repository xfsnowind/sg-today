/**
 * Family theme hard drop: an event that states an adult age floor.
 *
 * The family theme is selected by category alone, so nothing read the age
 * line — on 2026-10-09 an NLB improv workshop "suitable for participants ...
 * 17 years and above" reached the family post. The floor is 16: a 13+ talk can
 * still suit a family with teenagers. Generic "accompanied by an adult" lines
 * are NOT a floor.
 */
const AGE_FLOOR =
  /\b(?:1[6-9]|[2-9]\d)\s*(?:years?|yrs?)?(?:\s*old)?\s*(?:and|&)\s*(?:above|older)\b|\b(?:1[6-9]|[2-9]\d)\s*\+|\badults? only\b|\bfor adults\b(?! (?:and|&) (?:kids|children))/i;

export function isAdultOnly(e: { title?: string | null; description?: string | null }): boolean {
  return AGE_FLOOR.test(`${e.title ?? ""} ${e.description ?? ""}`);
}

/**
 * Family theme hard drop: an investment event tagged family because it names
 * "family offices" (2026-10-23 batch: an investment conference reached both
 * family posts). A family office is a wealth manager, not a family.
 */
const FAMILY_OFFICE = /\bfamily[\s-]+offices?\b/i;

export function isFamilyOfficeEvent(e: {
  title?: string | null;
  description?: string | null;
}): boolean {
  return FAMILY_OFFICE.test(`${e.title ?? ""} ${e.description ?? ""}`);
}
