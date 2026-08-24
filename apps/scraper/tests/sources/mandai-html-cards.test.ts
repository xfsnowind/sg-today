/**
 * Mandai listing regression: the 2026-07 AEM template swap.
 *
 * BACKGROUND (why this file exists)
 * ---------------------------------
 * Mandai returned ZERO events for 39 consecutive days (2026-07-15 → 2026-08-24)
 * without ever throwing. `scrapeMandai` read the card payload out of a single
 * `data-props="…escaped JSON…"` attribute; the site moved to a server-rendered
 * AEM `directorylisting` component whose cards are plain `.card-item` markup.
 * The `data-props` attribute still EXISTS (so no "attribute missing" branch
 * fired) but now decodes to ~351 bytes of UI labels only — `paginationLabel`,
 * `noResultLabel`, `hideSort`, … — with neither `cardList` nor `items`.
 * `parseDataProps` therefore returned `[]`, the scraper logged a warning and
 * returned `{ found: 0 }` with `status: success`, and nobody noticed.
 *
 * The fixture `listing-cards-2026-08-24.html` is captured verbatim from the
 * live listing and DELIBERATELY still carries that stale label-only
 * `data-props` blob, so this test reproduces the exact trap rather than a
 * sanitised version of it.
 *
 * WHAT IS PINNED HERE
 * -------------------
 *   1. `parseMandaiHtmlCards` recovers all 14 cards from the markup.
 *   2. Every field the downstream handlers need survives the new template:
 *      title / dateLabels / timeLabels / image / ctaLink / description /
 *      filterTagPropertiesList — i.e. the new parser emits the SAME
 *      `MandaiCard` shape, so `parseMandaiDateLabels`, `extractMandaiPrice`,
 *      `isLikelyMandaiEvent` and `resolveMandaiSourceUrl` keep working
 *      unchanged (that is the whole point of the additive approach).
 *   3. `parseMandaiCards` prefers the JSON blob when it carries data and
 *      falls back to the markup otherwise — so the OLD template would still
 *      parse if Mandai reverted.
 *   4. The label-only blob is classified as "no data" rather than as a
 *      successful parse of zero cards. This is the silent-failure guard: a
 *      shape change must be distinguishable from "no events scheduled".
 */
import { describe, it, expect, vi } from "vitest";
import { loadFixture } from "../fixtures/_helpers/load.js";

// mandai.ts pulls in supabase + upsert for the full scrapeMandai flow. This
// file only exercises pure parsers, so stub the DB edges out (same pattern as
// tests/sources/mandai-fixture.test.ts).
vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn(),
  upsertOccurrences: vi.fn(),
}));
vi.mock("../../src/lib/inline-autofix.js", () => ({
  applyPriceAutoFix: vi.fn(),
}));
import {
  parseMandaiHtmlCards,
  parseMandaiCards,
  parseDataProps,
} from "../../src/sources/mandai.js";
import { parseMandaiDateLabels } from "../../src/lib/handlers/mandai.js";
import { isLikelyMandaiEvent } from "../../src/lib/handlers/mandai-filter.js";
import { resolveMandaiSourceUrl } from "../../src/lib/handlers/mandai-source-url.js";

const LISTING = "listing-cards-2026-08-24.html";

