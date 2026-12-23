import { recordFetchFailure, type FetchFailure } from "./fetch-failure-stats.js";
import { recordStructureWarning } from "./structure-warnings.js";

/**
 * Record a listing request that was rejected. A 404 there means the listing has
 * moved. As a plain fetch failure the digest files it with the event pages upstream
 * withdrew, which need no action, and blames the markup for the missing events (#504).
 */
export function recordListingFailure(f: Omit<FetchFailure, "count">): void {
  if (f.status !== 404) return recordFetchFailure(f);
  recordStructureWarning({
    source: f.source,
    selector: "listing request",
    detail: "the listing answered HTTP 404",
    url: f.url,
    kind: "listing-404",
  });
}
