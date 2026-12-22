/**
 * Every message key the web code asks for by a literal string exists in both
 * catalogues. next-intl answers a missing key with its key path (and an
 * onError call), never `undefined`, so a `t("key") ?? "fallback"` never falls
 * back: the contact form showed "contact.form.errorBody" on every failed send
 * from the 2026-05 i18n migration until #354. messages-parity.test.ts did not
 * catch it because it only compares the two catalogues with each other, and a
 * key missing from both is in parity.
 *
 * The scan resolves `NAME("key")`, `NAME.rich("key")`, `NAME.raw("key")` and
 * `NAME.markup("key")` against the nearest earlier binding of NAME in the same
 * file, `useTranslations("ns")` or `getTranslations("ns" | { namespace: "ns" })`.
 * A key built at run time (a variable, a template literal) is not checked.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import zh from "../../messages/zh.json";

const WEB = path.resolve(__dirname, "../..");
const DIRS = ["app", "components", "lib"].map((d) => path.join(WEB, d));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

const BINDING =
  /\b(?:const|let)\s+(\w+)\s*=\s*(?:await\s+)?(?:useTranslations|getTranslations)\(\s*(?:"([^"]*)"|\{[^}]*?namespace:\s*"([^"]*)"[^}]*\}|\{[^}]*\})?\s*\)/g;

/** Every `ns.key` path the code asks for with a literal key, and where. */
function referencedKeys(file: string): { key: string; at: string }[] {
  const source = readFileSync(file, "utf8");
  const bindings = [...source.matchAll(BINDING)].map((m) => ({
    name: m[1],
    namespace: m[2] ?? m[3] ?? "",
    index: m.index,
  }));
  const refs: { key: string; at: string }[] = [];
  for (const name of new Set(bindings.map((b) => b.name))) {
    const call = new RegExp(`\\b${name}(?:\\.(?:rich|raw|markup))?\\(\\s*"([^"]+)"`, "g");
    for (const m of source.matchAll(call)) {
      const binding = bindings.filter((b) => b.name === name && b.index < m.index).at(-1);
      if (!binding) continue;
      const line = source.slice(0, m.index).split("\n").length;
      refs.push({
        key: binding.namespace ? `${binding.namespace}.${m[1]}` : m[1],
        at: `${path.relative(WEB, file)}:${line}`,
      });
    }
  }
  return refs;
}

function has(catalogue: unknown, key: string): boolean {
  let node = catalogue;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null || !(part in node)) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return node !== undefined;
}

const refs = DIRS.flatMap(sourceFiles).flatMap(referencedKeys);

describe("message keys the code references", () => {
  it("finds the literal keys the code asks for", () => {
    expect(refs.length).toBeGreaterThan(300);
    expect(refs.map((r) => r.key)).toContain("contact.form.submit");
    expect(refs.map((r) => r.key)).toContain("seo.home.ogTitle");
  });

  it.each([
    ["en", en],
    ["zh", zh],
  ])("every one exists in messages/%s.json", (_locale, catalogue) => {
    const missing = refs.filter((r) => !has(catalogue, r.key)).map((r) => `${r.key} (${r.at})`);
    expect(missing).toEqual([]);
  });
});
