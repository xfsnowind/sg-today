/**
 * One badge, one look, one wording — wherever it renders (#61 follow-up).
 *
 * 🚨 FOUND BY COMPARING THE TWO LIVE PAGES, not by a test. `concertBadge` is
 * shared logic, but its PRESENTATION was copy-pasted into two components, and
 * it had already drifted:
 *
 *   badge          home rail (ConcertCard)   /concerts (EventCard)
 *   opening-soon   "Opens soon"              "Tickets soon"     <- wording
 *   on-sale        white / grey text         emerald green      <- colour
 *
 * Same signal, two appearances. The cause is structural rather than careless:
 * two `Record<ConcertBadge, …>` literals in two files will always drift,
 * because nothing makes them agree. So the tone and the i18n KEY now live
 * beside the logic that produces the badge, and both components read them.
 *
 * The i18n keys themselves cannot be fully shared: `eventCard.openingSoon`
 * already means "Opens {date}" for an EXHIBITION whose gallery run has not
 * started, complete with a required date placeholder. So EventCard keeps its
 * own `tickets*` key names — but the VALUES behind them must match the rail's,
 * which is exactly what a test can pin and a convention cannot.
 */
import { describe, it, expect } from "vitest";
import { BADGE_TONE, CONCERT_BADGES, type ConcertBadgeKey } from "@/lib/concert-badge";
import en from "@/messages/en.json";
import zh from "@/messages/zh.json";

describe("BADGE_TONE", () => {
  it("covers every badge exactly once", () => {
    for (const key of CONCERT_BADGES) {
      expect(BADGE_TONE[key], `no tone for ${key}`).toBeTruthy();
    }
    expect(Object.keys(BADGE_TONE).sort()).toEqual([...CONCERT_BADGES].sort());
  });

  it("gives opening-soon its own colour, distinct from every other badge", () => {
    // It is the only badge carrying a DEADLINE, so it must not share a tone
    // with "imminent" (rose) or "just released" (orange).
    const others = CONCERT_BADGES.filter((k) => k !== "opening-soon").map((k) => BADGE_TONE[k]);
    expect(others).not.toContain(BADGE_TONE["opening-soon"]);
  });

  it("uses one tone per badge, so the same signal cannot look different", () => {
    // The regression this file exists for: `on-sale` was white on the rail and
    // emerald on /concerts.
    const tones = CONCERT_BADGES.map((k) => BADGE_TONE[k]);
    expect(new Set(tones).size).toBe(tones.length);
  });
});

/**
 * The label VALUES must match across namespaces even though the KEYS differ.
 */
describe("badge wording is identical on both surfaces", () => {
  const pairs: [ConcertBadgeKey, string, string][] = [
    ["opening-soon", "openingSoon", "ticketsOpenSoon"],
    ["just-on-sale", "justOnSale", "ticketsJustOnSale"],
    ["on-sale", "onSale", "ticketsOnSale"],
  ];

  for (const [locale, messages] of [
    ["en", en],
    ["zh", zh],
  ] as const) {
    for (const [badge, concertKey, eventKey] of pairs) {
      it(`${locale}: ${badge} reads the same on the rail and on /concerts`, () => {
        const m = messages as unknown as {
          concertCard: Record<string, string>;
          eventCard: Record<string, string>;
        };
        expect(m.eventCard[eventKey], `eventCard.${eventKey} missing`).toBeTruthy();
        expect(m.concertCard[concertKey], `concertCard.${concertKey} missing`).toBeTruthy();
        expect(m.eventCard[eventKey]).toBe(m.concertCard[concertKey]);
      });
    }
  }

  it("keeps the exhibition openingSoon key untouched", () => {
    // 🚨 Not collateral damage. `eventCard.openingSoon` is the EXHIBITION
    // badge — "Opens {date}", gallery run starting — and it must keep its date
    // placeholder. Unifying the ticket wording must not overwrite it.
    const m = en as unknown as { eventCard: Record<string, string> };
    expect(m.eventCard.openingSoon).toContain("{date}");
  });
});
