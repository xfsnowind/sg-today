import { recordStructureWarning } from "./structure-warnings.js";

interface Listing<T extends object> {
  source: string;
  /** Where the list is in the answer, for the reader of the digest. */
  list: string;
  url: string;
  /** Every event of the list, before any is left out. */
  events: readonly T[];
  /**
   * The fields without which an event is not written, by their path in it, each with
   * how the run reads it. A falsy reading is a missing field.
   */
  fields: Record<string, (event: T) => unknown>;
  /** What a person calls the event. */
  nameOf: (event: T) => unknown;
}

/**
 * Names the fields that events of a listing came without, one warning per field (#710).
 * When more than half of the events lack a field, the site has renamed it, and the digest
 * escalates. Fewer are events of which the site said too little: a Watch line. visitsg and
 * mandai draw the line at the same place (#264, #594).
 */
export function reportMissingFields<T extends object>(listing: Listing<T>): void {
  const { source, list, url, events, fields, nameOf } = listing;
  for (const [field, read] of Object.entries(fields)) {
    const without = events.filter((event) => !read(event));
    if (without.length === 0) continue;
    const renamed = without.length * 2 > events.length;
    const detail =
      `${without.length} of ${events.length} listed events have no usable ${field}, ` +
      (renamed
        ? "more than half, so the field was probably renamed and this run did not write them"
        : "so this run did not write them");
    const sample = renamed
      ? `fields: ${namesBeside(without[0], field).join(", ")}`
      : without.slice(0, 4).map(nameOf).join("; ");
    console.error(`[${source}] ${detail}: ${sample}`);
    recordStructureWarning({
      source,
      selector: `${list} ${field}`,
      detail,
      url,
      sample,
      ...(renamed ? {} : { kind: "unwritten" as const }),
    });
  }
}

/** The names that stand where `field` was. Its new one is among them. */
function namesBeside(event: object, field: string): string[] {
  let at = event as Record<string, unknown>;
  for (const step of field.split(".").slice(0, -1)) {
    const inner = at[step];
    if (typeof inner !== "object" || inner === null) break;
    at = inner as Record<string, unknown>;
  }
  return Object.keys(at);
}
