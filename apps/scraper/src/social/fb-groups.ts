/**
 * The Facebook groups SG Today posts its weekend list into, by hand.
 *
 * Since 2026-10-17 Facebook means groups, not the Page: the Page reached no
 * one, and Meta closed the group-posting API, so every post is copied in by a
 * person. Each group gets its own post — its own audience, area and rules —
 * in English (owner, 2026-11-03: not everyone in a group reads Chinese) — plus a 1080×1350 list card. `/sg-today-fb-groups` writes them under
 * `output/social/fb-groups/{monday}/`; `social:fb-lint` checks each post
 * against the group's entry here.
 *
 * Rules come from each group's About page as read on 2026-10-17 (groups 1–5)
 * and 2026-11-02 (groups 6–13). Re-read them before adding a group, and
 * record the date.
 */
import { DateTime } from "luxon";

export type FbArea = "northeast" | "east";

/** Days counted from the weekend's Friday. */
const WEEKDAY_OFFSET = { wed: -2, thu: -1, fri: 0, sat: 1 } as const;

export interface FbGroup {
  /** Post number in the week's folder: `{n}-{slug}.md`, `card-{n}-….png`. */
  n: number;
  slug: string;
  name: string;
  url: string;
  /** Member count when joined — context for the README, not a gate. */
  members: string;
  audience: "events" | "kids" | "neighbourhood";
  /** Neighbourhood groups list only venues in this area (`areaOf`). */
  area: FbArea | null;
  /** The group's rules ban any link in the post. */
  links: boolean;
  hashtags: boolean;
  /** Rules require English only. */
  englishOnly: boolean;
  /** Rules require the target audience in CAPS as the first line. */
  capsAudienceLine: boolean;
  /** Rules require a visible SGD price on every item. */
  priceRequired: boolean;
  /** Rules require this many days, and a full rewrite, before posting again. */
  repostGapDays: number | null;
  /**
   * The group's best day and time (when its members read). The post goes up
   * at `postTime` (fb-schedule.ts): this time moved into the Mac's 10am–6pm.
   */
  slot: { day: keyof typeof WEEKDAY_OFFSET; time: string };
  /** null exactly when `links` is false. */
  utmCampaign: string | null;
  landing: "weekend" | "weekend/family";
  /** Groups with overlapping members: their posts must not read alike. */
  sharesMembersWith: string[];
  /** How this group's post differs from the others. */
  angle: string;
  /** Why the Page cannot post yet (join request pending). No post while set. */
  pending?: string;
  /** Why `social:fb-publish` cannot post here: the post is pasted by hand. */
  manual?: string;
}

