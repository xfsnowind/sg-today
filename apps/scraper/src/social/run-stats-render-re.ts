/**
 * Bash commands that count as "a slide was rendered", for `social:run-stats`.
 *
 * WHY IT MOVED OUT OF THE SCRIPT. It was `/tsx\s+\S*scripts\/_render/`, which
 * matches only the gitignored per-post drivers (`scripts/_render-2026-09-06-…`)
 * that the P×S library replaced. Every post rendered through `social:render-ps`
 * scored zero, so the one number the script exists to report — how many times a
 * slide had to be re-rendered — was always 0. Kept here so the alternatives are
 * testable rather than eyeballed.
 *
 * Matches the pnpm script name and the direct `tsx` invocation, both of which
 * appear in real transcripts, and deliberately NOT `social:reel` or
 * `social:image-lint`, which render nothing.
 */
export const RENDER_RUN_RE =
  /(?:tsx\s+\S*scripts\/(?:_render|social-render-(?:ps|html))|social:render-(?:ps|html))/;
