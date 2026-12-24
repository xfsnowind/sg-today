import { recordStructureWarning, type StructureWarning } from "./structure-warnings.js";

/** What a cap left unread, in the words of the digest. */
type UnreadByCap = Required<Pick<StructureWarning, "source" | "selector" | "detail" | "url">>;

/**
 * Says on the console and in the digest that a cap of ours on the requests of a run left
 * something unread. The digest escalates it, as we can raise the cap. Not for a ceiling of the
 * site itself, see `StructureWarning.truncation`.
 */
export function reportBudgetCap(unread: UnreadByCap): void {
  console.error(`[${unread.source}] ${unread.detail}`);
  recordStructureWarning({ ...unread, truncation: "budget" });
}

/** The first `cap` of `items`. With more than that, reports what `unread` says of their number. */
export function withinBudget<T>(
  items: readonly T[],
  cap: number,
  unread: (listed: number) => UnreadByCap,
): T[] {
  if (items.length > cap) reportBudgetCap(unread(items.length));
  return items.slice(0, cap);
}