export const FB_GROUPS: readonly FbGroup[] = [
  {
    n: 1,
    slug: "all-about-singapore-events",
    name: "All About Singapore - Events",
    url: "https://www.facebook.com/groups/ExpatSingaporeEvents/",
    members: "20.9K",
    audience: "events",
    area: null,
    links: true,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    // "One submission only … a repost needs 10+ days and a full rewrite."
    repostGapDays: 10,
    slot: { day: "wed", time: "8–9am" },
    utmCampaign: "allabout-events",
    landing: "weekend",
    sharesMembersWith: [],
    angle: "island-wide marquee mix for expats: big shows first, then free outdoors",
  },
  {
    n: 2,
    slug: "sg-childrens-activities",
    name: "Singapore children's activities, programs, enrichment",
    url: "https://www.facebook.com/groups/1433831023313533/",
    members: "30.9K",
    audience: "kids",
    area: null,
    // Rule 4: no links, no hashtags. Rule 3: nothing aimed at one community
    // or held in another language.
    links: false,
    hashtags: false,
    englishOnly: true,
    capsAudienceLine: true,
    priceRequired: true,
    repostGapDays: null,
    slot: { day: "thu", time: "any time (admin approval)" },
    utmCampaign: null,
    manual:
      "the group shows the Sgtoday Page no composer (2026-11-03): post it from a personal profile",
    landing: "weekend/family",
    sharesMembersWith: [],
    angle: "day-by-day list for kids 4–12, every item with SGD price and SGT time",
  },
  {
    n: 3,
    slug: "sengkang-punggol-neighbours",
    name: "Sengkang & Punggol Neighbours",
    url: "https://www.facebook.com/groups/938586752894375/",
    members: "15.2K",
    audience: "neighbourhood",
    area: "northeast",
    links: true,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    // ~80 posts a day: early gives the post more time near the top.
    slot: { day: "fri", time: "8–9am" },
    utmCampaign: "sk-pg-neighbours",
    landing: "weekend",
    sharesMembersWith: ["punggol-sengkang-hougang-kovan", "punggol-coast"],
    angle: "near-home list grouped by who it is for (kids / teens & adults)",
  },
  {
    n: 4,
    slug: "punggol-sengkang-hougang-kovan",
    name: "Group Punggol Sengkang Hougang Kovan",
    url: "https://www.facebook.com/groups/696956841181702/",
    members: "6.8K",
    audience: "neighbourhood",
    area: "northeast",
    links: true,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    slot: { day: "fri", time: "7–8pm" },
    utmCampaign: "pg-sk-hg-kovan",
    landing: "weekend",
    sharesMembersWith: ["sengkang-punggol-neighbours", "punggol-coast"],
    angle: "by day, leading with the carnival: different order and wording from #3",
  },
  {
    n: 5,
    slug: "great-activities-for-kids",
    name: "Great Activities For Kids in Singapore",
    url: "https://www.facebook.com/groups/kiddygreat/",
    members: "6.6K",
    audience: "kids",
    area: null,
    links: true,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    // Parents plan the weekend on Thursday evening.
    slot: { day: "thu", time: "8–9pm" },
    utmCampaign: "kiddygreat",
    landing: "weekend/family",
    sharesMembersWith: [],
    angle: "outdoors first, then indoor picks — a different lead from #2",
  },
  // Groups 6–13: joined by the Sgtoday Page on 2026-11-02; About pages and
  // rules read that day.
  {
    n: 6,
    slug: "kidlander-fun-for-kids",
    name: "Fun for kids in Singapore - by Kidlander.com",
    url: "https://www.facebook.com/groups/SGfamilyfun/",
    members: "10.8K",
    audience: "kids",
    area: null,
    // "Know of a fun activity that's coming up? Share it with the rest of us!"
    links: true,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    slot: { day: "wed", time: "8–9pm" },
    utmCampaign: "kidlander",
    landing: "weekend/family",
    sharesMembersWith: [],
    angle: "free-only list: every item free, each with its place and time",
  },
  {
    n: 7,
    slug: "kids-family-events-sg",
    name: "Kids & Family Events in SG",
    url: "https://www.facebook.com/groups/355636928205111/",
    members: "6.3K",
    audience: "kids",
    area: null,
    // "Only for fun and entertaining events in Singapore."
    links: true,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    slot: { day: "fri", time: "12–1pm" },
    utmCampaign: "kids-family-events",
    landing: "weekend/family",
    sharesMembersWith: [],
    angle: "shows and performances for kids first, each with its ticket price, then festivals",
  },
  {
    n: 8,
    slug: "sg-kids-activities",
    name: "Singapore Kid's Activities",
    url: "https://www.facebook.com/groups/1883320831986978/",
    members: "2.3K",
    audience: "kids",
    area: null,
    links: true,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    slot: { day: "fri", time: "8–9pm" },
    utmCampaign: "sg-kids-activities",
    landing: "weekend/family",
    sharesMembersWith: [],
    angle: "rainy-day list: indoor only (libraries, museums, theatres, gardens under glass)",
  },
  {
    n: 9,
    slug: "weekend-activities-kids-sg",
    name: "Weekend Activities for Kids Singapore",
    url: "https://www.facebook.com/groups/WeekendActivitiesforKidsSG/",
    members: "9.4K",
    audience: "kids",
    area: null,
    // "Share any upcoming EVENTS that are family and/or kid-friendly."
    // Advertising needs admin approval, and every post waits up to 48h for it.
    links: true,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    slot: { day: "wed", time: "any time (admin approval, up to 48h)" },
    utmCampaign: "weekend-kids-sg",
    landing: "weekend/family",
    sharesMembersWith: [],
    angle: "a Saturday plan and a Sunday plan: one morning and one afternoon pick per day",
    pending: "the join request waits on 3 membership questions only the owner may answer",
  },
  {
    n: 10,
    slug: "sg-parents-primary",
    name: "SG Parents (With Primary School Children)",
    url: "https://www.facebook.com/groups/980706135602066/",
    members: "25.9K",
    audience: "kids",
    area: null,
    // Rules are only "be kind" and "no hate speech". ~1,000 posts a month.
    links: true,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    slot: { day: "thu", time: "12–1pm" },
    utmCampaign: "sg-parents-primary",
    landing: "weekend/family",
    sharesMembersWith: [],
    angle: "for primary-school kids 7–12: workshops, coding, sports and shows; no toddler items",
  },
  {
    n: 11,
    slug: "our-tampines-hub",
    name: "Our Tampines Hub SG",
    url: "https://www.facebook.com/groups/1805642653002323/",
    members: "6.0K",
    audience: "neighbourhood",
    area: "east",
    // No rules listed; "caters to our Tampines GRC Residents and the Public".
    links: true,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    slot: { day: "fri", time: "8–9am" },
    utmCampaign: "tampines-hub",
    landing: "weekend",
    sharesMembersWith: [],
    angle: "Tampines, Pasir Ris, Simei and Bedok near home first, then one island-wide big day",
  },
  {
    n: 12,
    slug: "punggol-coast",
    name: "Punggol Coast Neighborhood (Punggol Point Cove, Crown, Woods & Northshore)",
    url: "https://www.facebook.com/groups/7285207784839285/",
    members: "3.4K",
    audience: "neighbourhood",
    area: "northeast",
    // "This group has voted for 'No' to commercial post": a link reads as one.
    links: false,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    // #3 and #4 post on Friday to many of the same people.
    slot: { day: "sat", time: "8–9am" },
    utmCampaign: null,
    landing: "weekend",
    sharesMembersWith: ["sengkang-punggol-neighbours", "punggol-sengkang-hougang-kovan"],
    angle: "Punggol only, Saturday and Sunday, nearest first; no link, so a plain neighbour's tip",
  },
  {
    n: 13,
    slug: "singapore-events",
    name: "Singapore Events",
    url: "https://www.facebook.com/groups/singaporevents/",
    members: "9.4K",
    audience: "events",
    area: null,
    // "1) only for sharing of events 2) only one post per day (24 hours)".
    links: true,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    slot: { day: "thu", time: "8–9am" },
    utmCampaign: "sg-events",
    landing: "weekend",
    sharesMembersWith: [],
    angle: "event-only, dated list: ticketed shows and festivals with dates and prices",
  },
];

