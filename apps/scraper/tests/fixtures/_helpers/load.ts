/**
 * Golden-fixture loader (Improvement Roadmap I7).
 *
 * Loads a representative HTML / JSON snippet from disk so each source's
 * listing-page parser can be exercised against a fixed input without going
 * over the network. The same fixture stays stable across test runs, so when
 * a venue rewrites their HTML template the matching fixture test fails in
 * CI within seconds — instead of the next live audit catching it weeks later.
 *
 * Fixtures live under `apps/scraper/tests/fixtures/<source>/<name>.html|json`.
 * Anonymisation policy (applied at capture time):
 *   - Singapore phone numbers (\d{8})         → "+65 XXXX XXXX"
 *   - Email addresses                         → "redacted@example.com"
 *   - Real organiser / contact-person names   → "[organiser name]"
 *   - Any DOM-only scaffolding (script tags,
 *     inline style/CSS) is stripped if it
 *     pushes the file over ~100 KB
 *
 * When the live page genuinely changes shape, refresh the fixture and
 * update the matching test; don't relax the assertions to make red
 * turn green.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Read a fixture as UTF-8 text. Throws if missing — fixtures are
 * checked-in source-of-truth, never expected to be absent in CI.
 */
export function loadFixture(source: string, name: string): string {
  return readFileSync(join(__dirname, "..", source, name), "utf-8");
}

/**
 * Read a fixture and parse as JSON. Convenience wrapper for API-shaped
 * sources (sistic, eventbrite, …) whose listing fixture is the upstream
 * JSON response.
 */
export function loadJsonFixture<T = unknown>(source: string, name: string): T {
  return JSON.parse(loadFixture(source, name)) as T;
}
