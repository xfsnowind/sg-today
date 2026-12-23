import type { Event } from "@sg-today/types";

export type ExhibitionType =
  | "art_galleries"
  | "performances"
  | "gardens_outdoors"
  | "wildlife_nature"
  | "heritage_culture"
  | "light_immersive"
  | "family_theme_parks"
  | "other_experiences";

export type IndoorOutdoor = "indoor" | "outdoor" | "mixed";

export interface ExhibitionClassification {
  type: ExhibitionType;
  indoorOutdoor: IndoorOutdoor;
}

export const EXHIBITION_TYPE_META: Record<
  ExhibitionType,
  { label: string; labelKey: string; emoji: string; slug: string; order: number }
> = {
  art_galleries: {
    label: "Art & Galleries",
    labelKey: "typeArt",
    emoji: "🎨",
    slug: "art-galleries",
    order: 1,
  },
  performances: {
    label: "Theatre & Performances",
    labelKey: "typePerformance",
    emoji: "🎭",
    slug: "performances",
    order: 2,
  },
  gardens_outdoors: {
    label: "Gardens, Trails & Outdoors",
    labelKey: "typeGardens",
    emoji: "🌿",
    slug: "gardens-outdoors",
    order: 3,
  },
  wildlife_nature: {
    label: "Wildlife & Nature",
    labelKey: "typeWildlife",
    emoji: "🦁",
    slug: "wildlife-nature",
    order: 4,
  },
  heritage_culture: {
    label: "Heritage & Culture",
    labelKey: "typeHeritage",
    emoji: "🏛",
    slug: "heritage-culture",
    order: 5,
  },
  light_immersive: {
    label: "Light, Sound & Immersive",
    labelKey: "typeImmersive",
    emoji: "✨",
    slug: "light-immersive",
    order: 6,
  },
  family_theme_parks: {
    label: "Family & Theme Parks",
    labelKey: "typeFamily",
    emoji: "🎢",
    slug: "family-theme-parks",
    order: 7,
  },
  other_experiences: {
    label: "Other Experiences",
    labelKey: "typeOther",
    emoji: "···",
    slug: "other-experiences",
    order: 99,
  },
};

/** Every type, in the order of the sections. */
const TYPES = (Object.keys(EXHIBITION_TYPE_META) as ExhibitionType[]).sort(
  (a, b) => EXHIBITION_TYPE_META[a].order - EXHIBITION_TYPE_META[b].order,
);

/** A type with fewer exhibitions than this has no section of its own. */
const SPARSE_THRESHOLD = 3;

type ClassifyInput = Pick<Event, "title" | "source"> & { category?: string[] | null };

export function classify(e: ClassifyInput): ExhibitionClassification {
  const title = (e.title ?? "").toLowerCase();
  const cats = e.category ?? [];

  if (e.source === "natgallery") return { type: "art_galleries", indoorOutdoor: "indoor" };
  if (e.source === "heritage-museum") return { type: "heritage_culture", indoorOutdoor: "indoor" };
  if (e.source === "esplanade") return { type: "performances", indoorOutdoor: "indoor" };
  if (e.source === "mandai") return { type: "wildlife_nature", indoorOutdoor: "outdoor" };

  if (e.source === "gbtb") {
    if (/\b(light|festival|installation)\b/.test(title) || /light.{0,10}trail/.test(title))
      return { type: "light_immersive", indoorOutdoor: "outdoor" };
    if (/\b(dome|cloud forest)\b/.test(title))
      return { type: "gardens_outdoors", indoorOutdoor: "indoor" };
    return { type: "gardens_outdoors", indoorOutdoor: "outdoor" };
  }

  if (e.source === "sentosa") {
    if (cats.includes("family")) return { type: "family_theme_parks", indoorOutdoor: "mixed" };
    return { type: "other_experiences", indoorOutdoor: "mixed" };
  }

  if (e.source === "visitsg" || e.source === "onepa") {
    if (/\b(museum|gallery|art|exhibition)\b/.test(title))
      return { type: "art_galleries", indoorOutdoor: "indoor" };
    if (/\b(heritage|trail|peranakan|chinese|malay|indian|kampong)\b/.test(title))
      return { type: "heritage_culture", indoorOutdoor: "mixed" };
    if (/\b(garden|park|nature)\b/.test(title))
      return { type: "gardens_outdoors", indoorOutdoor: "outdoor" };
    if (/\b(zoo|wildlife|aquarium|safari)\b/.test(title))
      return { type: "wildlife_nature", indoorOutdoor: "outdoor" };
    if (/\b(show|musical|theatre|theater)\b/.test(title))
      return { type: "performances", indoorOutdoor: "indoor" };
    if (/\b(light|immersive|installation)\b/.test(title))
      return { type: "light_immersive", indoorOutdoor: "indoor" };
  }

  if (/\b(exhibition|gallery|museum)\b/.test(title))
    return { type: "art_galleries", indoorOutdoor: "indoor" };

  return { type: "other_experiences", indoorOutdoor: "mixed" };
}

/**
 * The sections of /exhibitions and of its markdown twin, in order. A sparse
 * type's rows go to the end of "Other Experiences", type by type in `foldOrder`:
 * the page folds in section order, the markdown in the order the types come.
 */
export function groupByExhibitionType(
  events: ReadonlyArray<Event>,
  foldOrder: ReadonlyArray<ExhibitionType> = TYPES,
): [ExhibitionType, Event[]][] {
  const sections = new Map(TYPES.map((type): [ExhibitionType, Event[]] => [type, []]));
  for (const e of events) sections.get(classify(e).type)!.push(e);
  const other = sections.get("other_experiences")!;
  for (const type of foldOrder) {
    const rows = sections.get(type)!;
    if (rows !== other && rows.length < SPARSE_THRESHOLD) other.push(...rows.splice(0));
  }
  return [...sections].filter(([, rows]) => rows.length > 0);
}
