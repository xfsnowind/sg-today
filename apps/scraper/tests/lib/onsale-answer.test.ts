import { describe, expect, it } from "vitest";
import { parseOnSaleAnswer } from "../../src/lib/onsale/onsale-answer.js";

const start = { year: 2026, month: 5, day: 21, hour: 12, minute: 0 };
const row = { label: "General Sale", start };
const tier = {
  label: "General Sale",
  startsAt: "2026-05-21T04:00:00.000Z",
  endsAt: null,
  showDate: null,
};

describe("parseOnSaleAnswer", () => {
  it("reads the parts of an instant as Singapore time", () => {
    const end = { ...start, day: 22, minute: 30 };
    const raw = { tiers: [{ ...row, end, showDate: "2026-10-17" }], confidence: 90 };

    expect(parseOnSaleAnswer(raw)).toEqual({
      tiers: [{ ...tier, endsAt: "2026-05-22T04:30:00.000Z", showDate: "2026-10-17" }],
      confidence: 90,
    });
  });

  it.each([
    ["no answer", null],
    ["a bare list", [row]],
    ["no list of tiers", { confidence: 90 }],
    ["a text for the list", { tiers: "none" }],
  ])("is null for %s", (_, raw) => {
    expect(parseOnSaleAnswer(raw)).toBeNull();
  });

  it("reads an empty list as an answer: the text names no release", () => {
    expect(parseOnSaleAnswer({ tiers: [], confidence: 80 })).toEqual({ tiers: [], confidence: 80 });
  });

  it.each([
    ["null", null],
    ["without a label", { start }],
    ["with a blank label", { label: "  ", start }],
    ["without a start", { label: "Artist Presale" }],
    ["with an ISO text for the start", { label: "Artist Presale", start: "2026-05-18T10:00:00Z" }],
    ["with a text for the hour", { label: "Artist Presale", start: { ...start, hour: "10" } }],
    ["on a day that does not exist", { label: "Artist Presale", start: { ...start, day: 32 } }],
  ])("leaves out a tier %s", (_, malformed) => {
    expect(parseOnSaleAnswer({ tiers: [malformed, row] })?.tiers).toEqual([tier]);
  });

  it("keeps a tier whose end or show date is in another form, without them", () => {
    const raw = { tiers: [{ ...row, end: "2026-05-22", showDate: 17 }] };

    expect(parseOnSaleAnswer(raw)?.tiers).toEqual([tier]);
  });

  it("trims the label", () => {
    expect(parseOnSaleAnswer({ tiers: [{ ...row, label: " General Sale\n" }] })?.tiers).toEqual([
      tier,
    ]);
  });

  it.each([
    ["left out", undefined],
    ["a text", "90"],
  ])("has confidence 0 when the answer's is %s", (_, confidence) => {
    expect(parseOnSaleAnswer({ tiers: [row], confidence })?.confidence).toBe(0);
  });
});
