/**
 * `social:phase-a` and `social:select` each run the same selection inline:
 * queryEvents at 3x the target, availability, the RedNote Saturday slot
 * cutoff, narrowCandidates, the price_fact / venue_zh facts and the variety
 * plan (SOC-04, OPS-04). The copies drifted once already (8a4a3402). Both
 * scripts run here on one fixture, and their `/tmp/{platform}-{theme}.json`
 * payloads must be the same list.
 *
 * Nothing leaves the process: Supabase is the shared PostgREST fake, the
 * availability probes hit a stubbed fetch, and every file write is captured
 * in memory. Reads under output/social and /tmp see an empty disk, so neither
 * run sees the other's placeholder or the real posts.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ writes: [] as Array<[string, string]> }));

vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  const hidden = (p: unknown) => /output[/\\]social|^\/tmp\//.test(String(p));
  const missing = (p: unknown) =>
    Object.assign(new Error(`ENOENT: ${String(p)}`), { code: "ENOENT" });
  const fs = {
    ...real,
    existsSync: (p: string) => !hidden(p) && real.existsSync(p),
    readdirSync: ((p: string, o?: never) => {
      if (hidden(p)) throw missing(p);
      return real.readdirSync(p, o);
    }) as typeof real.readdirSync,
    readFileSync: ((p: string, o?: never) => {
      if (hidden(p)) throw missing(p);
      return real.readFileSync(p, o);
    }) as typeof real.readFileSync,
    writeFileSync: (p: string, data: string) => void h.writes.push([String(p), String(data)]),
    mkdirSync: () => undefined,
  };
  return { ...fs, default: fs };
});
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const refuse = (p: unknown) => {
    throw new Error(`selection test: unexpected write to ${String(p)}`);
  };
  const fs = { ...real, writeFile: refuse, mkdir: refuse, rm: refuse };
  return { ...fs, default: fs };
});

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

// The RedNote weekend-essentials post of the batch anchored on Sun 10 Jan
// goes out Sat 16 Jan 09:00 SGT and covers Sat-Sun.
const ANCHOR = "2027-01-10";
const PUB = "2027-01-16";
const TODAY = Date.parse("2027-01-08T12:00:00+08:00");
const TMP = "/tmp/rednote-weekend-essentials.json";

let n = 0;
/** An active event; `sgt` is its SGT wall-clock start. */
function event(title: string, source: string, sgt: string, over: Record<string, unknown> = {}) {
  n += 1;
  const start = new Date(`${sgt}:00+08:00`);
  return {
    id: `ev-${n}`,
    title,
    description: `${title}: an afternoon out in Singapore with friends and family.`,
    start_time: start.toISOString(),
    end_time: new Date(start.getTime() + 2 * 3_600_000).toISOString(),
    category: ["arts"],
    is_free: true,
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_sold_out: false,
    status: "active",
    source,
    source_url: `https://example.sg/${source}/${n}`,
    image_url: `https://img.example.sg/${n}.jpg`,
    venue: { name: "Esplanade", address: "1 Esplanade Dr, Singapore 038981" },
    ...over,
  };
}

const paid = (min: number) => ({ is_free: false, price_min: min, price_max: min });

const IN_WINDOW = [
  event("Gardens Light Trail at Night", "gbtb", "2027-01-16T19:00"),
  event("Esplanade Jazz on the Waterfront", "esplanade", "2027-01-16T20:00"),
  event("Chinatown Heritage Walking Tour", "stb", "2027-01-17T10:30", paid(25)),
  event("Stand-up Comedy Night at the Merry Lion", "sistic", "2027-01-16T21:00", paid(30)),
  event("Peranakan Museum Exhibition Late", "stb", "2027-01-16T18:00", paid(12)),
  event("Pottery Wheel Taster Class", "esplanade", "2027-01-16T14:00", paid(45)),
  event("Sentosa Beach Sunset Yoga", "sentosa", "2027-01-17T18:00"),
  event("Night Safari Creatures of the Night Show", "mandai", "2027-01-16T19:30", paid(55)),
  event("Hawker Food Trail in Tiong Bahru", "stb", "2027-01-17T11:00", paid(20)),
  event("Marina Bay Symphony Concert Under the Stars", "esplanade", "2027-01-17T19:30"),
  // Its hour is unknown: stored at SGT midnight.
  event("Kallang Wave Family Carnival", "thekallang", "2027-01-16T00:00"),
  event("Sports Hub Community Fun Run", "sportshub", "2027-01-17T07:00"),
  event("Fort Canning Outdoor Film Screening", "stb", "2027-01-16T20:00"),
  event("Bird Watching Walk at Sungei Buloh", "stb", "2027-01-17T08:00"),
  event("Watercolour Painting by the River", "esplanade", "2027-01-17T15:00", paid(35)),
  event("Tai Chi in the Park at Bishan", "onepa", "2027-01-17T08:30"),
  event("Board Game Afternoon for Everyone", "onepa", "2027-01-16T15:00"),
  event("Lion Dance Parade at Bugis", "stb", "2027-01-17T16:00"),
];
// Each of these is one reason an event never reaches the post.
const STARTS_BEFORE_SLOT = event("Sunrise Kayak at Pasir Ris", "stb", "2027-01-16T07:30");
const GONE = event("Ceramics Open Studio Saturday", "luma", "2027-01-16T13:00");
const AFTER_WINDOW = event("Monday Lunchtime Concert", "esplanade", "2027-01-18T12:30");
const BEFORE_WINDOW = event("Friday Night Harbour Cruise", "stb", "2027-01-15T20:00");
const CANCELLED = event("Clarke Quay River Cruise", "stb", "2027-01-16T18:30", {
  status: "cancelled",
});
const LEFT_OUT = [STARTS_BEFORE_SLOT, GONE, AFTER_WINDOW, BEFORE_WINDOW, CANCELLED];

