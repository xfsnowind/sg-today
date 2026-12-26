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

const page = (name: string) => loadFixture("kallang", `${name}-detail.html`);
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

/**
 * thekallang detail page → text (#61 Task 1).
 *
 * 🚨 WHY THIS EXISTS AT ALL. The ticket-release ladder lives inside the
 * `Booking & Pricing` tab panel, and that panel carries `hidden`. Anything
 * with `innerText` semantics returns ZERO release times from these pages —
 * measured on the BTS page: static HTML 8 × `Start:`, rendered
 * `body.innerText` 0, rendered `body.textContent` 4. That distinction, not a
 * parsing bug, is why BTS once looked like it carried no ticketing block.
 *
 * So we need `textContent` semantics: all DOM text regardless of visibility.
 * A regex strip gives exactly that and keeps the scraper a thin fetch
 * (CLAUDE.md) — the one thing we must NOT do is filter on visibility.
 *
 * ⚠️ NOT `html-utils.ts`'s `stripHtmlTags`. That one strips tags but leaves
 * `<script>` / `<style>` CONTENT in place and decodes no entities. Measured
 * over all 8 captured fixtures, script bodies here carry 0 on-sale keywords,
 * so the "analytics nonce reaches the signature" churn the plan predicted
 * does NOT reproduce today — but a 200 KB page of minified JS in the text is
 * still wrong, and one added GA event label named "On Sale" would make it
 * real. Stripping script bodies is the cheap structural defence.
 */
describe("detailToText", () => {
  it("keeps text inside hidden tab panels", () => {
    const text = detailToText(page("bts"));
    expect(text).toContain("Start:");
    // Measured on the captured page: 8 occurrences, spanning ARMY / Live
    // Nation / general tiers across both show nights.
    expect((text.match(/Start:/g) ?? []).length).toBe(8);
  });

  it("strips script and style content", () => {
    const text = detailToText("<html><script>var x='Start: 1 Jan 2026';</script><p>Hi</p></html>");
    expect(text).not.toContain("Start:");
    expect(text).toContain("Hi");
  });

  it("drops script bodies that mention on-sale wording", () => {
    // Structural defence: an inline analytics blob sitting next to a
    // per-request nonce would otherwise churn the hash on every run.
    const html = `<script>window.gaEvent={label:"On Sale",nonce:"a9f3e1"}</script><p>Real</p>`;
    const text = detailToText(html);
    expect(text).not.toContain("a9f3e1");
    expect(text).not.toContain("On Sale");
    expect(text).toContain("Real");
  });

  it("collapses whitespace", () => {
    expect(detailToText("<p>a</p>\n\n   <p>b</p>")).toBe("a b");
  });

  it("decodes HTML entities", () => {
    expect(detailToText("<p>Rock &amp; Roll&nbsp;Tour</p>")).toBe("Rock & Roll Tour");
  });

  it("decodes numeric entities so apostrophes do not become markup noise", () => {
    // The live pages carry `&#39;` in titles (`BTS World Tour &#39;ARIRANG&#39;`).
    expect(detailToText("<p>Guns N&#39; Roses</p>")).toBe("Guns N' Roses");
  });

  it("returns an empty string for empty input rather than throwing", () => {
    expect(detailToText("")).toBe("");
  });

  it("does not filter on visibility attributes", () => {
    // The single most important property of this function. If a future
    // refactor adds `hidden` awareness, every release time disappears
    // silently and the digest stays green.
    const html = `<div hidden><p>General Sale Start: 5 Jun 2026 : 12PM</p></div>`;
    expect(detailToText(html)).toContain("Start: 5 Jun 2026");
  });
});

/**
 * Cross-page on-sale bleed guard (#61 Task 2) — the highest-risk defect in
 * this issue, because it writes WRONG data confidently rather than leaving a
 * field empty.
 *
 * 🚨 MEASURED on the 8 captured fixtures: LANY's release prose
 * ("Mastercard Presale starts 25 March (Wed), 12pm…") appears on 8 of 8
 * pages — including a Pokémon fun run, a pickleball series and the Anirudh
 * tour, none of which carry a ticket ladder of their own. A naive extractor
 * stamps LANY's release times onto every one of them, and every test plus the
 * whole digest stays green, because the field HAS a value.
 *
 * WHY THE CUT IS AT THE HTML LEVEL AND NOT THE TEXT LEVEL. An earlier design
 * cut on text markers (`You may also like`, `Related Events`, …). Those
 * markers match ZERO of the live pages, so that function was an identity
 * function and its tests passed only because the assertions were written
 * against the same non-existent markers. The bleed prose is preceded directly
 * by each page's own copy with no stable delimiter. The container hierarchy is
 * the only thing that separates them:
 *
 *   div.cardcarousel                <- exactly 1 per page, wraps all cards
 *     div.cmp-carousel
 *       div.swiper-slide  xN
 *         div.cardcontentfragment   <- another event's content fragment
 *
 * Verified by execution over all 8 fixtures: 10 360 bytes removed from each,
 * bleed gone from 8/8, and own-tier `Start:` counts unchanged —
 * BTS 8→8, The Weeknd 10→10, Bruno Mars 4→4, Jay Chou 4→4, BIGBANG 8→8,
 * and 0→0 on the three genuinely ticket-less pages. Not one real tier lost.
 */
