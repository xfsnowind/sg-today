/**
 * WCAG contrast arithmetic for generated social slides.
 *
 * WHY THIS EXISTS. `derivePaletteFromImage` (src/social/layouts/auto-color.ts)
 * picks brand / surface / text colours out of an event photo, and it carries no
 * contrast guarantee whatsoever. Renderers then paired a `palette.surface` fill
 * with `palette.text` or `palette.brand` text and shipped whatever fell out.
 *
 * WHAT THAT COST. On the 2026-09-13 weekly batch, three renderers wired to a
 * check like this one corrected **37, 39 and 73** failing text-on-fill pairings
 * — 149 in total, in three files. On one post every one of the 17 derived
 * palettes had a real failure, ratios reaching down to 1.06:1, and a hero title
 * shipped at 1.58:1. Two full rounds of independent visual audit across the
 * batch had between them spotted 5 of those: a CTA verb inheriting
 * `palette.paper`, a rotated label whose overflow was filled with the page
 * background, an accent `#fffbe8` against `#f5f0e6` paper, and two navy cards
 * whose text measured 1.3–1.9:1.
 *
 * Eyes are the wrong instrument for this. A near-invisible run still *reads* as
 * "styled subtly" in a thumbnail, and two auditors looking at the same slide
 * disagreed. The ratio is two hex values and a formula, so it belongs in code —
 * the same reason `maxFlatBand` lives in `image-lint.ts` rather than a prompt.
 *
 * WHAT THIS DOES NOT DO. It compares a fill against a *known* background. Text
 * over a photograph has no single background colour, so those runs still need a
 * scrim or a gradient and a human eye; this module cannot rule on them.
 *
 * Pure functions only — hex in, hex or number out, no IO.
 */

/** Floor for body text and UI copy. WCAG 2.x AA. */
export const MIN_CONTRAST_BODY = 4.5;

/** Floor for large text (≥24px, or ≥18.66px bold). WCAG 2.x AA. */
export const MIN_CONTRAST_LARGE = 3;

/**
 * Floor for the `sgtoday.sg` URL token in a slide's CTA.
 *
 * Stricter than AA on purpose, and not a WCAG number: the slide rubric
 * (`legacy/_shared/social-post-self-audit.md`, Axis E.3) requires the URL token to be
 * ≥20px, weight ≥700 and **≥7:1 against whatever sits behind it**, because it is
 * the one element that has to survive being seen at thumbnail size. A sweep that
 * applied the 4.5 body floor here under-enforced it on 8 of 17 slides of one
 * post, worst case 3.40:1.
 */
export const MIN_CONTRAST_CTA_URL = 7;

/**
 * Minimum ratio between two fills for them to read as *different colours*.
 *
 * Not a legibility number — a separation one. Axis E.3 wants the URL token both
 * readable against its background and visibly distinct from the verb phrase
 * next to it. An audit found 8 of 17 slides where the URL cleared 7:1 only
 * because the fallback had resolved it to the verb's exact colour: contrast
 * satisfied by destroying the hierarchy the contrast was supposed to serve.
 * Pass the neighbouring fill via `pickReadableFill`'s `avoid` argument.
 */
export const MIN_DISTINCT = 1.5;

/**
 * Parse `#rgb`, `#rrggbb`, `rgb` or `rrggbb` into 0–255 channels.
 *
 * Throws on anything else rather than guessing: a renderer passing a
 * `var(--x)` or an `rgba()` string needs to hear about it, not silently get
 * black and a plausible-looking ratio.
 */
