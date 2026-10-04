// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = path.resolve(__dirname, "../scripts/prime-vercel-project.mjs");

describe("prime-vercel-project stub", () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function runAndRead() {
    dir = mkdtempSync(path.join(tmpdir(), "prime-vercel-"));
    execFileSync(process.execPath, [SCRIPT], { cwd: dir });
    return JSON.parse(readFileSync(path.join(dir, ".vercel/project.json"), "utf8"));
  }

  it("declares the nextjs framework", () => {
    expect(runAndRead().settings.framework).toBe("nextjs");
  });

  // `vercel build` runs its own dependency install unless installCommand is an
  // empty string. Under pnpm 12 that install cannot work: build-utils fails to
  // parse the multi-document pnpm-lock.yaml and falls back to `npm install`
  // (EUNSUPPORTEDPROTOCOL on `workspace:*`), and even a detected pnpm is called
  // with `--unsafe-perm`, which pnpm 12 rejects (vercel/vercel#17560). CI has
  // already run `pnpm install --frozen-lockfile`, so the step is redundant.
  it("skips vercel build's own install step", () => {
    expect(runAndRead().settings.installCommand).toBe("");
  });
});
