// The committed P×S renderers, keyed by catalog slug.
//
// One real week used 69 of the catalog's 224 combinations across 199 slides —
// an average of 2.9 uses each. The three here are the most-used and cover 30 of
// those slides.
//
// **Reuse frequency is the load-bearing constraint, not library size.** Measured
// against the rubric's own skeleton test (`social-post-self-audit.md` pre-flight
// #5: three slides sharing a node at the same rounded position, size and fill
// means a shared skeleton), rendering SIX slides through ONE combo produced 12
// shared nodes and 4 present on every slide — i.e. exactly the templated
// carousel that got `LAYOUTS` deprecated. Six bespoke renderers produced 1 and
// 0. So a combo may not carry a whole carousel; see `__tests__/combos.test.ts`.
import { p10s13 } from "./p10-s13.js";
import { p01s10 } from "./p01-s10.js";
import { p07s01 } from "./p07-s01.js";
import { p01s13 } from "./p01-s13.js";
import { p01s03 } from "./p01-s03.js";
import { p10s03 } from "./p10-s03.js";
import { p14s13 } from "./p14-s13.js";
import { p10s07 } from "./p10-s07.js";
import { p01s06 } from "./p01-s06.js";
import { p01s09 } from "./p01-s09.js";
import type { Combo } from "./types.js";

export const COMBOS: Record<string, Combo> = {
  [p10s13.slug]: p10s13,
  [p01s10.slug]: p01s10,
  [p07s01.slug]: p07s01,
  [p01s13.slug]: p01s13,
  [p01s03.slug]: p01s03,
  [p10s03.slug]: p10s03,
  [p14s13.slug]: p14s13,
  [p10s07.slug]: p10s07,
  [p01s06.slug]: p01s06,
  [p01s09.slug]: p01s09,
};

export type { Combo, SlideData, ComboPalette, ComboPhoto, ComboStack } from "./types.js";
export { p10s13, p01s10, p07s01, p01s13, p01s03, p10s03, p14s13, p10s07, p01s06, p01s09 };