function channels(hex: string): [number, number, number] {
  const h = hex.trim().replace(/^#/, "");
  const full =
    h.length === 3
      ? h
          .split("")
          .map((c) => c + c)
          .join("")
      : h;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    throw new Error(`contrast: expected a hex colour, got ${JSON.stringify(hex)}`);
  }
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

/**
 * Relative luminance per WCAG 2.x — 0 for black, 1 for white.
 *
 * The sRGB transfer curve matters here: mid-grey `#808080` lands at ~0.216,
 * not 0.5. Treating channels as linear (a tempting shortcut) overstates the
 * luminance of dark colours and lets genuinely unreadable pairs through.
 */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Contrast ratio between two colours, 1 (identical) to 21 (black on white).
 *
 * `fgOpacity` is the SVG `opacity` / `fill-opacity` in force on the foreground
 * run — **including any inherited from an ancestor `<text>` or `<g>`.** Pass it
 * whenever it is not 1.
 *
 * WHY IT IS A PARAMETER. Without it this function answers a question nobody
 * asked: the ratio of two *solid* colours. An audit caught a CTA tspan on four
 * slides that had been routed through the guard correctly and still rendered at
 * **3.40:1**, because a parent `<text opacity=".7">` blended it toward the page.
 * The check passed and the pixels did not. A guard that cannot see alpha gives
 * false assurance, which is worse than no guard.
 */
export function contrastRatio(a: string, b: string, fgOpacity = 1): number {
  const la = fgOpacity >= 1 ? relativeLuminance(a) : relativeLuminance(blend(a, b, fgOpacity));
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Composite `fg` over `bg` at `alpha`, returning the resulting hex.
 *
 * Blends in gamma-encoded sRGB space, which is what a compositor actually does
 * — not in linear light. Doing it in linear space would overstate the result's
 * luminance and let diluted text through.
 */
export function blend(fg: string, bg: string, alpha: number): string {
  const a = Math.min(1, Math.max(0, alpha));
  const f = channels(fg);
  const b = channels(bg);
  const mix = f.map((v, i) => Math.round(v * a + b[i] * (1 - a)));
  return `#${mix.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Return `preferred` if it is readable on `background`, else the candidate with
 * the most contrast against it.
 *
 * Deliberately **fails safe rather than throwing**: if no candidate reaches
 * `minRatio` (a muddy mid-tone photo palette can do this), it returns the best
 * one available. A slide that is merely hard to read beats a renderer that
 * crashes halfway through a batch — but the caller can detect the case by
 * re-checking `contrastRatio` on the result if it wants to escalate.
 *
 * Pass `minRatio: MIN_CONTRAST_LARGE` for display type; the default is the
 * body-text floor.
 */
export function pickReadableFill(
  preferred: string,
  background: string,
  candidates: readonly string[],
  minRatio: number = MIN_CONTRAST_BODY,
  fgOpacity = 1,
  avoid: readonly string[] = [],
): string {
  const ratio = (c: string) => contrastRatio(c, background, fgOpacity);
  const readable = (c: string) => ratio(c) >= minRatio;
  const distinct = (c: string) => !avoid.some((a) => contrastRatio(c, a) < MIN_DISTINCT);

  // The fast path MUST consult `avoid`. Returning `preferred` merely because it
  // is readable shipped a URL in the verb's exact colour on two slides —
  // legible, and indistinguishable from the text beside it. Readability alone
  // was never the whole contract.
  if (readable(preferred) && distinct(preferred)) return preferred;

  // Prefer readable AND distinct. Seeded from nothing, not from `preferred`:
  // seeding from a colliding preferred let its (often very high) ratio beat
  // every legitimate candidate, so the collision survived the loop that was
  // supposed to resolve it.
  let bestDistinct: string | null = null;
  let bestDistinctRatio = 0;
  for (const c of candidates) {
    if (!distinct(c)) continue;
    const r = ratio(c);
    if (r > bestDistinctRatio) {
      bestDistinct = c;
      bestDistinctRatio = r;
    }
  }
  if (bestDistinct !== null && bestDistinctRatio >= minRatio) return bestDistinct;

  // Nothing distinct clears the caller's floor. Before falling back to a
  // collision, take a distinct option that at least clears the BODY floor: the
  // reader can read either, and only one keeps the URL from vanishing into the
  // verb beside it. Five frames of one post shipped a URL in the verb's exact
  // ink (8.79:1 and 8.65:1 — both readable, separation 1.02) because this
  // branch used to ignore `avoid` altogether.
  if (bestDistinct !== null && bestDistinctRatio >= MIN_CONTRAST_BODY) {
    return bestDistinct;
  }

  // Otherwise legibility wins: a distinct-but-illegible fill is not a fix.
  let best = preferred;
  let bestRatio = ratio(preferred);
  for (const c of candidates) {
    const r = ratio(c);
    if (r > bestRatio) {
      best = c;
      bestRatio = r;
    }
  }
  return best;
}

/**
 * A CTA-URL fill that keeps the brand HUE instead of collapsing to flat ink.
 *
 * `pickReadableFill` can only return one of the candidates it is handed. When
 * the brand colour cannot clear a high floor like `MIN_CONTRAST_CTA_URL` on the
 * current background, the best distinct candidate is usually plain ink or
 * paper — so the URL ends up readable and distinct but with no accent at all,
 * which is the one thing the Axis E.3 treatment is for.
 *
 * Three posts of the 2026-09-21 weekly batch hit this independently: an auditor
 * measured 14 of 17 rednote URLs rendering pure `#000000` ("a soft miss on the
 * accent fill requirement"), a second post disclosed four URLs at 5.70-6.56:1,
 * and on a third the domain landed in the verb phrase's own colour. One
 * renderer fixed it locally by blending the brand toward the readable extreme;
 * keeping that here stops the next twelve renderers each re-deriving it.
 *
 * Walks from the brand toward `extreme` (the readable end of the palette —
 * near-black on a light background, near-white on a dark one) in 10% steps and
 * returns the first blend that clears `minRatio`, so the result is the *least*
 * diluted version of the brand that is still legible. Falls back to `extreme`
 * when no blend can clear the floor: legibility wins over hue, same as
 * `pickReadableFill`.
 *
 * Note this does NOT check distinctness from the verb phrase beside it — pass
 * the result through `pickReadableFill`'s `avoid` list, or choose a verb colour
 * that already differs, if the two could collide.
 */
export function accentedReadableFill(
  brand: string,
  extreme: string,
  background: string,
  minRatio: number = MIN_CONTRAST_CTA_URL,
): string {
  if (contrastRatio(brand, background) >= minRatio) return brand;
  for (let step = 1; step <= 10; step += 1) {
    const candidate = blend(extreme, brand, step / 10);
    if (contrastRatio(candidate, background) >= minRatio) return candidate;
  }
  return extreme;
}
