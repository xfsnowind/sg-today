/**
 * Every message key the web code asks for by a literal string exists in both
 * catalogues. next-intl answers a missing key with its key path (and an
 * onError call), never `undefined`, so a `t("key") ?? "fallback"` never falls
 * back: the contact form showed "contact.form.errorBody" on every failed send
 * from the 2026-05 i18n migration until #354. messages-parity.test.ts did not
 * catch it because it only compares the two catalogues with each other, and a
 * key missing from both is in parity.
 *
 * A translator is a binding the scan recognises, or any name shaped `t` /
 * `tSomething`. A literal call `NAME("key")`, `NAME.rich("key")`,
 * `NAME.raw("key")` or `NAME.markup("key")` resolves against the nearest
 * earlier binding of NAME in the same file:
 *   - `useTranslations("ns")`, `getTranslations("ns" | { namespace: "ns" })`;
 *   - a typed parameter or prop, `t: ReturnType<typeof useTranslations<"ns">>`;
 *   - `useTranslations(prop)`, where the namespace is every literal
 *     `prop="ns"` passed anywhere in the code (date-range-picker's
 *     `i18nNamespace`), so the key is checked under each.
 * A literal call that resolves to none of these FAILS the suite rather than
 * being skipped. A key built at run time (a variable, a template literal) is
 * not checked.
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

type Binding = { name: string; namespaces: string[]; index: number };
type Ref = { keys: string[]; at: string };
type Scan = { refs: Ref[]; unresolved: string[] };

const LITERAL_BINDING =
  /\b(?:const|let)\s+(\w+)\s*=\s*(?:await\s+)?(?:useTranslations|getTranslations)\(\s*(?:"([^"]*)"|\{[^}]*?namespace:\s*"([^"]*)"[^}]*\}|\{[^}]*\})?\s*\)/g;
const TYPED_BINDING =
  /\b(\w+)\??\s*:\s*ReturnType<\s*typeof\s+(?:useTranslations|getTranslations)<\s*"([^"]*)"\s*>\s*>/g;
const PROP_BINDING =
  /\b(?:const|let)\s+(\w+)\s*=\s*(?:await\s+)?(?:useTranslations|getTranslations)\(\s*([A-Za-z_$][\w$]*)\b/g;
const TRANSLATOR_NAME = /^t(?:[A-Z]\w*)?$/;
const COMMENT_LINE = /^\s*(?:\*|\/\/|\/\*)/;

/**
 * Files whose translator arrives from a caller under a type the scan cannot
 * read the namespace from. Each entry names the namespace the caller binds;
 * the file's literal keys are checked under it. Keep this list short: a file
 * that needs a new entry should take `ReturnType<typeof useTranslations<"ns">>`
 * instead, which the scan reads by itself.
 */
const TRANSLATOR_FROM_CALLER: Record<string, string> = {
  // HeroSummaryInner takes `t: TFunctionWithRich`; HeroSummary below it casts
  // `useTranslations("hero")` to that type.
  "components/hero-summary.tsx": "hero",
  // formatSchedulePattern(…, t: TFn); event-card passes `useTranslations()`,
  // the root namespace.
  "lib/schedule-pattern.ts": "",
};
const CALL = /(?<![\w.$])(\w+)(?:\.(?:rich|raw|markup))?\(\s*"([^"]+)"/g;

/** Every literal key one file asks for, and every literal call it cannot place. */
function scan(source: string, file: string, propValues: Map<string, string[]>): Scan {
  const fromCaller = TRANSLATOR_FROM_CALLER[file];
  const bindings: Binding[] = [
    // Stands for every translator-shaped name in the file, before any line of it.
    ...(fromCaller === undefined ? [] : [{ name: "*", namespaces: [fromCaller], index: -1 }]),
    ...[...source.matchAll(LITERAL_BINDING)].map((m) => ({
      name: m[1],
      namespaces: [m[2] ?? m[3] ?? ""],
      index: m.index,
    })),
    ...[...source.matchAll(TYPED_BINDING)].map((m) => ({
      name: m[1],
      namespaces: [m[2]],
      index: m.index,
    })),
    ...[...source.matchAll(PROP_BINDING)].map((m) => ({
      name: m[1],
      namespaces: propValues.get(m[2]) ?? [],
      index: m.index,
    })),
  ];
  const names = new Set(bindings.map((b) => b.name));
  const scan: Scan = { refs: [], unresolved: [] };
  for (const m of source.matchAll(CALL)) {
    const [, name, key] = m;
    if (!names.has(name) && !TRANSLATOR_NAME.test(name)) continue;
    if (COMMENT_LINE.test(source.slice(source.lastIndexOf("\n", m.index) + 1, m.index))) continue;
    const at = `${file}:${source.slice(0, m.index).split("\n").length}`;
    const binding = bindings
      .filter((b) => (b.name === name || b.name === "*") && b.index < m.index)
      .sort((a, b) => a.index - b.index)
      .at(-1);
    if (!binding || binding.namespaces.length === 0) {
      scan.unresolved.push(`${name}("${key}") (${at})`);
      continue;
    }
    scan.refs.push({ keys: binding.namespaces.map((ns) => (ns ? `${ns}.${key}` : key)), at });
  }
  return scan;
}

