/**
 * `onsaleSignature` — the cache hash input (#61 Task 3).
 *
 * 🚨 Two designs were measured and REJECTED; do not walk back into either.
 *
 *   A. hash the whole description → 15% two-run churn (5/34 pages), from a
 *      lazily-rendered `Give Feedback` widget. Ten thousand characters
 *      differing by 14, similarity 0.999, a completely different hash: ~22
 *      wasted DeepSeek calls a day.
 *
 *   B. hash a sliced-out ticketing block → 6/34 pages sliced to "" and all
 *      shared sha256(""). BTS was one of them while genuinely carrying real
 *      tiers. Empty signature → constant hash → permanent cache hit → that
 *      event's release info is NEVER read again, presenting as a healthy
 *      cache-hit rate with a pretty bill. Hashing the extraction RESULT lets
 *      a bug in the extractor masquerade as "content unchanged".
 *
 * So: pull on-sale-bearing fragments out of the FULL body, with no
 * block-boundary detection anywhere. `Give Feedback` carries no on-sale
 * keyword and is excluded by construction; the noise filter is only a second
 * line of defence.
 *
 * ⚠️ MEASURED HERE, not inherited from the plan: these AEM pages carry an
 * escaped JSON `data-props` blob that duplicates every ladder verbatim, so
 * each tier appears TWICE (BTS `Start:` 8 = 4 real tiers × 2). Checked across
 * all 8 fixtures, ZERO release dates exist only inside `data-props` — the
 * rendered text is complete on its own — so the blob is dropped as exact
 * duplication. Its `id="text-<hash>"` attributes are content-derived and
 * stable across two fetches, so they were never a churn source.
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  detailToText,
  dropEscapedDataLayer,
  dropPromoCarousels,
  onsaleSignature,
  assertSignatureConsistent,
} from "../../src/lib/handlers/kallang-detail.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { loadFixture } from "../fixtures/_helpers/load.js";

// The full pipeline, in the only order that works: HTML-layer cuts first
// (carousel bleed, escaped duplicate), then text.
const body = (name: string) =>
  detailToText(
    dropEscapedDataLayer(dropPromoCarousels(loadFixture("kallang", `${name}-detail.html`))),
  );

const BTS = body("bts");
const WEEKND = body("weeknd");
const BIGBANG = body("bigbang");
const POKEMON = body("pokemon");
const PICKLEBALL = body("pickleball");
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

describe("onsaleSignature", () => {
  // 🚨 The consistency property. If the signature silently drops release
  // markers, the hash can go stale-but-constant and freeze the cache forever.
  it("keeps every distinct release marker the body carries", () => {
    const sig = onsaleSignature(BTS);
    // 4 real tiers: ARMY presale, Live Nation presale, General Sale, Klook.
    expect(count(sig, /Start:/g)).toBe(4);
    expect(sig).toContain("3 Jun 2026");
    expect(sig).toContain("4 Jun 2026");
    expect(sig).toContain("5 Jun 2026");
  });

  it("keeps all five tiers on the page with the most of them", () => {
    const sig = onsaleSignature(WEEKND);
    // Artist / VISA / Trip.com / Live Nation presales + General Sale.
    expect(count(sig, /Start:/g)).toBe(5);
    for (const d of ["18 May 2026", "19 May 2026", "20 May 2026", "21 May 2026"]) {
      expect(sig).toContain(d);
    }
  });

  it("keeps per-show tiers distinct (BIGBANG has two show nights)", () => {
    const sig = onsaleSignature(BIGBANG);
    expect(count(sig, /Start:/g)).toBe(4);
    expect(sig).toContain("11 August 2026");
    expect(sig).toContain("1 September 2026");
  });

  // 🚨 Churn guard — the widget that made whole-description hashing 15%
  // unstable must not reach the signature.
  it("ignores the Give Feedback widget", () => {
    const a = onsaleSignature("General Sale Start: 5 Jun 2026 : 12PM");
    const b = onsaleSignature("General Sale Start: 5 Jun 2026 : 12PM Give Feedback");
    expect(a).toBe(b);
  });

  it("ignores cookie-banner boilerplate", () => {
    const a = onsaleSignature("Presale Start: 3 Jun 2026 : 12PM");
    const b = onsaleSignature("Presale Start: 3 Jun 2026 : 12PM OK, Thanks opens in a new tab");
    expect(a).toBe(b);
  });

  it("keeps marketing prose out of the signature", () => {
    const sig = onsaleSignature(
      "Three-time GRAMMY winners return. General Sale Start: 5 Jun 2026 : 12PM",
    );
    expect(sig).not.toContain("GRAMMY");
    expect(sig).toContain("Start: 5 Jun 2026");
  });

  it("sees each ladder once, because the escaped duplicate is gone", () => {
    // Raw pages carry every tier twice — once escaped inside
    // `data-cmp-data-layer`, once rendered. Without the HTML-layer cut the
    // counts double and the escape residue leaks into the hash.
    expect(BTS).not.toContain("cmp-text");
    expect(BTS).not.toContain("\\r\\n");
    const raw = detailToText(loadFixture("kallang", "bts-detail.html"));
    expect((raw.match(/Start:/g) ?? []).length).toBe(8); // doubled
    expect((BTS.match(/Start:/g) ?? []).length).toBe(4); // real tiers
  });

  it("returns an empty string when there is genuinely no release wording", () => {
    expect(onsaleSignature("A family day out at the stadium.")).toBe("");
  });

  // 🚨 Bleed integration guard. The keyword set matches `Presale` / `On Sale`,
  // and the bleed is prose-form ("Mastercard Presale starts 25 March") with no
  // `Start:` label — so without Task 2's HTML cut the signature would absorb
  // another event's ladder. A fun run must end with an EMPTY signature, never
  // a borrowed one.
  it("yields an empty signature for a genuinely ticket-less page", () => {
    expect(onsaleSignature(POKEMON)).toBe("");
    expect(onsaleSignature(PICKLEBALL)).toBe("");
  });

  // Prose-form releases are real and must be captured — Bruno Mars states all
  // three of its tiers in prose as well as in labelled form.
  it("captures prose-form releases that carry no Start: label", () => {
    const sig = onsaleSignature(
      "Mastercard Presale starts 25 March (Wed), 12pm. " +
        "General on sale will begin on Friday, 27 March from 12PM.",
    );
    expect(sig).toContain("25 March");
    expect(sig).toContain("27 March");
  });

  // 🚨 COST GUARD, and the number is measured not guessed. Fragments that
  // mention a tier by NAME but state no release time — `Ticket Purchase Limit
  // 4 tickets per account ... for General Onsale`, the price table, the
  // per-transaction caps — match the keyword set while carrying nothing to
  // extract. On the BTS page they made the difference between reasoning=931
  // and reasoning=4146 tokens for the SAME four tiers: a 4.5x bill, and at the
  // 4 000 output cap the answer was truncated to zero tiers on every ticketed
  // page. Keeping them is not a small inefficiency, it broke the feature.
  it("drops tier-name fragments that state no release time", () => {
    const sig = onsaleSignature(BTS);
    expect(sig).not.toContain("Ticket Purchase Limit");
    expect(sig).not.toContain("per transaction");
    expect(sig).not.toMatch(/CAT \d S\$/);
  });

  it("still keeps every fragment that carries a release time", () => {
    // The trim must be by "has no time", never by "looks like boilerplate" —
    // the four real tiers survive it.
    expect(count(onsaleSignature(BTS), /Start:/g)).toBe(4);
    expect(count(onsaleSignature(WEEKND), /Start:/g)).toBe(5);
  });

  it("keeps prose releases that name a date without a Start: label", () => {
    // Bruno Mars states its ladder in prose only; a naive "must contain
    // Start:" trim would delete the whole thing.
    const sig = onsaleSignature(
      "The artist presale and Live Nation presale for Singapore will start on " +
        "Friday, September 11 from 12pm to 11.59pm, while general onsale happens " +
        "on Monday, September 14 at 10am.",
    );
    expect(sig).toContain("September 11");
    expect(sig).toContain("September 14");
  });

  it("is idempotent across two extractions of the same page", () => {
    const once = onsaleSignature(BTS);
    const twice = onsaleSignature(BTS);
    expect(once).toBe(twice);
    // BTS must never produce an empty signature — that was rejected design
    // B's exact failure, and it hides itself.
    expect(once).not.toBe("");
  });

  it("changes when a promoter adds a tier, so the cache re-extracts", () => {
    const before = onsaleSignature("General Sale Start: 5 Jun 2026 : 12PM");
    const after = onsaleSignature(
      "General Sale Start: 5 Jun 2026 : 12PM Extra Presale Start: 1 Dec 2026 : 10AM",
    );
    expect(after).not.toBe(before);
  });
});

/**
 * The consistency guard, and specifically what it must NOT warn about.
 *
 * `recordStructureWarning` → `orchestrator.ts` drain → `email.ts` render →
 * `hasEscalatedHealth` → the digest SUBJECT LINE. Measured: 3 of the 8
 * captured pages (and 7 of 34 live) legitimately carry no ticketing block at
 * all. Warning on those would pin "parser structure changed: sportshub" into
 * every subject line forever — permanent noise, and it would mask a genuine
 * dates-panel break which shares the same source slot. That is precisely the
 * "day 1 and day 60 render the same line" failure CLAUDE.md rule 3 describes.
 */
