/**
 * Keep the live-music THEME to music.
 *
 * `live-music` selects `categoryFilter: "music"`, and on the site that
 * category deliberately covers shows generally — comedy and theatre included
 * (owner's call, 2026-09-02; see the sportshub rule in lib/categorize.ts). So a
 * dinosaur show and a racing talk are correctly "music" there, and the
 * 2026-10-01 live-music posts carried both. The narrowing belongs to the theme,
 * not the category.
 *
 * SISTIC states each event's genre itself (detail API `primary_genre`), which
 * is a better signal than any title keyword: "DINO-A-LIVE" and "Racing Live"
 * are exactly the titles the category's tour/live hint was written to catch.
 */

/** SISTIC primary genres that are shows but not music. Add a genre only after seeing it on a real event. */
export const NON_MUSIC_SISTIC_GENRES = new Set([
  "Family Entertainment", // dino2026 — DINO-A-LIVE dinosaur show
  "Experience", // mclaren1026 — McLaren Racing Live, an on-stage conversation
  "Comedy", // standupcomedy1026 — Stand-Up Comedy and Friends, 2026-10-08 batch
  "Family", // spellbound0127 — Suhani Shah, a mentalist, 2026-10-17 batch
  "Course, Training or Workshop", // lite_avocadopianoseedsnov2026 — kids' piano class, 2026-10-17 batch
  "Dance", // lite_chinchillastarjamvol2 — Chinchilla Star Jam, a breaking battle, 2026-10-17 batch
  "Film/Movies", // sons1226 — National Theatre Live All My Sons, a screening, 2026-10-23 batch
]);

/**
 * Stand-up from a source that states no genre (Eventbrite's "East Coast Comedy
 * Presents : Carmen Lynch", 2026-10-08 batch). Same arms as `clusterOf`'s
 * comedy cluster in phase-a.ts, plus 脱口秀.
 */
const COMEDY_TITLE = /comedy|stand-?up|improv|脱口秀/i;

/**
 * A genre-less stand-up whose title is just the comic's name (visitsg's "Des
 * Bishop Live in Singapore", 2026-10-17 batch). Tighter than the title arm:
 * a bare "comedy" in a gig's blurb ("a romantic comedy of a record") is not one.
 */
const COMEDY_DESCRIPTION = /stand-?up (?:comed|special|show|set)|\bcomedian\b|脱口秀/i;

/** The alias in `https://www.sistic.com.sg/events/{alias}`, or null. */
export function sisticAlias(sourceUrl: string | null | undefined): string | null {
  if (!sourceUrl) return null;
  const m = /sistic\.com\.sg\/events\/([^/?#]+)/.exec(sourceUrl);
  return m ? m[1] : null;
}

export interface NonMusicVerdict<E> {
  kept: E[];
  dropped: Array<{ title: string; genre: string }>;
  /** Events kept because their genre could not be read — the caller prints them. */
  unknown: Array<{ title: string; reason: string }>;
}

export async function dropNonMusicShows<
  E extends {
    title: string;
    source: string | null;
    source_url: string | null;
    description?: string | null;
  },
>(events: E[], genreOf: (alias: string) => Promise<string | null>): Promise<NonMusicVerdict<E>> {
  const out: NonMusicVerdict<E> = { kept: [], dropped: [], unknown: [] };
  for (const e of events) {
    const alias = e.source === "sistic" ? sisticAlias(e.source_url) : null;
    if (!alias) {
      if (COMEDY_TITLE.test(e.title)) out.dropped.push({ title: e.title, genre: "comedy (title)" });
      else if (COMEDY_DESCRIPTION.test(e.description ?? ""))
        out.dropped.push({ title: e.title, genre: "comedy (description)" });
      else out.kept.push(e);
      continue;
    }
    let genre: string | null;
    try {
      genre = await genreOf(alias);
    } catch (err) {
      out.kept.push(e);
      out.unknown.push({
        title: e.title,
        reason: err instanceof Error ? err.message : String(err),
      });
      continue;
    }
    if (genre && NON_MUSIC_SISTIC_GENRES.has(genre)) out.dropped.push({ title: e.title, genre });
    else out.kept.push(e);
  }
  return out;
}
