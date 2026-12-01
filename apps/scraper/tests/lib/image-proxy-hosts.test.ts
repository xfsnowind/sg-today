import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const PROXY_SRC = join(here, "../../../../workers/image-proxy/src/index.ts");

/**
 * Guard for `ALLOWED_HOSTS` in the image proxy worker.
 *
 * The worker 403s any host not on that list, and nothing verified the list
 * against the hosts our scrapers actually emit. The Kallang's AEM rebuild
 * moved event artwork to a SEPARATE asset host
 * (`asset.thekallang.com.sg/adobe/assets/...`) while the site host stayed
 * `www.thekallang.com.sg`, so every thekallang concert rendered a broken
 * image: origin returned 200, our proxy returned "host not allowed". It
 * shipped silently because the worker package had no test runner of its own
 * (it has since gained one, #66 — `workers/image-proxy/tests`).
 *
 * Reads the source rather than importing it, and stays in the scraper suite on
 * purpose: this list is the contract between the scrapers that emit image hosts
 * and the worker that allows them, so it lives next to the scrapers.
 */
function allowedHosts(): Set<string> {
  const src = readFileSync(PROXY_SRC, "utf8");
  const block = src.match(/const ALLOWED_HOSTS = new Set\(\[([\s\S]*?)\]\)/);
  if (!block) throw new Error("ALLOWED_HOSTS not found — did the worker move?");
  return new Set([...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]));
}

describe("image-proxy ALLOWED_HOSTS", () => {
  it("parses the list out of the worker source", () => {
    const hosts = allowedHosts();
    expect(hosts.size).toBeGreaterThan(20);
    expect(hosts.has("www.sistic.com.sg")).toBe(true);
  });

  // Every image host a source can emit. Add a row when a scraper starts
  // emitting a new one — a missing entry is a silently broken image, not an
  // error anyone sees.
  const REQUIRED: [source: string, host: string][] = [
    ["sistic", "www.sistic.com.sg"],
    // Both Kallang hosts: the site for legacy /content/dam rows, the AEM
    // asset host for everything the rebuild produces.
    ["sportshub (site)", "www.thekallang.com.sg"],
    ["sportshub (AEM assets)", "asset.thekallang.com.sg"],
    ["esplanade", "www.esplanade.com"],
    ["nparks", "www.nparks.gov.sg"],
    ["onepa", "www.onepa.gov.sg"],
    ["nlb", "events.nlb.gov.sg"],
    ["sentosa", "www.sentosa.com.sg"],
    ["mandai", "www.mandai.com"],
    ["visitsg", "www.visitsingapore.com"],
    ["luma", "images.lumacdn.com"],
    // Organiser-supplied covers that bypass the source's own CDN. Both 403'd
    // live on 2026-11-30 (worker logs: "blocked i.ibb.co" / "blocked
    // images.unsplash.com", referer sgtoday.sg): libcal events whose
    // organiser uploaded the artwork to ImgBB, and lu.ma events that picked
    // an Unsplash photo as the cover.
    ["nlb (libcal ImgBB uploads)", "i.ibb.co"],
    ["luma (Unsplash covers)", "images.unsplash.com"],
  ];

  it.each(REQUIRED)("allows the %s image host (%s)", (_source, host) => {
    expect(allowedHosts().has(host)).toBe(true);
  });
});
