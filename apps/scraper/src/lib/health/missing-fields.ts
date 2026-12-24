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
   * how the run reads it. A falsy reading is a missing field, or a text it cannot read.
   */
  fields: Record<string, (event: T) => unknown>;
  /** What a person calls the event. */
  nameOf: (event: T) => unknown;
}

/**
 * Names the fields that events of a listing came without, one warning per field (#710).
 * When more than half of the events lack a field, the site has renamed it or changed its
 * format, and the digest escalates. Fewer are events of which the site said too little: a
 * Watch line. visitsg and mandai draw the line at the same place (#264, #594). A field that
 * is there but cannot be read is named with its text (#736).
 */
export function reportMissingFields<T extends object>(listing: Listing<T>): void {
  const { source, list, url, events, fields, nameOf } = listing;
  for (const [field, read] of Object.entries(fields)) {
    const without = events.filter((event) => !read(event));
    if (without.length === 0) continue;
    const most = without.length * 2 > events.length;
    const text = textOf(without[0], field);
    const change = text ? "its format has probably changed" : "the field was probably renamed";
    const detail =
      `${without.length} of ${events.length} listed events have no usable ${field}, ` +
      (most
        ? `more than half, so ${change} and this run did not write them`
        : "so this run did not write them");
    const name = (event: T) => {
      const itsText = textOf(event, field);
      return itsText ? `${nameOf(event)} (${itsText})` : nameOf(event);
    };
    let sample = without.slice(0, 4).map(name).join("; ");
    if (most) {
      sample = text
        ? `${field}: ${text}`
        : `fields: ${Object.keys(holderOf(without[0], field)).join(", ")}`;
    }
    console.error(`[${source}] ${detail}: ${sample}`);
    recordStructureWarning({
      source,
      selector: `${list} ${field}`,
      detail,
      url,
      sample,
      ...(most ? {} : { kind: "unwritten" as const }),
    });
  }
}

/** What the site wrote in `field`, cut short, or "" when there is nothing. */
function textOf(event: object, field: string): string {
  const value = holderOf(event, field)[field.split(".").at(-1)!] ?? "";
  return value === "" ? "" : JSON.stringify(value).slice(0, 60);
}

/** The object that `field` stands in. When it was renamed, its new name is among the keys. */
function holderOf(event: object, field: string): Record<string, unknown> {
  let at = event as Record<string, unknown>;
  for (const step of field.split(".").slice(0, -1)) {
    const inner = at[step];
    if (typeof inner !== "object" || inner === null) break;
    at = inner as Record<string, unknown>;
  }
  return at;
}
