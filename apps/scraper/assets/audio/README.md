# Reel audio beds — Meta Sound Collection

24 royalty-free tracks for the Instagram reel generator, grouped by cadence theme.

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

Themes match the weekly cadence: `week-preview` (Mon) and `weekend-essentials`
(Fri) carry Fast-tempo tracks; `family` (Wed) and `next-week` (Sun) carry Medium.

## Selection rules

Pick per theme from that theme's folder. **A track may be used at most 3 times**,
and the least-used track wins — always prefer one not yet used. With 24 tracks
that covers roughly 15 weeks before any repeat is forced.

Every track is ≥ 57 s while a reel runs ~20 s, so different segments of the same
track can be used on different weeks.

## Adding more tracks

Downloads CANNOT be automated — Chrome requires a real user gesture, and neither
a JS click, a direct navigation to the download URL, nor a cross-origin fetch
works (verified 2026-08-26; details in the web-access `facebook.com` site notes).
Filter the library in the browser, then click Save on each track by hand.
