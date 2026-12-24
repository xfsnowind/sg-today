/**
 * The four SEO surfaces a list route must appear on (#60 Task 7 Step 6).
 *
 * This repo's definition of "a list route is shipped" is all four: sitemap,
 * markdown content negotiation, llms.txt, and the header nav. /exhibitions has
 * all four; a new route with three of them is discoverable by users and
 * invisible to one class of crawler, which is the kind of gap nobody notices
 * because nothing fails.
 */
import { describe, it, expect, vi } from "vitest";
import { isMarkdownSupportedPath } from "@/lib/markdown/paths";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake");
  return fakeSupabase();
});
vi.mock("@/lib/supabase-server", () => ({ getServerSupabase: () => db.client }));

describe("/concerts SEO surfaces", () => {
  it("supports markdown content negotiation", () => {
    // Locale prefixes are stripped upstream in middleware, so this function
    // only ever sees the unprefixed path — same contract every other entry in
    // STATIC_PAGES relies on.
    expect(isMarkdownSupportedPath("/concerts")).toBe(true);
    expect(isMarkdownSupportedPath("/concerts/")).toBe(true);
  });

  it("appears in the sitemap for both locales with alternates", async () => {
    const { default: sitemap } = await import("@/app/sitemap");
    const en = "https://sgtoday.sg/concerts";
    const zh = "https://sgtoday.sg/zh/concerts";
    const alternates = { languages: { en, "zh-Hans": zh, "x-default": en } };
    const entries = (await sitemap()).filter((e) => e.url.endsWith("/concerts"));
    expect(entries).toEqual([
      expect.objectContaining({ url: en, alternates }),
      expect.objectContaining({ url: zh, alternates }),
    ]);
  });

  it("is listed in llms.txt", async () => {
    const { GET } = await import("@/app/llms.txt/route");
    const body = await (await GET()).text();
    expect(body).toContain(": https://sgtoday.sg/concerts\n");
  });
});
