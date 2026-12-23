/**
 * The ids an event can carry and the ids `category_keywords` accepts are one
 * list. A category the CHECK does not know fails the whole request that writes
 * a learned keyword for it, and the event batch is lost with it
 * (`docs/data-pipeline.md` §3), so a new category needs a migration first.
 */
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { CATEGORY_IDS } from "@sg-today/types";

const MIGRATIONS = new URL("../../../../supabase/migrations/", import.meta.url);

/**
 * The ids of the newest CHECK on `category_keywords.category`, written as
 * `in (...)` or as `= any (array[...])`, which is how Postgres exports it.
 */
function idsTheDatabaseAccepts(): string[] {
  const checks = readdirSync(MIGRATIONS)
    .sort()
    .map((file) => readFileSync(new URL(file, MIGRATIONS), "utf8"))
    .flatMap((sql) => sql.replace(/--.*/g, "").split(";"))
    .filter((statement) => /\b(create|alter)\s+table\b[^(]*\bcategory_keywords\b/i.test(statement))
    .flatMap((statement) => [
      ...statement.matchAll(
        /\bcheck\s*\(+\s*category\s*(?:in\s*\(|=\s*any\s*\(+\s*array\s*\[)([^)\]]*)/gi,
      ),
    ]);
  return [...checks.at(-1)![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

it("the database accepts a learned keyword of every category, and of no other", () => {
  expect(idsTheDatabaseAccepts().sort()).toEqual([...CATEGORY_IDS].sort());
});
