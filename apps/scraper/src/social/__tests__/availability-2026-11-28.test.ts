import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { dropUnavailable, readAvailability } from "../availability.js";

// The 2026-11-29..12-05 batch. SISTIC detail payloads fetched 2026-11-28.
const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): string =>
  readFileSync(join(HERE, "fixtures", "availability", name), "utf8");
const page = (code: string, html: string) => ({
  url: `https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code=${code}`,
  status: 200,
  html,
});

// GRAVITY [G] (rednote/friday-night 12-04) reached the auditor as "on sale":
// its detail answered {"data":[],"header":[]} — SISTIC's shape for an event it
// no longer has, also gone from the listing — and nothing read that as gone.
describe("SISTIC — an empty detail payload", () => {
  it("reads {data: [], header: []} as gone", () => {
    const v = readAvailability(
      "sistic",
      page("gravity1226", fixture("sistic-gravity1226-2026-11-28.json")),
    );
    expect(v.state).toBe("gone");
    expect(v.reason).toBe("detail API has no such event");
  });

  it("still reads a real payload without soldout_status as on sale", () => {
    const v = readAvailability(
      "sistic",
      page("kiki1226", fixture("sistic-kiki1226-2026-11-28.json")),
    );
    expect(v.state).toBe("open");
  });
});

// "Voices Festival Workshop: Alexander Technique for Singers" shipped to the
// rednote/family auditor: Esplanade's admission rules say "Infants in arms or
// children below the age of 11 shall not be admitted".
describe("SISTIC — the admission age", () => {
  it("reads 'children below the age of 11 shall not be admitted' as a minimum age of 11", () => {
    const v = readAvailability(
      "sistic",
      page("singersws1226", fixture("sistic-singersws1226-2026-11-28.json")),
    );
    expect(v.state).toBe("open");
    expect(v.minAge).toBe(11);
  });

  it("reads 'No admission for … children aged below 3 years old' as 3", () => {
    const v = readAvailability(
      "sistic",
      page("kiki1226", fixture("sistic-kiki1226-2026-11-28.json")),
    );
    expect(v.minAge).toBe(3);
  });

  const ev = (title: string) => ({
    title,
    source: "sistic",
    source_url: `https://www.sistic.com.sg/events/${title}`,
  });

  it("drops a family pick whose minimum age is over 10, and keeps a 3+ show", async () => {
    const probe = async (e: { title: string }) =>
      e.title === "singers"
        ? { state: "open" as const, reason: "on sale", minAge: 11 }
        : { state: "open" as const, reason: "on sale", minAge: 3 };
    const out = await dropUnavailable([ev("singers"), ev("kiki")], probe, { childAudience: true });
    expect(out.kept.map((e) => e.title)).toEqual(["kiki"]);
    expect(out.dropped).toEqual([
      { title: "singers", state: "adult", reason: "admits ages 11 and up" },
    ]);
  });

  it("leaves other themes alone", async () => {
    const probe = async () => ({ state: "open" as const, reason: "on sale", minAge: 11 });
    const out = await dropUnavailable([ev("singers")], probe, {});
    expect(out.kept).toHaveLength(1);
  });
});