/** Every literal value passed to each JSX prop, `prop="value"`, across the code. */
function literalPropValues(sources: string[]): Map<string, string[]> {
  const values = new Map<string, string[]>();
  for (const source of sources) {
    for (const m of source.matchAll(/\b([A-Za-z_$][\w$]*)="([^"]*)"/g)) {
      const list = values.get(m[1]) ?? [];
      if (!list.includes(m[2])) list.push(m[2]);
      values.set(m[1], list);
    }
  }
  return values;
}

/** A key names a message only when it ends on a string, not on a namespace object. */
function has(catalogue: unknown, key: string): boolean {
  let node = catalogue;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null || !(part in node)) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string";
}

const files = DIRS.flatMap(sourceFiles).map((f) => ({
  rel: path.relative(WEB, f),
  source: readFileSync(f, "utf8"),
}));
const propValues = literalPropValues(files.map((f) => f.source));
const scans = files.map((f) => scan(f.source, f.rel, propValues));
const refs = scans.flatMap((s) => s.refs);
const unresolved = scans.flatMap((s) => s.unresolved);

describe("the key scan", () => {
  const none = new Map<string, string[]>();

  it("resolves a translator passed as a typed prop (event-card's MobileActionSheet)", () => {
    const source = [
      "const MobileActionSheet = ({ t }: {",
      '  t: ReturnType<typeof useTranslations<"eventCard">>;',
      '}) => <button>{t("copyLink")}</button>;',
      "export function EventCard() {",
      '  const t = useTranslations("eventCard");',
      "}",
    ].join("\n");
    const result = scan(source, "event-card.tsx", none);
    expect(result.unresolved).toEqual([]);
    expect(result.refs.map((r) => r.keys)).toEqual([["eventCard.copyLink"]]);
    expect(has(en, "eventCard.copyLink")).toBe(false);
  });

  it("checks a key under every namespace a prop-named namespace is given", () => {
    const source = 'const t = useTranslations(i18nNamespace as string);\nt("heading");';
    const values = new Map([["i18nNamespace", ["dateRange", "exhibitions.visitDate"]]]);
    expect(scan(source, "picker.tsx", values).refs.map((r) => r.keys)).toEqual([
      ["dateRange.heading", "exhibitions.visitDate.heading"],
    ]);
  });

  it("reports a literal translator call it cannot place instead of skipping it", () => {
    const source = 'function Row({ t }: { t: (k: string) => string }) { return t("copyLink"); }';
    expect(scan(source, "row.tsx", none).unresolved).toEqual(['t("copyLink") (row.tsx:1)']);
    const dynamic = 'const t = useTranslations(ns);\nt("heading");';
    expect(scan(dynamic, "picker.tsx", none).unresolved).toEqual(['t("heading") (picker.tsx:2)']);
  });

  it("does not take a method call, another function or a comment for a translator call", () => {
    const source = 'const t = useTranslations("a");\nobj.t("x");\ntrackEvent("y");\n * t("z")';
    expect(scan(source, "f.tsx", none)).toEqual({ refs: [], unresolved: [] });
  });

  it("does not count a namespace object as a message", () => {
    expect(has(en, "contact.form")).toBe(false);
    expect(has(en, "contact.form.submit")).toBe(true);
  });
});

describe("message keys the code references", () => {
  it("finds the literal keys the code asks for", () => {
    const keys = refs.flatMap((r) => r.keys);
    expect(refs.length).toBeGreaterThan(300);
    expect(keys).toContain("contact.form.submit");
    expect(keys).toContain("seo.home.ogTitle");
    expect(keys).toContain("eventCard.shareEvent");
    expect(keys).toContain("concerts.datePicker.heading");
  });

  it("places every literal translator call it finds", () => {
    expect(unresolved).toEqual([]);
  });

  it.each([
    ["en", en],
    ["zh", zh],
  ])("every one exists in messages/%s.json", (_locale, catalogue) => {
    const missing = refs.flatMap((r) =>
      r.keys.filter((k) => !has(catalogue, k)).map((k) => `${k} (${r.at})`),
    );
    expect(missing).toEqual([]);
  });
});
