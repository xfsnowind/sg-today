import type { Event } from "@sg-today/types";

/**
 * A made-up fortnight for selection-golden.test.ts: one kind of event per rule
 * that decides whether, or how high, an event is picked. The id of a kind names
 * its rule, so a golden file says why an event is missing.
 *
 * Every kind plays four times: once on a weekday evening of the first week,
 * Friday night, Saturday, and once in the second week. That puts each rule in
 * front of every theme's window.
 */

interface Page {
  status?: number;
  html?: string;
  /** Where the request ended up, when the page redirects. */
  url?: string;
}

interface Kind {
  source: string;
  category: string[];
  /** `*` stands for a word unique to the occurrence, so that repeats stay separate activities. */
  title: string;
  over: Partial<Event> & { venueName?: string };
  /** What the source page answers. Default: 200 with an empty body. */
  page: Page;
}

type Over = Kind["over"];

const kind = (
  source: string,
  category: string,
  title: string,
  over: Over = {},
  page: Page = {},
): Kind => ({ source, category: category.split(" "), title, over, page });

const free = { is_free: true };
const paid = (min: number, max = min, currency = "SGD") => ({
  is_free: false,
  price_min: min,
  price_max: max,
  currency,
});
const says = (description: string) => ({ ...free, description });

const nlb = (title: string, html: string, status = 200) =>
  kind("nlb", "family", title, free, { html, status });
const readers = (...a: string[]) => a.map((x) => `audience%5B%5D=1">${x}</a>`).join("");

const eventbrite = (title: string, html: string, category = "tech", state = "on_sale") =>
  kind("eventbrite", category, title, free, {
    html: `"salesStatus":{"salesStatus":"${state}"} ${html}`,
  });

const nparks = (title: string, page: Page, over: Over = {}) =>
  kind("nparks", "nature", title, { ...free, ...over }, page);

const meetup = (title: string, html: string, status = 200, over: Over = {}) =>
  kind("meetup", "tech", title, { ...free, ...over }, { html, status });

const luma = (title: string, copy: string) =>
  kind("luma", "tech", title, free, {
    html: `"registration_availability":"open" "startDate":"2026-03-07T10:00" ${copy}`,
  });

const sistic = (title: string, genre: string, detail: object = {}, over: Over = {}) =>
  kind(
    "sistic",
    "music",
    title,
    { ...paid(48), ...over },
    {
      html: JSON.stringify({ data: [1], tabs: [], primary_genre: genre, ...detail }),
    },
  );
const tab = (description: string) => ({ tabs: [{ description }] });
const salesUntil = (day: string) =>
  tab(`<p>Start Sales Date<br/>All: x</p><p>1 Jan 2026, 10am - ${day}, 11.59pm</p>`);