describe("assertSignatureConsistent", () => {
  beforeEach(() => resetStructureWarnings());

  it("warns when the signature loses release markers", () => {
    assertSignatureConsistent("A Start: 1 Jan B Start: 2 Jan", "Start: 1 Jan");
    const warnings = drainStructureWarnings();
    expect(warnings).toHaveLength(1);
    expect(warnings[0].source).toBe("sportshub");
    // The operator needs the shortfall visible from the email alone.
    expect(warnings[0].detail).toMatch(/1\/2/);
  });

  // 🚨 The anti-noise assertion. 3 of 8 fixtures take this path every run.
  it("stays silent for a page that legitimately has no ladder", () => {
    assertSignatureConsistent(POKEMON, onsaleSignature(POKEMON));
    assertSignatureConsistent(PICKLEBALL, onsaleSignature(PICKLEBALL));
    expect(drainStructureWarnings()).toHaveLength(0);
  });

  it("stays silent when the signature keeps every marker", () => {
    assertSignatureConsistent("A Start: 1 Jan B Start: 2 Jan", "Start: 1 Jan | Start: 2 Jan");
    expect(drainStructureWarnings()).toHaveLength(0);
  });

  it("stays silent on every real page that has a ladder", () => {
    for (const b of [BTS, WEEKND, BIGBANG]) {
      assertSignatureConsistent(b, onsaleSignature(b));
    }
    expect(drainStructureWarnings()).toHaveLength(0);
  });
});
