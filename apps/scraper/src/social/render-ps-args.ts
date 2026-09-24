/**
 * Argument parsing for `social:render-ps`, separated from the script so the
 * refusals are testable.
 *
 * WHY IT IS ITS OWN MODULE. The parsing used to be four inline expressions at
 * the top of the script, and two of their failure modes were invisible:
 * `--only evnt-3` became `Number("evnt-3") === NaN`, a Set of size 1 that no
 * slide index matched — so every slide was skipped, the cover was skipped,
 * `failed` stayed 0, and the script printed "all written" and exited 0. A
 * Phase B agent re-rendering after a re-pick read that as success and shipped
 * stale JPGs. `--only` with no value threw a raw TypeError out of
 * `args[i + 1].split(",")` instead of the usage message. A render run that
 * renders nothing is a failure, so both are refused here by name.
 */
export type RenderArgs =
  | {
      ok: true;
      dir: string;
      /** Slide indexes to render, or null for all of them. */
      only: Set<number> | null;
      /** `--only cover` with no slide indexes beside it. */
      coverOnly: boolean;
      /** The cover was named in `--only`, alone or with slide indexes. */
      wantsCover: boolean;
    }
  | { ok: false; error: string };

const USAGE = "usage: social:render-ps -- <post dir> [--only 3,7|cover]";

export function parseRenderArgs(argv: string[]): RenderArgs {
  const args = argv.filter((a) => a !== "--");
  const onlyAt = args.indexOf("--only");
  if (onlyAt !== -1 && args[onlyAt + 1] === undefined) {
    return { ok: false, error: `--only needs a value (slide indexes, or "cover")\n${USAGE}` };
  }
  const onlyList = onlyAt === -1 ? null : args[onlyAt + 1].split(",").map((x) => x.trim());
  const only = onlyList === null ? null : new Set<number>();
  let wantsCover = false;
  for (const token of onlyList ?? []) {
    if (token === "cover") {
      wantsCover = true;
      continue;
    }
    const n = Number(token);
    // `Number("")` is 0 and `Number("evnt-3")` is NaN; both used to survive into
    // the Set and match no slide.
    if (token === "" || !Number.isInteger(n) || n < 1) {
      return {
        ok: false,
        error: `--only: ${JSON.stringify(token)} is not a slide index or "cover"\n${USAGE}`,
      };
    }
    only?.add(n);
  }
  const dir = args.filter((a, i) => a !== "--only" && (onlyAt === -1 || i !== onlyAt + 1))[0];
  if (dir === undefined) return { ok: false, error: USAGE };
  return { ok: true, dir, only, coverOnly: wantsCover && only?.size === 0, wantsCover };
}
