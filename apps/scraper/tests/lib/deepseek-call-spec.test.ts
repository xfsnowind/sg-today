/**
 * A kind of DeepSeek call that has not decided its output ceiling or its
 * thinking does not compile, and no request is sent around the spec.
 *
 * The first half is proved by the compiler, not by vitest: this file is listed
 * in `tsconfig.scripts.json`, so `pnpm typecheck` fails when an
 * `@ts-expect-error` below no longer marks an error.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { DeepSeekCallSpec } from "../../src/lib/deepseek/deepseek-call.js";

type Spec = DeepSeekCallSpec<{ source: string }, string>;

const undecided: Omit<Spec, "maxTokens" | "thinking"> = {
  kind: "date",
  tag: "example",
  system: "Answer.",
  prompt: ({ source }) => source,
  count: () => {},
  parse: ({ parsed }) => (typeof parsed === "string" ? parsed : null),
  outcome: (answer) => (answer ? "resolved" : "failed"),
  record: ({ source }) => ({ source, title: "Example" }),
};

export const complete: Spec = { ...undecided, maxTokens: 100, thinking: "off" };
export const perQuestion: Spec = {
  ...undecided,
  maxTokens: ({ source }) => source.length,
  thinking: ({ source }) => (source === "gbtb" ? "on" : "off"),
};

// @ts-expect-error a call without an output ceiling
export const noCeiling: Spec = { ...undecided, thinking: "on" };
// @ts-expect-error a call whose output ceiling is undefined
export const undefinedCeiling: Spec = { ...undecided, maxTokens: undefined, thinking: "on" };
// @ts-expect-error a call that does not say whether it thinks
export const noThinking: Spec = { ...undecided, maxTokens: 100 };
// @ts-expect-error a call whose thinking is undefined
export const undefinedThinking: Spec = { ...undecided, maxTokens: 100, thinking: undefined };
export const partThinking: Spec = {
  ...undecided,
  maxTokens: 100,
  // @ts-expect-error a call that sometimes does not say whether it thinks
  thinking: ({ source }) => (source === "gbtb" ? "on" : undefined),
};

const SRC = join(import.meta.dirname, "../../src");

/** The lines of a file under `src/` that match. Comment lines do not count. */
const linesWith = (file: string, pattern: RegExp): string[] =>
  readFileSync(join(SRC, file), "utf8")
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line) && pattern.test(line));

/** The files under `src/` whose code matches. */
function filesWith(pattern: RegExp): string[] {
  return readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts") && linesWith(file, pattern).length > 0)
    .sort();
}

describe("DeepSeek requests", () => {
  it("are sent by askDeepSeek only", () => {
    // `deepseek.ts` defines the transport. Its `fetchDeepSeekJson` is dead code
    // that waits for its removal (docs/refactor/frozen-dead-code.md, PCD-07).
    expect(filesWith(/\bfetchDeepSeekJson(WithUsage)?\b/)).toEqual([
      "lib/deepseek/deepseek-call.ts",
      "lib/deepseek/deepseek.ts",
    ]);
    expect(filesWith(/\bLLM_API_URL\b|api\.deepseek\.com/)).toEqual(["lib/deepseek/deepseek.ts"]);
    // The two definitions, and the call inside the dead one. A fourth line is a
    // request without a spec, as `callDeepSeekPrice` was when it had no ceiling (#72).
    expect(
      linesWith("lib/deepseek/deepseek.ts", /\bfetchDeepSeekJson(WithUsage)?\s*[(<]/),
    ).toHaveLength(3);
  });
});
