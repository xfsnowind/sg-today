/**
 * No-data gate (E2E-01). Runs before `desktop` and `mobile`, which depend on
 * it, so a failure here fails the whole run instead of letting it go green.
 *
 * Without it the suite could pass against an empty page. A dev server with no
 * NEXT_PUBLIC_SUPABASE_* renders the same empty state as a database that
 * returned nothing (`lib/root-env.ts` has the 2026-09-05 measurement), and many
 * steps used to return early on an empty page and still count as passed.
 * With this gate green, a step can treat missing cards as a failure, and a
 * `test.skip` means a data shape the live data lacks, not an empty database.
 *
 * Reads the server HTML with plain requests. It drops `<script>` blocks first,
 * because the RSC payload carries every message string, the empty-state copy
 * included, even when the page shows data.
 */
import { test, expect, type APIRequestContext } from "@playwright/test";

async function heroHeading(request: APIRequestContext, path: string): Promise<string> {
  const res = await request.get(path);
  expect(res.status(), `GET ${path}`).toBe(200);
  const html = (await res.text()).replace(/<script[\s\S]*?<\/script>/g, "");
  const h1 = html.match(/<h1[\s\S]*?<\/h1>/)?.[0] ?? "";
  return h1
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

const NO_DATA =
  "the server rendered its empty state. Either the dev server has no " +
  "NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY (root .env, see " +
  "docs/deployment-and-ops.md §4) or the database returned nothing";

// Both pages print their count inside the H1 only when it is above zero, and
// print the empty-state line instead when it is zero.
for (const { path, stat } of [
  { path: "/", stat: /(\d+) events?\b/ },
  { path: "/exhibitions", stat: /(\d+) ongoing\b/ },
]) {
  test(`${path} renders data`, async ({ request }) => {
    const h1 = await heroHeading(request, path);
    const count = Number(h1.match(stat)?.[1] ?? 0);
    expect(count, `${path} H1 is "${h1}": ${NO_DATA}`).toBeGreaterThan(0);
  });
}
