/**
 * The network half of `live-music.ts`, for the selection scripts only.
 *
 * Kept apart so `live-music.ts` stays importable by unit tests: this module
 * pulls in the SISTIC scraper, whose imports build a Supabase client.
 */
import { fetchDetail } from "../sources/sistic.js";
import { dropNonMusicShows } from "./live-music.js";

export async function liveMusicPool<
  E extends {
    title: string;
    source: string | null;
    source_url: string | null;
    description?: string | null;
  },
>(candidates: E[], log: (line: string) => void = console.log): Promise<E[]> {
  const verdict = await dropNonMusicShows(candidates, async (alias) => {
    const detail = await fetchDetail(alias);
    // A non-OK status is already recorded by fetchDetail; surfacing it here
    // keeps the event (fail-open) but never silently.
    if (!detail) throw new Error("SISTIC detail API returned no payload");
    // SISTIC answers 200 with an empty body for an unknown alias.
    if (!detail.primary_genre) throw new Error("SISTIC detail carries no primary_genre");
    return detail.primary_genre;
  });
  for (const d of verdict.dropped) log(`  − not music (genre "${d.genre}"): ${d.title}`);
  for (const u of verdict.unknown) log(`  ⚠ genre unreadable, kept: ${u.title} — ${u.reason}`);
  return verdict.kept;
}
