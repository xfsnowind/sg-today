// Write the `.vercel/project.json` stub the Vercel CLI needs to run `vercel
// build` locally (no `vercel pull` / VERCEL_TOKEN). next-on-pages writes this
// itself before its own `vercel build` (generateProjectJsonFileIfNeeded), but
// build:cf runs `vercel build` directly — to pin the CLI to the local 54.20.1
// instead of next-on-pages floating to a broken `pnpm dlx vercel` — and then
// `next-on-pages --skip-build`, so we must create the stub ourselves.
//
// `.vercel/` is gitignored, so it exists locally (from a past `vercel link`)
// but NOT on the Cloudflare builder — which is exactly why the CF build failed
// with "No Project Settings found locally" while local build:cf worked. Only
// write when missing, matching next-on-pages' own behaviour.
//
// `installCommand: ""` skips `vercel build`'s own dependency install (an empty
// string is the only value @vercel/next treats as "skip"). Dependencies are
// already installed by `pnpm install --frozen-lockfile` before build:cf, and
// under pnpm 12 the extra install cannot work anyway: the pinned CLI fails to
// parse the multi-document pnpm-lock.yaml and falls back to `npm install`
// (EUNSUPPORTEDPROTOCOL on `workspace:*`), and a detected pnpm would be called
// with `--unsafe-perm`, which pnpm 12 rejects (vercel/vercel#17560).
import { mkdirSync, writeFileSync, existsSync } from "node:fs";

const path = ".vercel/project.json";
if (!existsSync(path)) {
  mkdirSync(".vercel", { recursive: true });
  writeFileSync(
    path,
    JSON.stringify({
      projectId: "_",
      orgId: "_",
      settings: { framework: "nextjs", installCommand: "" },
    }),
  );
  console.log(`[prime-vercel-project] wrote stub ${path}`);
} else {
  console.log(`[prime-vercel-project] ${path} already present — leaving as-is`);
}
