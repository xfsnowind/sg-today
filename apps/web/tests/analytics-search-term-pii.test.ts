/**
 * A search term must not carry a Singapore NRIC/FIN or a phone number to GA4,
 * however the user wrote it (#358). These go through the real `trackEvent` and
 * GA4 provider; only `window.gtag`, the gtag.js queue, is replaced by a
 * recorder, and a stubbed `fetch` fails the test if anything reaches for the
 * network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGA4Provider, setProvider, trackEvent } from "@sg-today/analytics";

let gtag: ReturnType<typeof vi.fn>;
let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  gtag = vi.fn();
  fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
  window.gtag = gtag;
  setProvider(createGA4Provider());
});

afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  delete window.gtag;
  vi.unstubAllGlobals();
});

const sent = (name: string, params: Record<string, unknown>) => {
  trackEvent(name, params);
  expect(gtag).toHaveBeenCalledTimes(1);
  const [command, sentName, sentParams] = gtag.mock.calls[0];
  expect([command, sentName]).toEqual(["event", name]);
  return sentParams as Record<string, unknown>;
};

const sentTerm = (term: string) =>
  sent("view_search_results", { search_term: term, result_count: 0 }).search_term;

describe("search terms sent to GA4", () => {
  it("redacts an email and an unbroken 8-digit phone, as before", () => {
    expect(sentTerm("yoga me@example.com 91234567")).toBe("yoga [redacted] [redacted]");
  });

  it.each(["S1234567D", "T0123456G", "F1234567N", "G1234567X", "M1234567K"])(
    "redacts the NRIC/FIN %s",
    (id) => {
      expect(sentTerm(`yoga ${id}`)).toBe("yoga [redacted]");
    },
  );

  it("redacts an NRIC typed in lower case", () => {
    expect(sentTerm("yoga s1234567d")).toBe("yoga [redacted]");
  });

  // The check letter is computed from the digits, so the rest identifies the
  // person on its own. The search box also sends whatever sits in it after a
  // 300 ms pause, so someone who stops before the letter sends exactly this.
  it("redacts an NRIC without its check letter", () => {
    expect(sentTerm("yoga S1234567")).toBe("yoga [redacted]");
  });

  it.each([
    ["9123 4567", "yoga [redacted]"],
    ["9123-4567", "yoga [redacted]"],
    ["+65 9123 4567", "yoga +65 [redacted]"],
    ["+65-9123-4567", "yoga +65-[redacted]"],
    ["+65 91234567", "yoga +65 [redacted]"],
    ["6123 4567", "yoga [redacted]"],
    ["8123 4567", "yoga [redacted]"],
    ["3123 4567", "yoga [redacted]"],
  ])("redacts the phone number %s", (phone, expected) => {
    expect(sentTerm(`yoga ${phone}`)).toBe(expected);
  });

  // A paste often doubles a space, and people write dots, spaced dashes or an
  // en dash between the halves, or group a +65 number 3-5.
  it.each([
    ["9123  4567", "yoga [redacted]"],
    ["9123.4567", "yoga [redacted]"],
    ["9123 - 4567", "yoga [redacted]"],
    ["9123–4567", "yoga [redacted]"],
    ["9123—4567", "yoga [redacted]"],
    ["+65 912 34567", "yoga [redacted]"],
  ])("redacts the phone number with the separator in %s", (phone, expected) => {
    expect(sentTerm(`yoga ${phone}`)).toBe(expected);
  });

  it.each([
    ["9123 4567hp", "yoga [redacted]hp"],
    ["+65 9123 4567ext", "yoga +65 [redacted]ext"],
  ])("redacts a phone number with letters glued after it: %s", (phone, expected) => {
    expect(sentTerm(`yoga ${phone}`)).toBe(expected);
  });

  it.each([
    "S 1234567 D",
    "S-1234567-D",
    "s 1234567 d",
    "S 1234567",
    "S\u20101234567",
    "S\u20131234567\u2013D",
  ])("redacts the NRIC written with separators %s", (id) => {
    expect(sentTerm(`yoga ${id}`)).toBe("yoga [redacted]");
  });

  // A Chinese IME in full-width mode types these; the site has a /zh locale.
  it.each(["Ｓ１２３４５６７Ｄ", "９１２３ ４５６７", "９１２３　４５６７", "９１２３４５６７"])(
    "redacts the full-width %s",
    (term) => {
      expect(sentTerm(`yoga ${term}`)).toBe("yoga [redacted]");
    },
  );

  // The GA4 copy is folded to ASCII even when nothing in it is redacted.
  it("sends a full-width ordinary search folded to ASCII", () => {
    expect(sentTerm("Ｆ１ 新加坡")).toBe("F1 新加坡");
  });

  // A word after a separated NRIC is not its check letter.
  it("keeps the word after an NRIC", () => {
    expect(sentTerm("S1234567 at Esplanade")).toBe("[redacted] at Esplanade");
  });

  // A letter followed by exactly seven digits never occurs inside an ordinary
  // word, so the NRIC shape is redacted wherever it sits: losing part of a code
  // from the GA4 copy of a search costs nothing, leaking an NRIC does. More
  // than seven digits after the letter is some other number, not an NRIC.
  it.each([
    ["myicS1234567D", "myic[redacted]"],
    ["ticket TKT-S1234567D-01", "ticket TKT-[redacted]-01"],
    ["ticket ABS1234567DX", "ticket AB[redacted]X"],
    ["order G12345678", "order G12345678"],
  ])("handles an NRIC inside a longer word or a ticket id: %s", (term, expected) => {
    expect(sentTerm(term)).toBe(expected);
  });

  // The search box sends what it holds after a 300 ms pause, so someone who
  // stops while typing an NRIC or a phone number sends the part typed so far,
  // at the end of the term (#366). An NRIC letter with 5 or 6 digits, and 5 to
  // 7 digits of a phone number, whole, split after the fourth, or after +65.
  it.each([
    ["S123456", "[redacted]"],
    ["yoga S123456", "yoga [redacted]"],
    ["yoga S12345", "yoga [redacted]"],
    ["yoga s123456", "yoga [redacted]"],
    ["yoga S 123456", "yoga [redacted]"],
    ["yoga S-12345", "yoga [redacted]"],
    ["yoga Ｓ１２３４５６", "yoga [redacted]"],
    ["yoga S\u2010123456", "yoga [redacted]"],
    ["yoga S\u201312345", "yoga [redacted]"],
    ["yogaS123456", "yoga[redacted]"],
    ["myicS12345", "myic[redacted]"],
    ["9123456", "[redacted]"],
    ["yoga 91234", "yoga [redacted]"],
    ["yoga 612345", "yoga [redacted]"],
    ["yoga 8123456", "yoga [redacted]"],
    ["yoga 31234", "yoga [redacted]"],
    ["yoga 9123 456", "yoga [redacted]"],
    ["yoga 9123 4", "yoga [redacted]"],
    ["yoga 9123-45", "yoga [redacted]"],
    ["yoga 9123–456", "yoga [redacted]"],
    ["yoga ９１２３　４５６", "yoga [redacted]"],
    ["yoga +65 9123 456", "yoga +65 [redacted]"],
    ["yoga +65 912 345", "yoga [redacted]"],
    ["yoga +65 91234", "yoga +65 [redacted]"],
  ])("redacts the number cut short at the end of %s", (term, expected) => {
    expect(sentTerm(term)).toBe(expected);
  });

  // The same pause cuts an email before its domain has a dot, which the full
  // email pattern needs (#366 review).
  it.each([
    ["yoga john.tan@gmail", "yoga [redacted]"],
    ["john.tan@", "[redacted]"],
    ["yoga john.tan@gmail.", "yoga [redacted]"],
    ["yoga john.tan@gmail.c", "yoga [redacted]"],
    ["yoga Ｊｏｈｎ＠ｇｍａｉｌ", "yoga [redacted]"],
  ])("redacts the email cut short at the end of %s", (term, expected) => {
    expect(sentTerm(term)).toBe(expected);
  });

  // An @ with nothing glued before it is not an email, nor is one with more
  // text after it, since the pause cuts only at the end.
  it.each(["@home", "yoga @home", "meet @ 7pm", "jazz @esplanade", "music@esplanade tonight"])(
    "keeps %s, which is not an email cut short",
    (term) => {
      expect(sentTerm(term)).toBe(term);
    },
  );

  // The pause cuts a term at its end, so a short number with more text after
  // it was typed whole; four digits or fewer is too little of either number.
  it.each([
    "trail run S1000",
    "yoga S1234",
    "yoga 9123",
    "yoga +65 9123",
    "yoga 912 345",
    "S138617 Star Vista",
    "30000 steps challenge",
    "concerts 2026",
    "events 12345",
  ])("keeps %s, which is not a number cut short", (term) => {
    expect(sentTerm(term)).toBe(term);
  });

  // An NRIC letter with 6 digits, or 5 to 7 digits that start 3, 6, 8 or 9, is
  // also how a postal code or a price is written. In the GA4 copy, at the end
  // of a search, it goes too: the half-typed NRIC or phone number cannot be
  // told apart from it, and nothing the visitor sees changes (#366, D11 in #69).
  it.each([
    ["Star Vista S138617", "Star Vista [redacted]"],
    ["Singapore 618956", "Singapore [redacted]"],
    ["prize $30000", "prize $[redacted]"],
    ["posts123456", "post[redacted]"],
    ["music@esplanade", "[redacted]"],
  ])("redacts %s, written like a number or an email cut short", (term, expected) => {
    expect(sentTerm(term)).toBe(expected);
  });

  it.each([
    "christmas market 2026-12-24 10:30",
    "jazz under $25",
    "gala dinner S$1,200",
    "2025-2026 season",
    "workshop 0930-1130",
    "top 10 concerts 2026",
    "concerts 2026 under 1234567",
    "Esplanade Concert Hall",
    "M1 Singapore Fringe Festival",
    "F1 Singapore Grand Prix",
    "F1",
    "S1000",
    "Singapore 018956",
    "S1000 trail run",
    "T1 terminal",
    "jazz $1234 5678",
    "2019-2020 season",
    "talk 9:30-11:30",
    "ABC1234567",
    "TS12345678",
    "events 1234567",
    "1234567",
  ])("keeps the ordinary search %s as it is", (term) => {
    expect(sentTerm(term)).toBe(term);
  });

  // A page URL with a long ?search= is redacted on every page view, so a long
  // term must cost time in proportion to its length. The email pattern used to
  // retry each run of email characters from every position in it: 15.6 s on a
  // 100,000-character term (#371 review). The bound is loose for slow runners.
  it.each([
    ["no @", "a".repeat(100_000)],
    ["digits", "1".repeat(100_000) + "a"],
    ["an @ with no domain", "a".repeat(100_000) + "@"],
    ["an @ with a dotless domain", "a".repeat(100_000) + "@b x"],
    ["a long domain", "a@" + "b-".repeat(50_000) + "!"],
  ])("redacts a 100,000-character term with %s in well under a second", (_shape, term) => {
    const start = performance.now();
    sentTerm(term);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("redacts from_search the same way", () => {
    expect(
      sent("empty_state_recovery", { action: "clear_search", from_search: "S1234567D 9123 4567" }),
    ).toEqual({ action: "clear_search", from_search: "[redacted] [redacted]" });
  });

  it("passes the other parameters of an event through untouched", () => {
    const params = {
      event_title: "Jazz by the Bay: Christmas Eve 2026-12-24 10:30",
      event_source: "esplanade",
      event_category: "music",
      price: "$25",
      venue: "Esplanade Concert Hall, 1 Esplanade Drive, Singapore 038981",
      saved_count: 12,
      position: 3,
    };
    expect(sent("event_save", params)).toEqual(params);
  });
});