function friday(date: string): DateTime {
  const d = DateTime.fromISO(date, { zone: "utc" });
  if (!d.isValid || d.weekday !== 5) throw new Error(`${date} is not a Friday`);
  return d;
}

/** `2026-10-w5` for Fri 30 Oct: the UTM `utm_content` of that weekend's posts. */
export function weekTag(fri: string): string {
  const d = friday(fri);
  return `${d.toFormat("yyyy-MM")}-w${Math.ceil(d.day / 7)}`;
}

/** The week's folder name under `fb-groups/`: the Monday before the weekend. */
export function weekDir(fri: string): string {
  return friday(fri).minus({ days: 4 }).toISODate()!;
}

export function groupLink(g: FbGroup, fri: string): string | null {
  if (!g.links || !g.utmCampaign) return null;
  return (
    `https://sgtoday.sg/events/${g.landing}?utm_source=facebook&utm_medium=group` +
    `&utm_campaign=${g.utmCampaign}&utm_content=${weekTag(fri)}`
  );
}

/**
 * The day to post for the weekend starting `fri`: the group's slot weekday,
 * moved later if the repost gap since `lastPosted` has not run out. null when
 * the gap runs past the weekend's Saturday — the group sits the week out —
 * and while the Page's join request is `pending`.
 */
export function postDate(g: FbGroup, fri: string, lastPosted?: string): string | null {
  const f = friday(fri);
  if (g.pending) return null;
  let d = f.plus({ days: WEEKDAY_OFFSET[g.slot.day] });
  if (g.repostGapDays && lastPosted) {
    const earliest = DateTime.fromISO(lastPosted, { zone: "utc" }).plus({ days: g.repostGapDays });
    if (earliest > d) d = earliest;
  }
  return d > f.plus({ days: 1 }) ? null : d.toISODate()!;
}

// Serangoon is NE only for the estate (library, North, Central, Gardens, NEX),
// not for Serangoon Road in Little India.
const NORTHEAST =
  /\b(?:punggol|sengkang|hougang|kovan|buangkok|seletar|fernvale|anchorvale|compassvale|rivervale)\b|\bserangoon\s+(?:library|north|central|gardens?|nex)\b|\bnex\b/i;

// The estates Our Tampines Hub's members live in. Not Changi Airport or East
// Coast Park: those are island-wide outings, not near home.
const EAST = /\b(?:tampines|pasir\s+ris|simei|bedok|loyang)\b/i;

export function areaOf(venue: string | null | undefined): FbArea | null {
  if (!venue) return null;
  if (NORTHEAST.test(venue)) return "northeast";
  return EAST.test(venue) ? "east" : null;
}

export function groupByUrl(url: string): FbGroup | undefined {
  const norm = (u: string) => u.trim().replace(/\/+$/, "");
  return FB_GROUPS.find((g) => norm(g.url) === norm(url));
}
