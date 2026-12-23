/**
 * `audit-prices.ts` from the rows it samples to the report it writes and the
 * summary it prints. The database is a fake, every page a stub.
 */
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

const written = vi.hoisted(() => new Map<string, string>());
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs/promises")>()),
  mkdir: async () => undefined,
  writeFile: async (path: string, data: string) => void written.set(String(path), data),
}));

const event = (source: string, slug: string, over: Record<string, unknown> = {}) => ({
  id: `${source}-${slug}`,
  source,
  source_id: slug,
  title: `${source} ${slug}`,
  source_url: `https://${source}.test/${slug}`,
  ticket_url: null,
  price_min: null,
  price_max: null,
  currency: "SGD",
  is_free: false,
  description: null,
  status: "active",
  start_time: "2027-01-10T11:00:00Z",
  ...over,
});

const EVENTS = [
  event("esplanade", "drift", { price_min: 20, price_max: 30 }),
  event("eventbrite", "tiers", { price_min: 25, price_max: 75 }),
  event("eventbrite", "gone", { source_url: "https://eventbrite.test/gone" }),
  event("gbtb", "free-in-db", { is_free: true, price_min: 0, price_max: 0 }),
  event("meetup", "dues", { price_min: 5, price_max: 5 }),
  event("natgallery", "talk", { is_free: true }),
  event("nparks", "walk", { title: "Night | walk" }),
  event("sistic", "from"),
  event("sistic", "past", { start_time: "2026-12-01T11:00:00Z" }),
  event("sistic", "cancelled", { status: "cancelled" }),
  event("sportshub", "match", { price_min: 88, price_max: 88 }),
];

const page = (body: string) => () => new Response(`<html><body>${body}</body></html>`);
const PAGES: Record<string, () => Response> = {
  "https://esplanade.test/drift": page("Price S$40 - S$60"),
  "https://www.eventbriteapi.com/v3/events/tiers/?expand=ticket_classes,ticket_availability": () =>
    Response.json({
      ticket_classes: [{ cost: { value: 2500, currency: "SGD" } }, { cost: { value: 7500 } }],
    }),
  "https://gbtb.test/free-in-db": page("Tickets: $12"),
  "https://meetup.test/dues": page(
    `<script>{"feeSettings":{"amount":"5","currency":"SGD","accepts":"PAYPAL"}}</script>`,
  ),
  "https://natgallery.test/talk": page("Free admission for all"),
  "https://nparks.test/walk": page(
    `<div class="event-card-type-cost"><p><span>$10 | $15</span></p></div>`,
  ),
  "https://sistic.test/from": page("From SGD 38"),
  "https://sportshub.test/match": page("Price S$88. A refundable deposit of S$10 per item."),
};

const out: string[] = [];
let report = "";

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-03T04:00:00Z") });
  vi.stubEnv("EVENTBRITE_API_KEY", "test-key");
  // The shuffle leaves the sample in the order the database gave it.
  vi.spyOn(Math, "random").mockReturnValue(0.999999);
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "https://eventbrite.test/gone") throw new TypeError("fetch failed");
    return PAGES[url]?.() ?? new Response("not found", { status: 404 });
  });
  for (const stream of ["log", "warn", "error"] as const) {
    vi.spyOn(console, stream).mockImplementation((...args) => void out.push(args.join(" ")));
  }
  db.reset({ events: EVENTS });
  db.fault = (request) =>
    // The 7th source of the run, nlb.
    request.n === 7 ? { error: { message: "canceling statement due to timeout" } } : undefined;

  const script = resolve(import.meta.dirname, "../../scripts/audit-prices.ts");
  process.argv[1] = script;
  await import(script);
  await vi.waitFor(() => expect(out.at(-1)).toMatch(/^Price audit/));
  report = [...written.values()][0];
});

afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const section = (heading: string) => report.split(`## ${heading}\n\n`)[1].split("\n\n")[0];

