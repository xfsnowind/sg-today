import { readdirSync, readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";

/**
 * Every source ends its run through `defineSource` (`lib/run/source-run.ts`), which
 * writes its rows, stores their sessions and reports the abandoned ones. A source that
 * does one of these itself can forget the next one, as all but one did with the
 * abandoned rows (#75).
 */
vi.hoisted(() => vi.stubEnv("EVENTBRITE_API_KEY", "eb_test_key"));
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));

import { ALL_SOURCES } from "../../src/lib/run/orchestrator.js";

it("every scraped source is one that defineSource made, under its own key", () => {
  expect(ALL_SOURCES.map(({ fn }) => fn.spec.source)).toEqual(ALL_SOURCES.map((s) => s.source));
});

/** Why each other source is not here: `docs/data-pipeline.md` §5. */
it("the sources whose rows are checked against the listing", () => {
  const complete = ALL_SOURCES.filter(({ fn }) => fn.spec.listing === "complete");
  expect(complete.map((s) => s.source).sort()).toEqual([
    "gbtb",
    "mandai",
    "natgallery",
    "nparks",
    "sentosa",
    "sistic",
    "sportshub",
    "visitsg",
  ]);
});

it("no source file writes rows, stores sessions or reports abandoned rows itself", () => {
  const sources = new URL("../../src/sources/", import.meta.url);
  const files = readdirSync(sources).filter((file) => file.endsWith(".ts"));
  const itself = files.filter((file) =>
    /\/(upsert|persist-occurrences|abandoned-rows)\.js"/.test(
      readFileSync(new URL(file, sources), "utf-8").replace(/^import type [^;]*;/gm, ""),
    ),
  );

  expect(files.length).toBeGreaterThanOrEqual(ALL_SOURCES.length);
  expect(itself).toEqual([]);
});
