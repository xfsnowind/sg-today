import { describe, it, expect } from "vitest";
import { GET as dataSources } from "@/app/data-sources.txt/route";
import { SOURCE_COUNT, SOURCE_LABELS, SOURCE_URLS } from "@/lib/source-utils";

// #83 — pin the canonical source-count constant. Anywhere we say "N official
// sources" must derive from this number: the sources that are scraped daily,
// one row each in /data-sources.txt. SOURCE_LABELS has more, because a stored
// event of a source that is gone still needs its name.

describe("SOURCE_COUNT (#83)", () => {
  it("is the number of rows in /data-sources.txt", async () => {
    const text = await (await dataSources()).text();
    const table = text.split("\n## Sources\n")[1].split("\n## ")[0];
    const [, ...rows] = table.split("\n").filter((line) => line.startsWith("| "));
    expect(rows).toHaveLength(SOURCE_COUNT);
  });

  it("keeps SOURCE_LABELS and SOURCE_URLS keysets aligned", () => {
    expect(Object.keys(SOURCE_LABELS).sort()).toEqual(Object.keys(SOURCE_URLS).sort());
  });
});
