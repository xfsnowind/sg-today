/**
 * DeepSeek's answer to the prompt of `onsale-extract.ts`, read into tiers. The
 * answer is untrusted: an entry in another form than the prompt asks for is left out.
 */
import type { OnSaleTier } from "@sg-today/types";
import { onSaleInstantFromParts, type OnSaleParts } from "./onsale-parse.js";

export interface OnSaleAnswer {
  tiers: OnSaleTier[];
  /** 0 when the answer gives none. */
  confidence: number;
}

/** Narrow unknown model output to `OnSaleParts` without trusting it. */
function asParts(v: unknown): OnSaleParts | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const nums = ["year", "month", "day", "hour", "minute"].map((k) => o[k]);
  if (nums.some((n) => typeof n !== "number")) return null;
  const [year, month, day, hour, minute] = nums as number[];
  return { year, month, day, hour, minute };
}

/** Null when there is no list of tiers. An empty list is an answer: the text names no release. */
export function parseOnSaleAnswer(raw: unknown): OnSaleAnswer | null {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!obj || !Array.isArray(obj.tiers)) return null;

  const tiers: OnSaleTier[] = [];
  for (const t of obj.tiers) {
    if (!t || typeof t !== "object") continue;
    const row = t as Record<string, unknown>;
    const label = typeof row.label === "string" ? row.label.trim() : "";
    if (!label) continue;
    const startParts = asParts(row.start);
    // 🚨 A non-component `start` (an ISO string, say) is DROPPED, never
    // reinterpreted. A missing release time is visible and repairable; one
    // that is 8 hours wrong is neither.
    if (!startParts) continue;
    const startsAt = onSaleInstantFromParts(startParts);
    if (!startsAt) continue;
    const endParts = asParts(row.end);
    tiers.push({
      label,
      startsAt,
      endsAt: endParts ? onSaleInstantFromParts(endParts) : null,
      showDate: typeof row.showDate === "string" ? row.showDate : null,
    });
  }
  return { tiers, confidence: typeof obj.confidence === "number" ? obj.confidence : 0 };
}
