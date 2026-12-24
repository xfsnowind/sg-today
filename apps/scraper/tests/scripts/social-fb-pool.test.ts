import { beforeAll, describe, expect, it, vi } from "vitest";

// #82: social:fb-pool dropped only full / gone / online rows. A sign-up that
// closes before the week's posts reached _pool.txt, the rule dropUnavailable
// applies to RedNote since "Men Don't Get It!" (2026-11-06 batch).
const h = vi.hoisted(() => ({ written: new Map<string, string>() }));

vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  return {
    ...real,
    mkdirSync: vi.fn(),
    writeFileSync: vi.fn((p: string, data: string) => h.written.set(String(p), String(data))),
  };
});

const event = (
  id: string,
  title: string,
  start_time = "2026-12-19T01:00:00Z", // Sat 19 Dec, 9am SGT
  end_time = "2026-12-19T03:00:00Z",
) => ({
  id,
  title,
  description: "",
  start_time,
  end_time,
  category: ["networking"],
  is_free: true,
  price_min: null,
  price_max: null,
  currency: "SGD",
  is_sold_out: false,
  source: "luma",
  source_url: `https://lu.ma/${id}`,
  venue: { name: "Lau Pa Sat", address: "18 Raffles Quay" },
  status: "active",
});

vi.mock("../../src/lib/store/supabase.js", () => {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "select", "eq", "lt", "or", "order"]) chain[m] = () => chain;
  chain.range = async () => ({
    data: [
      event("closed", "Founders Breakfast"),
      event("closes-thu", "Climate Mixer"),
      event("days-before", "Rail Corridor Walk"),
      event("closes-tue", "Tuesday Deadline Talk"),
      // One row for a multi-session programme: its stored start is the first
      // session, weeks before the window.
      event("running", "Mangrove Walks", "2026-11-28T01:00:00Z", "2026-12-27T03:00:00Z"),
    ],
    error: null,
  });
  return { supabase: chain };
});

// The week of Fri 18 Dec: the week lists go up Mon 14 / Tue 15 Dec, the
// weekend lists Wed 16 – Fri 18 Dec.
const CLOSES: Record<string, object> = {
  // Sun 13 Dec 8pm SGT: before every post of the week.
  closed: { closesAt: "2026-12-13T12:00:00Z" },
  // Thu 17 Dec 8pm SGT: open for Wednesday's posts, closed for Friday's.
  "closes-thu": { closesAt: "2026-12-17T12:00:00Z" },
  // 7 days before Sat 19 Dec 9am: Sat 12 Dec, before every post.
  "days-before": { closesDaysBefore: 7 },
  // Tue 15 Dec 8pm SGT: open for Monday's week lists, closed for every weekend list.
  "closes-tue": { closesAt: "2026-12-15T12:00:00Z" },
  // 3 days before a session — which one, the row does not say.
  running: { closesDaysBefore: 3 },
};

vi.mock("../../src/social/availability-io.js", () => ({
  probeAvailability: vi.fn(async (r: { id: string }) => ({
    state: "open",
    reason: "physical or hybrid",
    ...CLOSES[r.id],
  })),
}));

vi.mock("../../src/social/fb-history.js", () => ({ pastWeeks: () => [] }));

const written = (suffix: string) => {
  const key = [...h.written.keys()].find((k) => k.endsWith(`/${suffix}`));
  expect(key, `${suffix} written`).toBeDefined();
  return h.written.get(key!)!;
};
const ids = (name: string) =>
  (JSON.parse(written(`${name}.json`)) as Array<{ id: string }>).map((r) => r.id);

const printed: string[] = [];

beforeAll(async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("offline");
    }),
  );
  vi.spyOn(console, "log").mockImplementation((line: string) => {
    printed.push(...line.split("\n"));
  });
  process.argv = ["node", "social-fb-pool.ts", "--weekend", "2026-12-18"];
  await import("../../scripts/social-fb-pool.js");
  vi.unstubAllGlobals();
});

describe("social:fb-pool: registration that closes before the post", () => {
  it("leaves an event whose sign-up closes before the week's first post out of both pools", () => {
    for (const name of ["_pool", "_pool-week"]) {
      expect(ids(name)).not.toContain("closed");
      expect(ids(name)).not.toContain("days-before");
    }
  });

  it("keeps a sign-up still open on the first post day, and shows when it closes", () => {
    expect(ids("_pool")).toContain("closes-thu");
    expect(ids("_pool-week")).toContain("closes-thu");
    const line = written("_pool.txt")
      .split("\n")
      .find((l) => l.includes("Climate Mixer"));
    expect(line).toContain("sign-up closes Thu 17 Dec 20:00");
  });
});

describe("social:fb-pool: each pool is cut at its own groups' first post", () => {
  it("drops a Tuesday deadline from the weekend pool and keeps it in the week pool", () => {
    expect(ids("_pool")).not.toContain("closes-tue");
    expect(ids("_pool-week")).toContain("closes-tue");
  });
});

describe("social:fb-pool: the printed post dates", () => {
  const linesOf = (group: string) => {
    const i = printed.findIndex((l) => l.includes(group));
    return printed.slice(i, i + 2).map((l) => l.trim());
  };
  const utm = "utm_source=facebook&utm_medium=group";

  it("names a group's list, its day and hour, and the link to paste", () => {
    expect(linesOf("Sengkang & Punggol Neighbours")).toEqual([
      "3 Sengkang & Punggol Neighbours [week list]: 2026-12-15, 10am (group's best: 8–9am)",
      `link: https://sgtoday.sg/events/week?${utm}&utm_campaign=sk-pg-neighbours&utm_content=2026-12-w3`,
    ]);
    expect(linesOf("Great Activities For Kids")).toEqual([
      "5 Great Activities For Kids in Singapore [weekend list]: 2026-12-17, 5pm (group's best: 8–9pm)",
      `link: https://sgtoday.sg/events/weekend/family?${utm}&utm_campaign=kiddygreat&utm_content=2026-12-w3`,
    ]);
  });
});

describe("social:fb-pool: a running programme", () => {
  it("is kept when its sign-up closes N days before a session, since the row does not say which", () => {
    expect(ids("_pool")).toContain("running");
    expect(ids("_pool-week")).toContain("running");
    const line = written("_pool.txt")
      .split("\n")
      .find((l) => l.includes("Mangrove Walks"));
    expect(line).not.toContain("sign-up closes");
  });
});
