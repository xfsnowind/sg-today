// Loads a manual translation override map from `translations.json` next to the
// generator output. Format:
//   { "https://example.com/event-1": "中文标题", "Original English Title": "中文标题" }
// Keys may be either source_url or the exact English title. The override map
// is opt-in — callers can also pass an explicit map at the API level.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TitleOverrides } from "./translate.js";

export function loadTranslationsFromFile(path: string): TitleOverrides {
  if (!existsSync(path)) return {};
  try {
    const raw = readFileSync(path, "utf-8");
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: TitleOverrides = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim().length > 0) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function resolveOverridesForOutput(outputDir: string): TitleOverrides {
  // Look for translations.json directly in the output dir, then in the parent
  // (per-platform shared) and grandparent (per-day shared) dirs.
  const candidates = [
    join(outputDir, "translations.json"),
    join(outputDir, "..", "translations.json"),
    join(outputDir, "..", "..", "translations.json"),
  ];
  for (const c of candidates) {
    const found = loadTranslationsFromFile(c);
    if (Object.keys(found).length > 0) return found;
  }
  return {};
}