export const KINDS: Record<string, Kind> = {
  // Score: price, venue, free, audience and title signals.
  "free-plain": kind("esplanade", "arts", "* Heritage Corner", free),
  "free-landmark": kind("esplanade", "arts", "* Portrait Room", {
    ...free,
    venueName: "National Gallery Singapore",
  }),
  "paid-95-landmark": kind("gbtb", "attractions", "* Orchid Extravaganza", {
    ...paid(95, 120),
    venueName: "Gardens by the Bay",
  }),
  "paid-35": kind("gbtb", "attractions", "* Dome Lights", paid(35)),
  "paid-10": kind("onepa", "lifestyle", "* Baking Basics", {
    ...paid(10.5),
    description: "Bake at home (Bedok CC)",
  }),
  "price-unknown": kind("visitsg", "lifestyle", "* Pop-up Row"),
  cjk: kind("onepa", "arts", "中秋灯会 *", free),
  kpop: kind("visitsg", "music", "BLACKPINK World Tour *", paid(188)),
  "night-out": kind("visitsg", "nightlife", "* Rooftop Party", paid(40)),
  "music-gig": kind("esplanade", "music", "* Harbour Concert", paid(60)),
  "music-routine": kind("esplanade", "music", "* Community Band", free),
  entity: kind("mandai", "family attractions", "* &amp; Friends&rsquo; Safari", {
    ...paid(25),
    description: "Meet the keepers &amp; feed them",
  }),
  "kids-play": kind("mandai", "family", "* Bubble Show", paid(20)),
  "tech-usd": {
    ...eventbrite("* Robotics Expo", ""),
    over: paid(9, 53, "USD"),
  },

  // Dropped by queryEvents.
  "x-cancelled-row": kind("esplanade", "arts", "* Withdrawn Recital", { status: "cancelled" }),
  "x-sold-out": kind("esplanade", "arts", "* Packed House", { is_sold_out: true }),
  "x-no-image": kind("esplanade", "arts", "* Blank Poster", { image_url: null }),
  "x-family-adult": kind(
    "onepa",
    "family",
    "* Improv Lab",
    says("Suitable for participants 17 years and above"),
  ),
  "x-family-office": kind("onepa", "family", "* Family Office Forum", free),

  // Dropped by narrowCandidates.
  "x-cancelled-title": kind("esplanade", "arts", "[CANCELLED] * Ballet"),
  "x-cancelled-text": kind(
    "onepa",
    "family",
    "* Puppet Hour",
    says("Please note that this programme is cancelled."),
  ),
  "x-networking": kind("onepa", "tech", "* Networking Meeting", free),
  "x-online-title": kind("onepa", "tech", "* Cloud Masterclass (Online)", free),
  "x-online-text": kind("onepa", "tech", "* Data Primer", says("Join us on Zoom")),
  "x-learn-language": kind("onepa", "lifestyle", "Learn Mandarin *", free),
  "x-sales-pitch": kind("onepa", "tech", "* REITs Passive Income", free),
  "x-short-title": kind("onepa", "arts", "What", free),
  "x-overseas": kind("visitsg", "music", "* Arena Show", {
    ...paid(150),
    venueName: "Zepp Yokohama",
  }),
  "x-same-activity": kind("onepa", "family", "Kampong Kite Making (Session 1)", free),
  // Three of one cluster in every window: the cap is 2, then backfill.
  "cluster-a": kind("onepa", "family", "* Pottery Wheel", free),
  "cluster-b": kind("onepa", "family", "* Watercolour", free),
  "cluster-c": kind("onepa", "family", "* Knitting Circle", free),

  // The source page decides.
  "nlb-open-kids": nlb("* Dinosaur Night", readers("Children (4-6 yo)", "Parents")),
  "nlb-open-adults": nlb("* Memoir Desk", readers("Adults")),
  "nlb-full": nlb("* Lantern Lab", "There are no seats available"),
  "nlb-closed": nlb("* Origami Lab", "Registration has closed"),
  "nlb-cancelled": nlb("* Rhyme Lab", "This programme has been cancelled"),
  "nlb-deleted": nlb("* Atlas Lab", "Event not found.", 400),
  "nlb-whoops": nlb(
    "* Fossil Lab",
    "<title>Whoops! - LibCal</title> The page you are trying to access does not exist",
  ),
  "nlb-unread": nlb("* Comet Lab", "", 503),
  "eb-sold-out": eventbrite("* Drone Clinic", "", "tech", "sold_out"),
  "eb-online": eventbrite("* Chip Clinic", '"isOnline":true'),
  "eb-age-18": eventbrite("* Trivia Pot", '"ageRestriction":"18+"', "family"),
  "eb-sales-ended": eventbrite("* Laser Clinic", '"availabilityEnds":"2026-03-04T00:00:00+08:00"'),
  "eb-unread": kind("eventbrite", "tech", "* Print Clinic", free),
  "nparks-open": {
    ...nparks("* Mangrove Dawn", { html: "/a/b/dawn-hero.jpg" }),
    category: ["nature", "family"],
    over: { ...free, image_url: "https://www.nparks.gov.sg/a/b/dawn-card.jpg" },
  },
  "nparks-moved": nparks("* Fern Dawn", { url: "https://www.nparks.gov.sg/page-not-found" }),
  "nparks-full": nparks("* Moss Dawn", { html: "This event is full" }),
  "nparks-form-date": nparks("* Vine Dawn", {
    html: "complete this registration form by 5 March 2026",
  }),
  "nparks-days-before": nparks("* Palm Dawn", {
    html: "Registration will close 3 days before the event",
  }),
  "meetup-open": meetup("* Rust Guild", '"rsvpCloseTime":"2026-03-20T10:00:00+08:00"', 200, {
    image_url: "https://secure.meetupstatic.com/photos/event/1/2/3/4/600_123456789.jpeg",
  }),
  "meetup-deleted": meetup("* Zig Guild", '"page":"/404"', 404),
  "meetup-overseas": meetup(
    "* Lua Guild",
    '"@type":"Place","name":"Makati Hub","address":{"@type":"PostalAddress","addressCountry":"ph"',
  ),
  "meetup-waitlist": meetup(
    "* Elm Guild",
    '"waitingCount":{"__typename":"RsvpConnection","totalCount":3}',
  ),
  "luma-open": luma("* Agents Forum", ""),
  "luma-deadline": luma("* Sensor Forum", "Sign-up deadline: March 3"),
  "luma-members": luma("* Policy Forum", "[Closed event]"),
  "luma-deleted": kind("luma", "tech", "* Ghost Forum", free, {
    status: 404,
    html: "Page Not Found · Luma",
  }),
  "ng-families": kind("natgallery", "arts family", "* Clay Wing", free, {
    html: "<b>Suitable For:</b> Families<",
  }),
  "ng-adults": kind("natgallery", "arts family", "* Ink Wing", free, {
    html: "<b>Suitable For:</b> Adults<",
  }),
  "ng-abroad": kind("natgallery", "arts", "* Silk Wing", free, {
    html: '"location":{"@type":"Place","name":"Shanghai Art Museum"',
  }),
  "sistic-concert": sistic("* Quartet", "Concert", salesUntil("30 Mar 2026"), {
    ...paid(88),
    venueName: "Victoria Theatre",
  }),
  "sistic-sales-end": sistic("* Sextet", "Concert", salesUntil("3 Mar 2026")),
  "sistic-sold-out": sistic("* Octet", "Concert", { soldout_status: 1 }),
  "sistic-gone": kind("sistic", "music", "* Nonet", paid(48), { html: '{"data":[],"header":[]}' }),
  "sistic-age-12": {
    ...sistic("* Choir", "Concert", tab("children below the age of 12 shall not be admitted")),
    category: ["music", "family"],
  },

  // Dropped by the live-music genre rules.
  "genre-theatre": sistic("* Tragedy", "Theatre", {}, paid(70)),
  "genre-comedy-title": kind("visitsg", "music", "* Stand-up Hour", paid(45)),
  "genre-coding-jam": kind("visitsg", "music", "* Vibe Coders Jam", free),
  "genre-baby": kind("esplanade", "music family", "[Early READ] * Sing-Along", free),
};

