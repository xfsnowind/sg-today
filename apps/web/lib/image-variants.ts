// The ONLY image variants the site requests from the proxy (img.sgtoday.sg).
//
// Every distinct (source image, width, quality) is one more variant the proxy
// resizes and caches separately — an extra cold edge-cache miss with the
// Photon backend, and one billed Cloudflare Images "unique transformation" per
// calendar month with the cf-image backend (5,000 free, then $0.50 / 1,000).
// Cards used to offer 11 srcset widths and two qualities
// (event-card q=50, concert/exhibition q=55); browsers picked
// 256/384/512/640/750 by DPR, so each image cost up to ~10 transformations.
//
// Two widths cover every card: DPR 1 picks 256, DPR 1.25+ picks 512, and
// DPR 3 falls back to 512 (~2.3x density on a 220px thumbnail, ~40% fewer
// bytes than 750w). 330 of 904 source images are ≤512px wide anyway (SISTIC's
// 436×326), so 640/750 variants were byte-identical to the original.
//
// Adding a width or a quality here multiplies both — measure first (issue #66
// has the per-source volume numbers).
export const CARD_IMAGE_WIDTHS = [256, 512] as const;

export const CARD_IMAGE_QUALITY = 50;

// Rails and grid cards render at 200-220 CSS px at every breakpoint.
export const CARD_IMAGE_SIZES = "220px";

// List rows shrink the thumbnail to 120px below the `min-[640px]` breakpoint.
export const CARD_IMAGE_SIZES_RESPONSIVE = "(min-width: 640px) 220px, 120px";