describe("mandai 2026-08 server-rendered card markup", () => {
  it("reproduces the regression: the surviving data-props blob carries no cards", () => {
    const html = loadFixture("mandai", LISTING);
    // The attribute is still present and still valid JSON — this is exactly
    // why the old code path failed silently instead of erroring.
    expect(html).toContain("data-props=");
    expect(parseDataProps(html)).toEqual([]);
  });

  it("recovers all 14 cards from the .card-item markup", () => {
    const cards = parseMandaiHtmlCards(loadFixture("mandai", LISTING));
    expect(cards).toHaveLength(14);
    expect(cards.map((c) => c.title)).toContain("Minecraft Experience: Villager Rescue");
    expect(cards.map((c) => c.title)).toContain("Ranger Buddies Quest");
  });

  it("extracts every field the downstream handlers consume", () => {
    const cards = parseMandaiHtmlCards(loadFixture("mandai", LISTING));
    const wild = cards.find((c) => c.title === "Be a Wild Architect this School Holiday")!;

    expect(wild.dateLabels).toBe("9 – 11 Sept 2026");
    expect(wild.timeLabels).toEqual(["9.00am – 5.00pm"]);
    expect(wild.image).toEqual({
      src: "/content/dam/mandai/misc/wild-architects-900x600.jpg",
      alt: "Be a Wild Architect this School Holiday",
    });
    expect(wild.ctaLink).toContain("/en/learn-with-us/zooschool/");
    expect(wild.shortDescription).toContain("Designed for ages 7");
    expect(wild.locationLabels).toEqual(["Singapore Zoo"]);
    // Tag titles feed resolveMandaiSourceUrl's TAG_LANDING map.
    expect(wild.filterTagPropertiesList?.map((t) => t.title)).toEqual([
      "Singapore Zoo",
      "Ticketed",
    ]);
  });

  it("keeps the existing date parser working on the recovered labels", () => {
    const cards = parseMandaiHtmlCards(loadFixture("mandai", LISTING));
    const wild = cards.find((c) => c.title === "Be a Wild Architect this School Holiday")!;
    const date = parseMandaiDateLabels(wild.dateLabels, wild.timeLabels);

    expect(date).not.toBeNull();
    expect(date!.is_recurring).toBe(false);
    // 9 Sept 2026 SGT midnight → 8 Sept 16:00 UTC.
    expect(date!.start_time).toBe("2026-09-08T16:00:00.000Z");
    expect(date!.end_time).toBe("2026-09-10T16:00:00.000Z");
  });

  it("still routes an external-brand card through the existing filter + url resolver", () => {
    const cards = parseMandaiHtmlCards(loadFixture("mandai", LISTING));
    const minecraft = cards.find((c) => c.title === "Minecraft Experience: Villager Rescue")!;

    // minecraftexperience.com is on the filter's ALLOWED_HOSTS.
    expect(isLikelyMandaiEvent(minecraft).ok).toBe(true);
    expect(resolveMandaiSourceUrl(minecraft)).toBe(
      "https://www.minecraftexperience.com/singapore/",
    );
  });

  it("drops venue-rental cards via the untouched isLikelyMandaiEvent filter", () => {
    const cards = parseMandaiHtmlCards(loadFixture("mandai", LISTING));
    const birthday = cards.find((c) => c.title === "Curiosity Cove Birthday")!;
    expect(birthday.ctaLink).toContain("/venues-for-hire/");
    expect(isLikelyMandaiEvent(birthday).ok).toBe(false);
  });

  it("parseMandaiCards reports the markup source and a non-empty result", () => {
    const result = parseMandaiCards(loadFixture("mandai", LISTING));
    expect(result.source).toBe("html-cards");
    expect(result.cards).toHaveLength(14);
  });

  it("parseMandaiCards prefers the JSON blob when it actually carries cards", () => {
    // The pre-2026-07 template: data-props holds the cardList.
    const legacy = loadFixture("mandai", "listing-data-props-2026-06-21.html");
    const result = parseMandaiCards(legacy);
    expect(result.source).toBe("data-props");
    expect(result.cards.map((c) => c.title)).toEqual(["Leopard Keeper Talk", "Save Our Songbirds"]);
  });

  it("distinguishes a template break from a genuinely empty listing", () => {
    // Neither a cards-bearing blob nor any .card-item markup, but a
    // full-looking page: this is a PARSE FAILURE, not "no events today".
    const broken = `<!doctype html><html><body>${"x".repeat(2000)}
      <div data-props="{&#34;paginationLabel&#34;:&#34;Showing {s} of {t}&#34;}"></div>
      <div class="md-dining-outlet-cards-listing row"></div></body></html>`;
    const result = parseMandaiCards(broken);
    expect(result.cards).toHaveLength(0);
    expect(result.source).toBe("none");
    // The caller MUST be able to tell this apart from a real zero.
    expect(result.parseFailed).toBe(true);
  });
});