const TAGS = [
  "Amber",
  "Birch",
  "Cedar",
  "Dahlia",
  "Elder",
  "Fennel",
  "Ginger",
  "Hazel",
  "Indigo",
  "Juniper",
  "Kale",
  "Lotus",
  "Maple",
  "Nutmeg",
];
const DAY_HOURS = ["00:00", "07:30", "09:30", "10:00", "14:00", "19:00"];
const NIGHT_HOURS = ["17:00", "19:30", "21:00"];

function row(
  id: string,
  day: string,
  clock: string,
  n: number,
  tag: string,
  over: Partial<Event> = {},
): Event {
  const k = KINDS[id];
  const { venueName, ...rest } = k.over;
  const slug = `${id}-${day.slice(5)}`;
  return {
    id: `${id}@${day.slice(8)}`,
    title: k.title.replace("*", tag),
    description: null,
    start_time: new Date(`${day}T${clock}:00+08:00`).toISOString(),
    end_time: null,
    category: k.category,
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: false,
    is_sold_out: false,
    on_sale_at: null,
    image_url: `https://img.test/${slug}.jpg`,
    source: k.source,
    source_id: String(n),
    source_url:
      k.source === "sistic"
        ? `https://www.sistic.com.sg/events/${slug}`
        : `https://${k.source}.test/events/${slug}?utm_source=sgtoday`,
    status: "active",
    venue: venueName ? { id: "v", name: venueName } : null,
    ...rest,
    ...over,
  } as Event;
}

