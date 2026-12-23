import { recordFetchFailure, type FetchFailure } from "./fetch-failure-stats.js";
import { recordStructureWarning } from "./structure-warnings.js";

/**
 * Record a listing request that was rejected. A 404 there means the listing has
 * moved. As a plain fetch failure the digest files it with the event pages upstream
 * withdrew, which need no action, and blames the markup for the missing events (#504).
 *
 * The detail names the address, so each one of a source gets its own line and its
 * own days. `request` says what was asked for when it is not the listing itself.
 */
export function recordListingFailure(f: Omit<FetchFailure, "count">, request?: string): void {
  if (f.status !== 404) return recordFetchFailure(f);
  const address = f.url?.replace(/^https?:\/\/|\?.*$/g, "") ?? "the listing";
  recordStructureWarning({
    source: f.source,
    selector: "listing request",
    detail: `${request ? `${request} to ${address}` : address} answered HTTP 404`,
    url: f.url,
    kind: "listing-404",
  });
}
