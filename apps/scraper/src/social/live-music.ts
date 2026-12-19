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
  "Lifestyle/Leisure", // chinatown2027 — a 1950s Chinatown guided tour, 10-ticket minimum, 2026-11-08 batch
  "Services", // btsdinner1226 — BTS THE CITY Dinner on Deck, a dockside buffet, 2026-11-15 batch
  "Leisure", // btscocktailparty1226 / btsridethewave1226 / btstallship1226 — BTS THE CITY experiences, 2026-11-15 batch
  "Seminar/Workshop", // sd0227 — Sauce Discovery Tour, a soy-sauce factory tour, 2026-12-20 batch
  "Theatre", // shesays0227 — Huayi 孃孃狂言, a play; nanyang0127 a variety gala, kiki1226 a children's drama, 2026-12-06 batch. Musicals are "Musical".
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

/**
 * A genre-less talk or children's session (NLB's "[PCF Parent Seminars]
 * Peek-A-Boo, Let's Read and Play!", 2026-11-05 batch) that the category put
 * under music.
 */
const TALK_TITLE = /\bseminars?\b|storytime/i;

/**
 * A genre-less children's storytelling session (NLB's "Children Write | An
 * Interactive Sensory Storytelling Adventure: Grandfather Ali and the Magic
 * Fish", 2026-12-06 batch) that its sing-along put under music.
 */
const STORYTELLING_TITLE = /\bstorytelling\b/i;

/**
 * A library session for babies and their parents (NLB's "[Early READ Fiesta]
 * Old MacDonald's Farm: An Interactive Storytelling and Sing-Along", ages 0–2,
 * 2026-11-22 batch) that the sing-along put under music. Early READ is NLB's
 * 0–6 programme brand; the description arm catches one without the tag.
 */
const BABY_PROGRAMME_TITLE = /\bEarly READ\b/i;
const BABY_PROGRAMME_DESCRIPTION = /\bbabies and toddlers\b/i;

/**
 * A genre-less listing whose title says it is not a performance at all: Luma's
 * "Vibe Coders Jam Session: feat. Base44" (an AI coding night that "jam
 * session" put under music) and The Kallang's "Fan Swap Zone at Kallang Wave
 * Mall" (a fan-merch swap stall), 2026-11-15 batch. Whole words, so a "jazz
 * jam" or an act named "Swapnil" stays.
 */
const NOT_PERFORMANCE_TITLE =
  /\b(?:vibe[- ]?cod(?:ers?|ing)|coders?|coding|hackathon|fan swap|swap (?:zone|meet))\b/i;

/**
 * A genre-less social mixer (Meetup's "SGLightTheSparks social event: Double
 * the Prizes + BTS Concert Perk", icebreaker games at a food hall tagged music,
 * 2026-11-29 batch). Whole phrases, so a band named "Social Distortion" stays.
 */
const SOCIAL_EVENT_TITLE =
  /\bsocial (?:event|night|mixer|gathering)s?\b|\bspeed[- ]dating\b|\bnetworking (?:night|event|session)s?\b/i;

/**
 * A random play dance (Sentosa's "K-POP Random Play Dance" at Glow Garden,
 * 2026-12-06 batch): a dance game to recorded tracks, not a gig.
 */
const RANDOM_DANCE_TITLE = /\brandom (?:play )?dance\b/i;

/**
 * The act a listing names: the title before its first ":" / " - " / "|",
 * letters and digits only. Too short a key is no evidence of the same act.
 */
function actKey(title: string): string | null {
  const key = title
    .split(/:| - |\|/)[0]
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
  return key.length >= 6 ? key : null;
}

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
      else if (TALK_TITLE.test(e.title))
        out.dropped.push({ title: e.title, genre: "talk (title)" });
      else if (
        BABY_PROGRAMME_TITLE.test(e.title) ||
        BABY_PROGRAMME_DESCRIPTION.test(e.description ?? "")
      )
        out.dropped.push({ title: e.title, genre: "baby programme" });
      else if (STORYTELLING_TITLE.test(e.title))
        out.dropped.push({ title: e.title, genre: "storytelling (title)" });
      else if (NOT_PERFORMANCE_TITLE.test(e.title) || SOCIAL_EVENT_TITLE.test(e.title))
        out.dropped.push({ title: e.title, genre: "not a performance (title)" });
      else if (RANDOM_DANCE_TITLE.test(e.title))
        out.dropped.push({ title: e.title, genre: "not a performance (random dance)" });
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
  // A genre-less listing of an act SISTIC's genre dropped is the same show
  // (Esplanade's "Morgan Jay: Goofy Guy Tour", 2026-11-05 batch).
  const droppedActs = new Map<string, string>();
  for (const d of out.dropped) {
    const key = actKey(d.title);
    if (key && !droppedActs.has(key)) droppedActs.set(key, d.genre);
  }
  out.kept = out.kept.filter((e) => {
    const key = e.source === "sistic" ? null : actKey(e.title);
    const genre = key ? droppedActs.get(key) : undefined;
    if (genre === undefined) return true;
    out.dropped.push({ title: e.title, genre: `${genre} (same act)` });
    return false;
  });
  return out;
}
