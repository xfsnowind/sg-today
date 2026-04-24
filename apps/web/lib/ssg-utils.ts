import {
  DATES,
  CATEGORIES,
  DATE_LABELS,
  CATEGORY_LABELS,
  type DateParam,
} from "@/lib/ssg-constants";

export interface RelatedLink {
  href: string;
  label: string;
}

export function generateRelatedLinks(
  date: string,
  category?: string,
): { sameDateLinks: RelatedLink[]; sameCategoryLinks: RelatedLink[] } {
  const sameDateLinks: RelatedLink[] = [];
  const sameCategoryLinks: RelatedLink[] = [];

  if (category) {
    // Other categories for the same date
    for (const cat of CATEGORIES) {
      if (cat === category) continue;
      sameDateLinks.push({
        href: `/events/${date}/${cat}`,
        label: CATEGORY_LABELS[cat],
      });
    }

    // Other dates for the same category
    for (const d of DATES) {
      if (d === date) continue;
      sameCategoryLinks.push({
        href: `/events/${d}/${category}`,
        label: DATE_LABELS[d],
      });
    }
  } else {
    // Date-only page: show other dates (no category cross-links)
    for (const d of DATES) {
      if (d === date) continue;
      sameCategoryLinks.push({
        href: `/events/${d}`,
        label: DATE_LABELS[d as DateParam],
      });
    }
  }

  return { sameDateLinks, sameCategoryLinks };
}