describe("audit-prices", () => {
  it("writes one report, named and headed by the day of the run", () => {
    expect([...written.keys()].map((p) => p.split("/").slice(-3).join("/"))).toEqual([
      "docs/audits/prices-2027-01-03.md",
    ]);
    expect(report).toMatch(/^# Price accuracy audit — 2027-01-03\n/);
  });

  it("counts a verdict for every active upcoming event it sampled", () => {
    expect(section("Summary")).toBe(`\
| Source | Total | MATCH | DB_MISSING | DB_WRONG | IS_FREE_MISMATCH | UNKNOWN | Accuracy |
|---|---:|---:|---:|---:|---:|---:|---:|
| esplanade | 1 | 0 | 0 | 1 | 0 | 0 | 0.0% |
| eventbrite | 2 | 1 | 0 | 0 | 0 | 1 | 100.0% |
| gbtb | 1 | 0 | 0 | 0 | 1 | 0 | 0.0% |
| mandai | 0 | 0 | 0 | 0 | 0 | 0 | n/a |
| meetup | 1 | 1 | 0 | 0 | 0 | 0 | 100.0% |
| natgallery | 1 | 1 | 0 | 0 | 0 | 0 | 100.0% |
| nlb | 0 | 0 | 0 | 0 | 0 | 0 | n/a |
| nparks | 1 | 0 | 1 | 0 | 0 | 0 | 0.0% |
| onepa | 0 | 0 | 0 | 0 | 0 | 0 | n/a |
| sentosa | 0 | 0 | 0 | 0 | 0 | 0 | n/a |
| sistic | 1 | 0 | 1 | 0 | 0 | 0 | 0.0% |
| sportshub | 1 | 1 | 0 | 0 | 0 | 0 | 100.0% |
| visitsg | 0 | 0 | 0 | 0 | 0 | 0 | n/a |`);
  });

  it("lists each disagreement with both prices, what the page said and its address", () => {
    const rows = (source: string) => section(source).split("\n").slice(2);
    expect(rows("esplanade")).toEqual([
      "| DB_WRONG | esplanade drift | 20–30 SGD | false | 40–60 SGD | Context-priced: Price S$40 - S$60 | https://esplanade.test/drift |",
    ]);
    expect(rows("gbtb")).toEqual([
      "| IS_FREE_MISMATCH | gbtb free-in-db | 0 SGD | true | 12 SGD | Body $ (no context match): Tickets: $12 | https://gbtb.test/free-in-db |",
    ]);
    expect(rows("nparks")).toEqual([
      "| DB_MISSING | Night \\| walk | null SGD | false | 10–15 SGD | event-card-type-cost: $10 \\| $15 | https://nparks.test/walk |",
    ]);
    expect(rows("sistic")).toEqual([
      `| DB_MISSING | sistic from | null SGD | false | 38 SGD | "From SGD 38" string | https://sistic.test/from |`,
    ]);
    expect(section("meetup")).toMatch(/^_No DB_MISSING/);
  });

  it("prints the day, a line per source and the takeaways, and reports a failed read", () => {
    expect(out).toContain("[sample] nlb error: canceling statement due to timeout");
    expect(out).toContain("[mandai] no upcoming events to sample");
    expect(out.at(-1)).toBe(`\
Price audit 2027-01-03

Source       Total  MATCH  MISS  WRONG  FREE_MM  UNK  Acc
esplanade        1      0     0      1        0    0  0.0%
eventbrite       2      1     0      0        0    1  100.0%
gbtb             1      0     0      0        1    0  0.0%
mandai           0      0     0      0        0    0  n/a
meetup           1      1     0      0        0    0  100.0%
natgallery       1      1     0      0        0    0  100.0%
nlb              0      0     0      0        0    0  n/a
nparks           1      0     1      0        0    0  0.0%
onepa            0      0     0      0        0    0  n/a
sentosa          0      0     0      0        0    0  n/a
sistic           1      0     1      0        0    0  0.0%
sportshub        1      1     0      0        0    0  100.0%
visitsg          0      0     0      0        0    0  n/a

Takeaways:
  - Healthy sources (>=90% accuracy): eventbrite, meetup, natgallery, sportshub`);
  });
});
