// @vitest-environment node
import React from "react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { inspect } from "node:util";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A page that is rendered once, in the deploy's build, and served until the
 * next one. A failed read there used to pass as "no events" on the 86 date and
 * category pages that `scripts/check-prerender.mjs` does not look at (#567), so
 * `build:cf` asks for the failure instead of the empty page.
 *
 * Only the network is faked: which reads a page makes is up to the page.
 */
vi.mock("next-intl/server", () => import("./helpers/intl").then((m) => m.nextIntlServer()));
// Async server components, which renderToStaticMarkup cannot wait for.
vi.mock("@/components/browse-all-nav", () => ({ BrowseAllNav: () => null }));
vi.mock("@/components/related-links", () => ({ RelatedLinks: () => null }));
vi.mock("@/app/[locale]/home-client", () => ({ default: () => null }));
vi.mock("@/app/[locale]/concerts/concerts-client", () => ({ ConcertsClient: () => null }));
vi.mock("@/app/[locale]/exhibitions/exhibitions-client", () => ({ ExhibitionsClient: () => null }));

import Home from "@/app/[locale]/page";
import ConcertsPage from "@/app/[locale]/concerts/page";
import ExhibitionsPage from "@/app/[locale]/exhibitions/page";
import DatePage from "@/app/[locale]/events/[date]/page";
import DateCategoryPage from "@/app/[locale]/events/[date]/[category]/page";

const at = <T extends object>(params: T) => ({ params: Promise.resolve(params) });
const locale = "zh" as const;
const openDatePage = () => DatePage(at({ locale, date: "weekend" }));
const PAGES = [
  { route: "/", open: () => Home(at({ locale })) },
  { route: "/concerts", open: () => ConcertsPage(at({ locale })) },
  { route: "/exhibitions", open: () => ExhibitionsPage(at({ locale })) },
  { route: "/events/{date}", open: openDatePage },
  {
    route: "/events/{date}/{category}",
    open: () => DateCategoryPage(at({ locale, date: "next-week", category: "others" })),
  },
];

const noRows = () => new Response("[]", { headers: { "content-range": "*/0" } });
const timedOut = () =>
  Response.json(
    { code: "57014", message: "canceling statement due to statement timeout" },
    { status: 500 },
  );

/** What the database answers the nth read of a page with. */
let answer: (nth: number) => Response;
/** The table of every read, in order. */
let reads: string[];

beforeEach(() => {
  answer = noRows;
  reads = [];
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://db.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.stubGlobal("fetch", async (url: string) =>
    answer(reads.push(new URL(url).pathname.split("/").at(-1)!)),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const inTheDeployBuild = () => vi.stubEnv("PRERENDER_READS_MUST_SUCCEED", "1");

/** Only the "Updated NN min ago" of the home page: it goes, and the events stay. */
const TIME_OF_LAST_SCRAPE = "scraper_runs";

describe.each(PAGES)("$route", ({ open }) => {
  it("stops the deploy build, whichever of its reads of events fails", async () => {
    inTheDeployBuild();
    await open();
    const all = reads;
    expect(all).toContain("events");
    for (const [i, table] of all.entries()) {
      if (table === TIME_OF_LAST_SCRAPE) continue;
      reads = [];
      answer = (nth) => (nth === i + 1 ? timedOut() : noRows());
      await expect(open(), `read ${i + 1} of ${all.length}, ${table}`).rejects.toThrow(
        "57014 canceling statement due to statement timeout",
      );
    }
  });

  it("is built when it has no events", async () => {
    inTheDeployBuild();
    expect(renderToStaticMarkup(await open())).toContain('"numberOfItems":0,');
  });

  it("stays an empty page in every other build and in dev", async () => {
    answer = timedOut;
    expect(renderToStaticMarkup(await open())).toContain('"numberOfItems":0,');
  });
});

it("builds the home page when only the time of the last scrape cannot be read", async () => {
  inTheDeployBuild();
  answer = (nth) => (reads[nth - 1] === TIME_OF_LAST_SCRAPE ? timedOut() : noRows());
  await expect(PAGES[0].open()).resolves.toBeTruthy();
  expect(reads).toContain(TIME_OF_LAST_SCRAPE);
});

// The log of a deploy is public, and what a driver adds to an error names hosts.
describe("what the build log says of the failure", () => {
  const failure = async (answered: () => Response) => {
    inTheDeployBuild();
    answer = answered;
    return inspect(await openDatePage().catch((error: unknown) => error));
  };

  it("has the text of a request that got no answer, without the address", async () => {
    const log = await failure(() => {
      throw new TypeError("fetch failed", {
        cause: Object.assign(new Error("connect ECONNREFUSED 10.1.2.3:5432"), {
          code: "ECONNREFUSED",
        }),
      });
    });
    expect(log).toContain("fetch failed");
    expect(log).not.toContain("10.1.2.3");
  });

  it("says so when the answer has no text", async () => {
    expect(await failure(() => new Response("", { status: 502 }))).toContain("no error text");
  });

  it("cuts an error page short", async () => {
    const page = `<!DOCTYPE html>${"<p>gateway</p>".repeat(500)}<p>Your IP: 10.1.2.3</p>`;
    const log = await failure(() => new Response(page, { status: 520 }));
    expect(log).toContain("<!DOCTYPE html>");
    expect(log).not.toContain("10.1.2.3");
  });
});

it("is what `build:cf`, the build that is deployed, asks for", () => {
  const { scripts } = JSON.parse(
    readFileSync(path.resolve(__dirname, "../package.json"), "utf8"),
  ) as { scripts: Record<string, string> };
  expect(scripts["build:cf"]).toContain("PRERENDER_READS_MUST_SUCCEED=1 pnpm exec vercel build");
});
