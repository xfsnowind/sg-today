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
import { describe, it, expect } from "vitest";
import { detailToText } from "../../src/lib/handlers/kallang-detail.js";
import { loadFixture } from "../fixtures/_helpers/load.js";

const BTS = loadFixture("kallang", "bts-detail.html");

describe("detailToText", () => {
  it("keeps text inside hidden tab panels", () => {
    const text = detailToText(BTS);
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