const march = (d: number) => `2026-03-${String(d).padStart(2, "0")}`;

/** Concerts months out: live-music admits one when its TICKETS are the news. */
function monthsOut(): Event[] {
  const show = (
    id: string,
    source: string,
    onSale: string | null,
    price: number,
    i: number,
  ): Event => ({
    ...row("music-gig", march(1), "20:00", 900 + i, "x"),
    id,
    source,
    title: `${id} at the Dome`,
    source_url: `https://${source}.test/shows/${id}`,
    image_url: `https://img.test/${id}.jpg`,
    start_time: `2026-0${6 + (i % 3)}-1${i % 9}T12:00:00.000Z`,
    on_sale_at: onSale,
    price_min: price,
    price_max: price,
  });
  return [
    ...Array.from({ length: 11 }, (_, i) =>
      show(`arena-${i}`, "sportshub", "2026-02-27T02:00:00Z", 20 + 10 * i, i),
    ),
    show("tickets-open-soon", "visitsg", "2026-03-20T02:00:00Z", 90, 11),
    show("x-tickets-old", "visitsg", "2025-11-01T02:00:00Z", 90, 12),
    show("x-tickets-unknown", "sportshub", null, 90, 13),
  ];
}

export const CORPUS: Event[] = [
  ...Object.keys(KINDS).flatMap((kind, i) => [
    row(kind, march(2 + (i % 7)), NIGHT_HOURS[i % 3], i, TAGS[i % 7]),
    ...(i % 7 === 4 ? [] : [row(kind, march(6), NIGHT_HOURS[(i + 1) % 3], 100 + i, "Olive")]),
    ...(i % 7 === 5 ? [] : [row(kind, march(7), DAY_HOURS[i % 6], 200 + i, "Pepper")]),
    row(kind, march(9 + (i % 7)), DAY_HOURS[(i + 3) % 6], 300 + i, TAGS[7 + (i % 7)]),
  ]),
  ...monthsOut(),
];

const kindOfUrl = (url: string): Kind | undefined => {
  const code = /[?&]code=([^&]+)/.exec(url)?.[1] ?? /\/events\/([^/?#]+)/.exec(url)?.[1];
  return code ? KINDS[code.replace(/-\d\d-\d\d$/, "")] : undefined;
};

/** The pages above, served by URL. A page nobody described answers 200 and empty. */
export async function fetchPage(input: string | URL): Promise<Response> {
  const url = String(input);
  const page: Page = kindOfUrl(url)?.page ?? {};
  const res = new Response(page.html ?? "", { status: page.status ?? 200 });
  Object.defineProperty(res, "url", { value: page.url ?? url });
  return res;
}

/** The part of the Supabase client `queryEvents` uses, over CORPUS. */
export function fakeSupabase() {
  return {
    from(table: string) {
      if (table !== "events") throw new Error(`unexpected table ${table}`);
      let rows = [...CORPUS];
      const at = (e: Event, col: string) => Date.parse(String(e[col as keyof Event]));
      const q = {
        select: () => q,
        eq: (col: string, v: unknown) => (
          (rows = rows.filter((e) => e[col as keyof Event] === v)), q
        ),
        gte: (col: string, v: string) => (
          (rows = rows.filter((e) => at(e, col) >= Date.parse(v))), q
        ),
        lt: (col: string, v: string) => (
          (rows = rows.filter((e) => at(e, col) < Date.parse(v))), q
        ),
        contains: (_: string, v: string[]) => (
          (rows = rows.filter((e) => v.every((c) => e.category.includes(c)))), q
        ),
        // An id here names a rule, so CORPUS stands in id order and needs no sort by it.
        order: (col: string) => (
          col === "id" || (rows = [...rows].sort((a, b) => at(a, col) - at(b, col))), q
        ),
        range: (from: number, to: number) => ((page = [from, to + 1]), q),
        then: (ok: (r: { data: Event[]; count: number; error: null }) => unknown) =>
          ok({
            data: rows.slice(...page).map((e) => ({ ...e })),
            count: rows.length,
            error: null,
          }),
      };
      let page: [number, number] = [0, Infinity];
      return q;
    },
  };
}
