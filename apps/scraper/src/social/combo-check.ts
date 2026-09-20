// Is each slide's `P|S` pairing one the library can carry for its photo?
//
// Phase B picks a photo treatment and a style per event, and the pick was
// checked only by eye until the library could say what its own geometry
// refuses: four pairings whose zones cannot meet, `P11-left-right` for a
// landscape source (a 300-400px void beside the type whatever the style does),
// and any style but the type-led five for an event with no photo. In one
// regenerated week three Instagram slides carried `P11` on a landscape photo;
// every one failed the gate, and every one was avoidable before the render.
//
// Pure: takes the picks and the source dimensions, returns verdicts. The CLI
// (`scripts/social-check-combos.ts`) reads `post.json` and the raw photos.
import { NO_PHOTO_STYLES, incompatibleCombos, treatmentSuits } from "./ps/index.js";

export interface ComboPick {
  title: string;
  photo_treatment?: string;
  style_example?: string;
}

export type ComboStatus = "ok" | "unpicked" | "refused" | "unsuited" | "no-photo-style";

export interface ComboVerdict {
  /** 1-based slide index, as `event-N.jpg` is numbered. */
  index: number;
  title: string;
  slug: string;
  status: ComboStatus;
  reason: string;
}

/**
 * One verdict per event. `sources[i]` is the event's raw photo size, or null
 * when it has none; a missing entry counts as null.
 */
export function checkCombos(
  picks: readonly ComboPick[],
  sources: ReadonlyArray<{ w: number; h: number } | null>,
  posters: ReadonlyArray<boolean> = [],
): ComboVerdict[] {
  const refused = incompatibleCombos();
  return picks.map((e, i) => {
    const index = i + 1;
    const p = e.photo_treatment;
    const s = e.style_example;
    const slug = `${p ?? "?"}|${s ?? "?"}`;
    const source = sources[i] ?? null;
    if (p === undefined || s === undefined) {
      return {
        index,
        title: e.title,
        slug,
        status: "unpicked",
        reason: "post.json carries no photo_treatment / style_example for this event",
      };
    }
    if (refused[slug] !== undefined)
      return { index, title: e.title, slug, status: "refused", reason: refused[slug] };
    const poster = posters[i] === true;
    if (!treatmentSuits(p, source, { poster })) {
      return {
        index,
        title: e.title,
        slug,
        status: "unsuited",
        reason: poster
          ? `${p} crops or bleeds, and this source is a poster with its own title (see TREATMENT_HINTS.photoOnly)`
          : `${p} is written for portrait sources; this one is ${source?.w}x${source?.h} (aspect ${((source?.w ?? 0) / (source?.h ?? 1)).toFixed(2)})`,
      };
    }
    if (source === null && !NO_PHOTO_STYLES.has(s)) {
      return {
        index,
        title: e.title,
        slug,
        status: "no-photo-style",
        reason: `no photo: only ${[...NO_PHOTO_STYLES].join(", ")} carry a slide typographically`,
      };
    }
    return { index, title: e.title, slug, status: "ok", reason: "" };
  });
}

/**
 * Which `raw/event-N.jpg` belongs to a `post.json` event.
 *
 * `raw/` is numbered by DOWNLOAD order (`_persist.json`), `post.json` by
 * publish order after drops and reorders — on one family post they differed on
 * 7 of 16 slides, and pairing by index put event 1's photo on slide 3. Match on
 * title; fall back to the index only when the title is not in the persist file.
 */
export function rawIndexFor(
  title: string,
  persistTitles: readonly string[],
  fallbackIndex: number,
): number {
  const i = persistTitles.indexOf(title);
  return (i === -1 ? fallbackIndex : i) + 1;
}
