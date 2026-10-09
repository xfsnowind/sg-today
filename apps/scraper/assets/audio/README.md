# Reel audio beds — Meta Sound Collection

Royalty-free tracks for the Instagram reel generator, one folder per post theme
(the `ThemeKey`s in `src/social/types.ts`), allocated by each track's name
and feel. `manifest.json` is the authority on which pool a file belongs to; the
folder is where it lives. 24 tracks were added on 2026-08-26 and 130 on
2026-09-20 in two batches (the 14 clips under 45 s from those downloads — the
"Reels Sound" stings and the like — were left out: too short to sit under a
29 s reel).

## Licence — read before using these anywhere new

From Meta's Sound Collection terms (https://www.facebook.com/sound/collection/terms):

> "Meta hereby grants you a non-exclusive, royalty-free license to use the SC
> Audio Content for commercial or non-commercial purposes in content you create"

Commercial use is permitted, which covers SG Today's brand posts. But:

> "You may not perform, distribute, make available or otherwise use the SC Audio
> Content **separately from the Meta Company Products**."

**So these tracks may only ship in videos published to Instagram or Facebook.**
They must NOT go into RedNote (Xiaohongshu) posts, or any non-Meta platform. The
reel generator therefore mixes audio ONLY for the `instagram/` output; RedNote
carousels and any other platform stay silent.

This is also why the pipeline embeds a licensed bed rather than using the
trending catalogue visible in the Instagram app: that catalogue is licensed for
in-app *reference* by personal/creator accounts, not for embedding into a file a
brand publishes via the API. Embedding it would be fingerprinted by Meta Rights
Manager and is outside the account's licence.

## Layout

    {theme}/{slug}.m4a    AAC 48 kHz stereo — already the codec Meta's Reels
                          spec requires, so no transcode is needed.
    manifest.json         title / artist / genre / tempo / duration per track.

Folders match the post themes: `week-preview` (Mon, forward-looking, driving),
`tech` (Tue, electronic, glitchy), `family` (Wed, warm, sunny), `live-music`
(Thu, rhythmic, club and band feel), `weekend-essentials` (Fri, upbeat leisure),
`friday-night` (Fri 08:00, night-out energy — a borrowed pool, see below),
`weekend-guide` (Sat, ad-hoc), `next-week` (Sun, calm, lo-fi anticipation).
`feature-launch` is an ad-hoc pool in the manifest that borrows files.
`friday-night` (added 2026-10-09) has no folder of its own either: its pool lists 11
club-feel tracks from `live-music/` and 4 pop tracks from `weekend-guide/` (the
quieter `weekend-guide` tracks were left out). Plays are counted per FILE, so a
track Thursday's reel used counts against it on Friday too, and least-played steers
Friday away from the bed Thursday just used.

## Selection rules

Pick per theme from that theme's pool in `manifest.json`. Two rules, and only two
(owner, 2026-09-20):

1. **Every play is recorded** — `usage.json` counts plays per file, written only
   after the mux succeeds.
2. **The least-played track wins**; ties break on filename so a rerun is stable.

There is **no cap** on plays. The first version stopped a track at 3 plays, and
once a pool had run down that left reels silent (4 of 6 in the week of
2026-09-21) — a repeated bed is a far smaller fault than a silent reel. A repeat
play starts 9 s further into the track per earlier play, wrapping round, so it
does not sound identical.

`assignments.json` remembers the bed each reel shipped with by
`date/platform/theme`; a reel regenerated for the same date reuses it and counts
no play.

Every track is ≥ 45 s while a reel runs ~29 s.

## Adding more tracks

Downloads CANNOT be automated — Chrome requires a real user gesture, and neither
a JS click, a direct navigation to the download URL, nor a cross-origin fetch
works (verified 2026-08-26; details in the web-access `facebook.com` site notes).
Filter the library in the browser, then click Save on each track by hand.
