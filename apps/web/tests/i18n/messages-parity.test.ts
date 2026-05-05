import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import zh from "../../messages/zh.json";

type JsonNode = string | { [k: string]: JsonNode } | JsonNode[];

function collectKeys(node: JsonNode, prefix = ""): string[] {
  if (typeof node === "string") return [prefix];
  if (Array.isArray(node)) {
    return node.flatMap((item, i) => collectKeys(item, `${prefix}[${i}]`));
  }
  return Object.entries(node).flatMap(([k, v]) => collectKeys(v, prefix ? `${prefix}.${k}` : k));
}

describe("messages JSON parity", () => {
  const enKeys = new Set(collectKeys(en as JsonNode));
  const zhKeys = new Set(collectKeys(zh as JsonNode));

  it("zh.json has every key in en.json", () => {
    const missing = [...enKeys].filter((k) => !zhKeys.has(k));
    expect(missing).toEqual([]);
  });

  it("en.json has every key in zh.json", () => {
    const extra = [...zhKeys].filter((k) => !enKeys.has(k));
    expect(extra).toEqual([]);
  });
});
