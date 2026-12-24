import { recordStructureWarning } from "./structure-warnings.js";

type Fields<T> = Record<string, (event: T) => unknown>;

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
  fields: Fields<T>;
  /** The same for the fields that an event is written without. */
  optional?: Fields<T>;
  /** What the site wrote in a field that does not stand at its path in every event. */
  texts?: Fields<T>;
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
  const { source, list, url, events, fields, optional = {}, texts = {}, nameOf } = listing;
  for (const [field, read] of Object.entries({ ...fields, ...optional })) {
    const without = events.filter((event) => !read(event));
    if (without.length === 0) continue;
    const most = without.length * 2 > events.length;
    const textOf = (event: T) => shown(texts[field]?.(event) ?? atPath(event, field));
    const text = textOf(without[0]);
    const change = text ? "its format has probably changed" : "the field was probably renamed";
    const outcome = field in optional ? `wrote no ${field} for them` : "did not write them";
    const detail =
      `${without.length} of ${events.length} listed events have no usable ${field}, ` +
      (most ? `more than half, so ${change} and this run ${outcome}` : `so this run ${outcome}`);
    const name = (event: T) => {
      const itsText = textOf(event);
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

/** A text of the site, cut short, or "" when there is none. */
const shown = (value: unknown): string =>
  value === undefined || value === null || value === "" ? "" : JSON.stringify(value).slice(0, 60);

const atPath = (event: object, field: string): unknown =>
  holderOf(event, field)[field.split(".").at(-1)!];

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