/** Every source page answers 200, except the luma event that was taken down. */
async function page(url: unknown) {
  if (String(url) === GONE.source_url) {
    return new Response("<title>Page Not Found · Luma</title>", { status: 404 });
  }
  return new Response("<html><body>Open for booking</body></html>", { status: 200 });
}

type Payload = {
  events: Array<{
    source_url: string;
    title: string;
    time: string;
    price_fact: { kind: string; text: string };
  }>;
  dateRange: string;
  releaseDate: string;
  cover_template: string;
  variety: unknown;
};
const payloads = () =>
  h.writes.filter(([p]) => p === TMP).map(([, data]) => JSON.parse(data) as Payload);

const argv = process.argv;
const run = (script: string, args: string[]) => {
  process.argv = ["node", script, ...args];
};

beforeAll(async () => {
  vi.useFakeTimers({ now: TODAY, toFake: ["Date"] });
  vi.stubGlobal("fetch", vi.fn(page));
  vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`process.exit(${code})`);
  });
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  db.reset({ events: [...IN_WINDOW, ...LEFT_OUT] });

  run("social-phase-a.ts", [
    "--date",
    ANCHOR,
    "--themes",
    "weekend-essentials",
    "--platform",
    "rednote",
  ]);
  await import("../../scripts/social-phase-a.js");
  // Phase A's main() is not awaited at the top level: wait for its last line.
  await vi.waitFor(() => expect(log.mock.calls.flat().join("\n")).toContain("✓ Phase A complete"), {
    timeout: 15_000,
  });

  run("social-select.ts", [
    "--date",
    PUB,
    "--platform",
    "rednote",
    "--theme",
    "weekend-essentials",
  ]);
  await import("../../scripts/social-select.js");
}, 60_000);

afterAll(() => {
  process.argv = argv;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("social:phase-a and social:select on one fixture", () => {
  it("write the same /tmp list for the same post", () => {
    const [phaseA, select] = payloads();
    expect(payloads()).toHaveLength(2);
    expect(select).toEqual(phaseA);
  });

  it("pick the RedNote target from the weekend's available events", () => {
    const [list] = payloads();
    expect(list.releaseDate).toBe(PUB);
    expect(list.events).toHaveLength(17);
    const urls = list.events.map((e) => e.source_url);
    expect(new Set(urls).size).toBe(17);
    for (const e of urls) expect(IN_WINDOW.map((x) => x.source_url)).toContain(e);
    for (const e of LEFT_OUT) expect(urls).not.toContain(e.source_url);
  });

  it("carry the authoritative price on every pick", () => {
    const [list] = payloads();
    const byTitle = new Map(list.events.map((e) => [e.title, e.price_fact]));
    // A RedNote slide prints the text as it is, so it is in Chinese.
    expect(byTitle.get("Esplanade Jazz on the Waterfront")).toEqual({ kind: "free", text: "免费" });
    expect(byTitle.get("Chinatown Heritage Walking Tour")?.kind).toBe("paid");
  });

  it("tell a RedNote designer in Chinese that a listing has no clock time", () => {
    const [list] = payloads();
    const timeOf = (title: string) => list.events.find((e) => e.title === title)?.time;
    expect(timeOf("Kallang Wave Family Carnival")).toBe("Sat, 时间见官网");
    expect(timeOf("Esplanade Jazz on the Waterfront")).toBe("Sat, 8:00 pm");
  });

  it("each leave a placeholder post.json for the next post's dedup", () => {
    const placeholders = h.writes.filter(([p]) =>
      p.endsWith(`output/social/${PUB}/rednote/weekend-essentials/post.json`),
    );
    expect(placeholders).toHaveLength(2);
    for (const [, data] of placeholders) {
      const post = JSON.parse(data);
      expect(post._placeholder).toBe(true);
      expect(post.events.map((e: { source_url: string }) => e.source_url)).toEqual(
        payloads()[0].events.map((e) => e.source_url),
      );
    }
  });
});