describe("dropPromoCarousels — cross-page bleed guard", () => {
  const pokemonHtml = page("pokemon");
  const btsHtml = page("bts");
  const weekndHtml = page("weeknd");
  const pickleballHtml = page("pickleball");
  const clean = (html: string) => detailToText(dropPromoCarousels(html));

  it("drops another event's release prose from an unrelated page", () => {
    const text = clean(pokemonHtml);
    expect(text).not.toContain("Mastercard Presale starts");
    expect(text).not.toContain("Live Nation presale");
  });

  it("leaves a genuinely ticket-less page with zero release markers", () => {
    // A fun run has no ladder. After the cut it must have NO release wording
    // at all — not "some other event's".
    expect(count(clean(pokemonHtml), /Start:/g)).toBe(0);
    expect(count(clean(pickleballHtml), /Start:/g)).toBe(0);
  });

  it("keeps the page's own release ladder intact", () => {
    // 🚨 The cut must not be so eager that it eats the real thing.
    const own = clean(btsHtml);
    expect(own).not.toContain("Mastercard Presale starts");
    expect(count(own, /Start:/g)).toBe(8);
  });

  it("keeps every tier on the page with the most of them", () => {
    const own = clean(weekndHtml);
    expect(own).not.toContain("Mastercard Presale starts");
    expect(count(own, /Start:/g)).toBe(10);
  });

  // 🚨 Anti-dead-code guard. The predecessor was an identity function for
  // exactly this reason: its markers stopped matching and every assertion
  // still passed, because "no marker found" and "nothing to cut" are
  // indistinguishable when you only assert on the OUTPUT. thekallang was
  // rebuilt onto AEM once already — every selector changed at once while the
  // old URLs kept answering 200 for 60 days. So assert the cut FIRED.
  it("actually removes a carousel container from every fixture", () => {
    const fixtures = {
      pokemon: pokemonHtml,
      bts: btsHtml,
      weeknd: weekndHtml,
      pickleball: pickleballHtml,
    };
    for (const [name, html] of Object.entries(fixtures)) {
      expect(html, `${name}: fixture must contain a promo carousel`).toMatch(
        /class="[^"]*\bcardcarousel\b/,
      );
      const cut = dropPromoCarousels(html);
      expect(cut.length, `${name}: cut must remove bytes`).toBeLessThan(html.length);
      // And it must remove the WHOLE container, not stop at the first inner
      // </div> — a non-greedy match would leave most of the carousel behind.
      expect(cut, `${name}: no carousel may survive`).not.toMatch(/\bcardcarousel\b/);
    }
  });

  it("is a no-op on markup with no carousel, rather than eating the page", () => {
    const html = `<div class="tkg-detail"><p>General Sale Start: 5 Jun 2026 : 12PM</p></div>`;
    expect(dropPromoCarousels(html)).toBe(html);
  });

  it("returns an empty string for empty input", () => {
    expect(dropPromoCarousels("")).toBe("");
  });
});

// The full pipeline, in the only order that works: HTML-layer cuts first
// (carousel bleed, escaped duplicate), then text.
const body = (name: string) => detailToText(dropEscapedDataLayer(dropPromoCarousels(page(name))));

const BTS = body("bts");
const WEEKND = body("weeknd");
const BIGBANG = body("bigbang");
const POKEMON = body("pokemon");
const PICKLEBALL = body("pickleball");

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
    const raw = detailToText(page("bts"));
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
  //
  // The trim must be by "has no time", never by "looks like boilerplate": the
  // tier counts above are what it has to leave.
  it("drops tier-name fragments that state no release time", () => {
    const sig = onsaleSignature(BTS);
    expect(sig).not.toContain("Ticket Purchase Limit");
    expect(sig).not.toContain("per transaction");
    expect(sig).not.toMatch(/CAT \d S\$/);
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

  // The on-sale cache is keyed by this text: written in another way, every page of the site
  // goes to DeepSeek once more.
  it("gives each time a part of its own, and leaves out a tier's name without a time", () => {
    const body =
      "VISA Presale Start: 3 Jun 2026 : 12PM End: 3 Jun 2026 : 10PM " +
      "General Sale Start: 5 Jun 2026 : 12PM";
    expect(onsaleSignature(body)).toBe(
      "Start: 3 Jun 2026 : 12PM | End: 3 Jun 2026 : 10PM General Sale | Start: 5 Jun 2026 : 12PM",
    );
  });

  it.each([
    ["a limit on the tickets", "Up to 4 tickets per account at General Sale."],
    ["a time above the prices", "Doors open at 6.30PM Ticket Prices: S$98 at General Sale."],
    ["a time below the prices", "General Sale Ticket Prices: S$98, doors open at 6.30PM"],
  ])("does not change with %s, which says nothing about a release", (_, remark) => {
    const tier = "General Sale Start: 5 Jun 2026 : 12PM.";
    expect(onsaleSignature(`${tier} ${remark}`)).toBe(onsaleSignature(tier));
  });

  it("does not change with the feedback widget between two tiers", () => {
    const [tier, next] = ["General Sale Start: 5 Jun 2026 : 12PM", "Klook Sale"];
    expect(onsaleSignature(`${tier} Give Feedback ${next}`)).toBe(
      onsaleSignature(`${tier} ${next}`),
    );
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
 * `recordStructureWarning` → `orchestrator.ts` drain → `render-text.ts` →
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
