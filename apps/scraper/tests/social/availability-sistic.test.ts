import { describe, it, expect } from "vitest";
import {
  readAvailability,
  dropUnavailable,
  probeUrl,
  PROBED_SOURCES,
} from "../../src/social/availability.js";
import { fixture } from "./_availability-page.js";

const page = (code: string, html: string) => ({
  url: `https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code=${code}`,
  status: 200,
  html,
});

// Pages fetched on 2026-11-06, the day Phase A ran for the 2026-11-08..14 batch.
describe("readAvailability — SISTIC, 2026-11-08 batch", () => {
  // 队长 YoungCaptain and Songs That Keep Us Together 3: the detail API's
  // Details tab reads "21 Aug 2026, 10am - 10 Nov 2026, 11.59pm" under
  // "Start Sales Date" — sales end four days before the show.
  it("SISTIC: the sales window's end becomes closesAt", () => {
    const v = readAvailability(
      "sistic",
      page("x", fixture("sistic-detail-sales-end-captain1126-2026-11-06.json")),
    );
    expect(v.state).toBe("open");
    expect(v.closesAt).toBe("2026-11-10T23:59:00+08:00");
  });

  // Only the LAST sale phase counts: keichan's presale ended 31 Jul but its
  // general sale runs "onwards"; sp1126's public sale has no end.
  it("SISTIC: a sale phase with no end after an ended presale is open-ended", () => {
    for (const name of [
      "sistic-detail-general-sale-onwards-keichan1126-2026-11-06.json",
      "sistic-detail-public-sales-open-sp1126-2026-11-06.json",
    ]) {
      const v = readAvailability("sistic", page("x", fixture(name)));
      expect(v.state, name).toBe("open");
      expect(v.closesAt, name).toBeUndefined();
    }
  });

  it("SISTIC: soldout_status 1 is full; an unreadable payload is unknown", () => {
    const json = JSON.parse(fixture("sistic-detail-sales-end-captain1126-2026-11-06.json"));
    expect(
      readAvailability("sistic", page("x", JSON.stringify({ ...json, soldout_status: 1 }))).state,
    ).toBe("full");
    expect(readAvailability("sistic", page("x", "<html>")).state).toBe("unknown");
  });

  it("SISTIC is probed through its detail API", () => {
    expect(PROBED_SOURCES.has("sistic")).toBe(true);
    expect(
      probeUrl("sistic", "https://www.sistic.com.sg/events/captain1126?utm_source=sgtoday"),
    ).toBe("https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code=captain1126");
    expect(probeUrl("nlb", "https://nlb.libcal.com/event/1?utm_source=sgtoday")).toBe(
      "https://nlb.libcal.com/event/1",
    );
  });
});

// The 2026-11-29..12-05 batch. SISTIC detail payloads fetched 2026-11-28.
//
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
    const out = await dropUnavailable([ev("singers"), ev("kiki")], probe, { readers: "families" });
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
