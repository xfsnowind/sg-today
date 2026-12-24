/**
 * #411: `next build` runs `hasNecessaryDependencies` (from
 * next/dist/lib/verify-typescript-setup.js) before it type-checks. A missing
 * package is a FatalError under CI=true; elsewhere Next tries to
 * `pnpm install --save-dev` it. `@types/node` was found only through the
 * NODE_PATH that pnpm's .bin shims export, so a build started another way
 * failed. Run the check in a child process WITHOUT NODE_PATH (vitest's own shim
 * set one for this process), so the answer depends only on what apps/web
 * declares. Offline: it only resolves files.
 *
 * @vitest-environment node
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const webDir = path.resolve(__dirname, "..");

const CHECK = `
const path = require("path");
const nextDir = path.dirname(require.resolve("next/package.json", { paths: [${JSON.stringify(webDir)}] }));
const { hasNecessaryDependencies } = require(path.join(nextDir, "dist/lib/has-necessary-dependencies.js"));
hasNecessaryDependencies(${JSON.stringify(webDir)}, [
  { file: "typescript/lib/typescript.js", pkg: "typescript", exportsRestrict: true },
  { file: "@types/react/index.d.ts", pkg: "@types/react", exportsRestrict: true },
  { file: "@types/node/index.d.ts", pkg: "@types/node", exportsRestrict: true },
]).then((r) => process.stdout.write(JSON.stringify(r.missing.map((m) => m.pkg))));
`;

describe("apps/web resolves every package next build requires, without pnpm's NODE_PATH", () => {
  it("finds typescript, @types/react and @types/node from apps/web", () => {
    const env = { ...process.env };
    delete env.NODE_PATH;
    const missing: unknown = JSON.parse(
      execFileSync(process.execPath, ["-e", CHECK], { env, encoding: "utf8" }),
    );
    expect(missing).toEqual([]);
  });
});
