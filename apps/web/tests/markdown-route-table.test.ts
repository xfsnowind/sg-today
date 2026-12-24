// @vitest-environment node
/**
 * The middleware decides which paths have a markdown twin, `/api/md` renders
 * them, and its 404 lists them. All three must know the same paths: one that
 * only the middleware knows is rewritten and then answered with a 404.
 */
import { NextRequest, NextResponse } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/md/[[...path]]/route";
import { middleware } from "@/middleware";

const none = { data: [], dbMatchCount: 0, hasMore: false };
vi.mock("@sg-today/supabase-client", () => ({
  getEvents: vi.fn(async () => none),
  getConcerts: vi.fn(async () => none),
}));
const { broken } = vi.hoisted(() => ({ broken: { static: false } }));
vi.mock("@/lib/markdown/static", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/markdown/static")>();
  const page = (render: () => string) => () => {
    if (broken.static) throw new Error("our own mistake");
    return render();
  };
  return {
    renderAboutMarkdown: page(actual.renderAboutMarkdown),
    renderFaqMarkdown: page(actual.renderFaqMarkdown),
    renderContactMarkdown: page(actual.renderContactMarkdown),
    renderPrivacyMarkdown: page(actual.renderPrivacyMarkdown),
  };
});
vi.mock("@/lib/supabase-server", () => ({ getServerSupabase: () => ({}) }));
vi.mock("@/i18n/navigation", () => ({ Link: "a" }));
// It does not load outside Next. It handles every path that is not rewritten.
vi.mock("next-intl/middleware", () => ({ default: () => () => NextResponse.next() }));

const SITE = "https://sgtoday.sg";
const DATES = ["today", "tomorrow", "weekend", "week", "next-week"];
const CATEGORIES = ["music", "arts", "food", "sports", "family", "workshops", "tech", "others"];

const WITH_TWIN = [
  "/",
  "/about",
  "/faq",
  "/contact",
  "/privacy",
  "/exhibitions",
  "/concerts",
  ...DATES.map((date) => `/events/${date}`),
  ...DATES.flatMap((date) => CATEGORIES.map((category) => `/events/${date}/${category}`)),
];
const WITHOUT_TWIN = [
  "/events",
  "/events/yesterday",
  "/events/today/bogus",
  "/events/today/music/more",
  "/events//today",
  "/about/team",
  "/concerts/today",
  "/feedback",
  "/zh/about",
];

/** Where the middleware sends an assistant that asks for markdown. */
function rewrite(path: string): string | null {
  const request = new NextRequest(`${SITE}${path}`, { headers: { accept: "text/markdown" } });
  const target = middleware(request).headers.get("x-middleware-rewrite");
  const pathname = target && new URL(target).pathname;
  return pathname?.startsWith("/api/md") ? pathname : null;
}

const segments = (path: string) => path.split("/").filter(Boolean);
const open = (path?: string[]) =>
  GET(new Request(`${SITE}/api/md`), { params: Promise.resolve({ path }) });

describe("the paths with a markdown twin", () => {
  it.each(WITH_TWIN)("%s is rewritten and rendered", async (path) => {
    expect(rewrite(path)).toBe(path === "/" ? "/api/md" : `/api/md${path}`);
    if (path !== "/") expect(rewrite(`${path}/`)).not.toBeNull();

    const response = await open(path === "/" ? undefined : segments(path));
    expect(response.status).toBe(200);
    expect(await response.text()).toMatch(/^# (?!Not found)/);
  });

  it.each(WITHOUT_TWIN)("%s stays HTML, and /api/md answers 404 for it", async (path) => {
    expect(rewrite(path)).toBeNull();
    expect((await open(path.split("/").slice(1))).status).toBe(404);
  });

  // A 503 says that the event list could not be read. These four read nothing.
  it.each(["about", "faq", "contact", "privacy"])(
    "/%s does not blame a failed read for an error of its own",
    async (page) => {
      broken.static = true;
      try {
        await expect(open([page])).rejects.toThrow("our own mistake");
      } finally {
        broken.static = false;
      }
    },
  );

  it("answers 404 for a slash inside one segment", async () => {
    expect((await open(["events/today"])).status).toBe(404);
  });

  it("lists every twin in the 404", async () => {
    const response = await open(["nope", "at", "all"]);
    expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(await response.text()).toBe(`# Not found

The path \`/nope/at/all\` doesn't have a markdown view. The HTML site is the source of truth — try [https://sgtoday.sg](https://sgtoday.sg) or one of the canonical pages:

- [/](https://sgtoday.sg/) — today's events
- [/about](https://sgtoday.sg/about)
- [/faq](https://sgtoday.sg/faq)
- [/contact](https://sgtoday.sg/contact)
- [/privacy](https://sgtoday.sg/privacy)
- [/exhibitions](https://sgtoday.sg/exhibitions)
- [/concerts](https://sgtoday.sg/concerts)
- [/events/today](https://sgtoday.sg/events/today)
- [/events/{date}/{category}](https://sgtoday.sg/events/today/music) — date ∈ today / tomorrow / weekend / week / next-week, category ∈ music / arts / food / sports / family / workshops / tech / others
`);
  });
});
