/**
 * The digest line for stored DeepSeek answers that could not be read or written:
 * the date and the category cache, and the price questions stamped on the events.
 * The scrape goes on without them, so nothing else shows that an answer is paid for
 * again. One line per source and step, with a count.
 */
import { recordStructureWarning } from "../health/structure-warnings.js";

export function recordAnswerCacheFailure(
  source: string,
  answers: "date" | "category" | "price",
  step: "read" | "write",
  err: unknown,
): void {
  recordStructureWarning({
    source,
    selector: `${answers} answer cache ${step}`,
    detail:
      step === "read"
        ? `stored DeepSeek ${answers} answer not read — this run may pay for it again`
        : `paid DeepSeek ${answers} answer not cached — a later run may pay for it again`,
    sample: err instanceof Error ? err.message : String(err),
    kind: "database",
  });
}
