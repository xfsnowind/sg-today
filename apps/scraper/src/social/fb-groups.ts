/**
 * The Facebook groups SG Today posts its event lists into.
 *
 * Since 2026-10-17 Facebook means groups, not the Page: the Page reached no
 * one, and Meta closed the group-posting API, so every post is copied in by a
 * person. Each group gets its own post — its own audience, area and rules —
 * in English (owner, 2026-11-03: not everyone in a group reads Chinese) — plus a 1080×1350 list card. `/sg-today-fb-groups` writes them under
 * `output/social/fb-groups/{monday}/`; `social:fb-lint` checks each post
 * against the group's entry here.
 *
 * Rules come from each group's About page as read on 2026-10-17 (groups 1–5),
 * 2026-11-02 (groups 6–13) and 2026-11-30 (groups 14–17). Re-read them before
 * adding a group, and record the date.
 *
 * Only groups the Page can post in now are listed (owner, 2026-12-01): a group
 * stuck on join questions, a participant review or a Join click that did not
 * register is dropped, not kept on hold; so is one whose rules ban the link,
 * since the posts exist to bring readers to sgtoday.sg. `n` names the week's
 * files, so a dropped group's number stays unused (2, 4, 6, 8, 12).
 *
 * Most groups get the coming weekend's list, Wednesday to Saturday. From the
 * week of Mon 7 Dec (owner, 2026-12-01) the groups that post at once and have
 * no repost gap get the whole week's list on Monday or Tuesday instead: the
 * posts are there to bring readers to the site, and the week page has more on
 * it than the weekend page.
 */
import { DateTime } from "luxon";

export type FbArea = "northeast" | "east";

/**
 * Who a group's list is for. `events` is an island-wide mix, `kids` parents,
 * `neighbourhood` one area's residents (`area`). The theme audiences
 * (2026-11-30) each get one kind of event only, matching the weekly themes:
 * `nightlife` (after dark), `arts`, `fitness` (things to take part in) and
 * `food` (food events, not restaurants).
 */
export type FbAudience =
  | "events"
  | "kids"
  | "neighbourhood"
  | "nightlife"
  | "arts"
  | "fitness"
  | "food";

/** Days counted from the weekend's Friday. */
const WEEKDAY_OFFSET = { mon: -4, tue: -3, wed: -2, thu: -1, fri: 0, sat: 1 } as const;

/**
 * What a post lists: the weekend (Fri–Sun, posted Wed–Sat) or the whole week
 * (Mon–Sun, posted Mon or Tue). It decides the pool (`social:fb-pool`) and
 * the landing page.
 */
export type FbScope = "weekend" | "week";

/**
 * The first weekend (its Friday) whose week-scope posts are week lists.
 * Before it those groups posted the weekend list and linked to the weekend
 * page, and the lint checks their history against that link.
 */
export const WEEK_LISTS_FROM = "2026-12-11";

type Landing =
  | "weekend"
  | "weekend/family"
  | "weekend/music"
  | "weekend/arts"
  | "weekend/sports"
  | "weekend/food"
  | "week"
  | "week/family";

export interface FbGroup {
  /** Post number in the week's folder: `{n}-{slug}.md`, `card-{n}-….png`. */
  n: number;
  slug: string;
  name: string;
  url: string;
  /** Member count when joined — context for the README, not a gate. */
  members: string;
  audience: FbAudience;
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
  /** `week` exactly when the slot is Monday or Tuesday. */
  scope: FbScope;
  /** null exactly when `links` is false. */
  utmCampaign: string | null;
  /**
   * The sgtoday.sg `/events/…` page the link opens: a theme group's own
   * category, under `week/` for a week list.
   */
  landing: Landing;
  /** Groups with overlapping members: their posts must not read alike. */
  sharesMembersWith: string[];
  /** How this group's post differs from the others. */
  angle: string;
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
    scope: "weekend",
    utmCampaign: "allabout-events",
    landing: "weekend",
    // The network's theme groups (14–16) draw on the same expat members.
    sharesMembersWith: [
      "all-about-singapore-arts",
      "all-about-singapore-fitness",
      "all-about-singapore-eat-drink",
    ],
    angle: "island-wide marquee mix for expats: big shows first, then free outdoors",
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
    slot: { day: "tue", time: "8–9am" },
    scope: "week",
    utmCampaign: "sk-pg-neighbours",
    landing: "week",
    sharesMembersWith: [],
    angle: "this week near home, grouped by who it is for (kids / teens & adults)",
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
    scope: "weekend",
    utmCampaign: "kiddygreat",
    landing: "weekend/family",
    sharesMembersWith: [],
    angle: "outdoors first, then indoor picks — a different lead from #2",
  },
  // Groups 6–13: joined by the Sgtoday Page on 2026-11-02; About pages and
  // rules read that day.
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
    scope: "weekend",
    utmCampaign: "kids-family-events",
    landing: "weekend/family",
    sharesMembersWith: [],
    angle: "shows and performances for kids first, each with its ticket price, then festivals",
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
    // "Ads relevant to the spirit and audience of this group are permitted",
    // but "Advertising are not allowed unless otherwise approved by admins".
    // Rules re-read 2026-12-01, when the Page showed Joined with no questions
    // left: it had been held as pending since 2026-11-02, and was dropped and
    // restored that day.
    links: true,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    // "Spamming of post that are deemed repetitive … will be removed and the
    // user will be warned": each week's list must read new (repost lint).
    repostGapDays: null,
    // "admin takes not more than 48hrs to approve posts": Wednesday is visible by Friday.
    slot: { day: "wed", time: "any time (admin approval, up to 48h)" },
    scope: "weekend",
    utmCampaign: "weekend-kids-sg",
    landing: "weekend/family",
    sharesMembersWith: [],
    angle: "a Saturday plan and a Sunday plan: one morning and one afternoon pick per day",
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
    slot: { day: "mon", time: "12–1pm" },
    scope: "week",
    utmCampaign: "sg-parents-primary",
    landing: "week/family",
    sharesMembersWith: [],
    angle:
      "for primary-school kids 7–12, after school and at the weekend: workshops, coding, sports and shows; no toddler items",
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
    slot: { day: "tue", time: "8–9am" },
    scope: "week",
    utmCampaign: "tampines-hub",
    landing: "week",
    sharesMembersWith: [],
    angle: "this week in Tampines, Pasir Ris, Simei and Bedok first, then one island-wide big day",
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
    slot: { day: "mon", time: "8–9am" },
    scope: "week",
    utmCampaign: "sg-events",
    landing: "week",
    sharesMembersWith: [],
    angle:
      "event-only, dated list of the whole week: ticketed shows and festivals with dates and prices",
  },
  // Groups 14–17: theme groups beyond kids (arts, fitness, food, nightlife);
  // rules read 2026-11-30, joined that day. Re-read 2026-12-01 for frequency.
  // 14–16 are the All About Singapore network, like #1: every post is read by
  // a person before it goes up, with "no fixed waiting time"; "The group name
  // is the rule" (a post must fit the theme in the title); "To post about it
  // again, both must be true: leave 10+ days, and genuinely rewrite it … For
  // an event two months out, that means about once a month", so a long-running
  // exhibition is not listed in two posts in a row; and "the profile is banned
  // from all our groups" after an ignored warning — #1 included.
  {
    n: 14,
    slug: "all-about-singapore-arts",
    name: "All About Singapore - Arts & Culture",
    url: "https://www.facebook.com/groups/allaboutsingaporeArtsAndCulture/",
    members: "1.7K",
    // "Art, theatre, music, film, museums, galleries, readings and exhibitions."
    audience: "arts",
    area: null,
    links: true,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: 10,
    slot: { day: "wed", time: "2–3pm" },
    scope: "weekend",
    utmCampaign: "allabout-arts",
    landing: "weekend/arts",
    sharesMembersWith: ["all-about-singapore-events"],
    angle: "exhibitions, theatre, film and talks; free museum and gallery picks first",
  },
  {
    n: 15,
    slug: "all-about-singapore-fitness",
    name: "All About Singapore - Fitness, Sports & Recreation",
    url: "https://www.facebook.com/groups/allaboutsingaporeSportsAndRecreation/",
    members: "2.4K",
    // "Training, teams and getting active in Singapore": things to join, not watch.
    audience: "fitness",
    area: null,
    links: true,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: 10,
    // Friday since 2026-12-01: Thursday carried six of the thirteen posts.
    slot: { day: "fri", time: "2–3pm" },
    scope: "weekend",
    utmCampaign: "allabout-fitness",
    landing: "weekend/sports",
    sharesMembersWith: ["all-about-singapore-events"],
    angle: "get active: runs, rides, outdoor classes and guided walks open to sign up",
  },
  {
    n: 16,
    slug: "all-about-singapore-eat-drink",
    name: "All About Singapore - Eat & Drink",
    url: "https://www.facebook.com/groups/singaporeeats/",
    members: "9.8K",
    // "Where to eat and drink in Singapore": food events fit, a venue's ad does not.
    audience: "food",
    area: null,
    links: true,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: 10,
    slot: { day: "thu", time: "11am–12pm" },
    scope: "weekend",
    utmCampaign: "allabout-eat-drink",
    landing: "weekend/food",
    sharesMembersWith: ["all-about-singapore-events"],
    angle: "food festivals, night markets, tastings and food tours; never a restaurant promotion",
  },
  {
    n: 17,
    slug: "sg-party-nightlife-guide",
    name: "Singapore Party & Nightlife Guide",
    url: "https://www.facebook.com/groups/327614342839/",
    members: "6.7K",
    // "A group devoted to promoting nightlife events. We only share the good stuff!"
    audience: "nightlife",
    area: null,
    links: true,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    // "Posts must be approved by an admin."
    slot: { day: "thu", time: "4–5pm (admin approval)" },
    scope: "weekend",
    utmCampaign: "sg-party-nightlife",
    landing: "weekend/music",
    sharesMembersWith: [],
    angle: "the big nights only: club nights, DJ sets and late concerts, ticket price first",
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

/** The landing page for the weekend of `fri`: a week list's weekend page before WEEK_LISTS_FROM. */
function landingOf(g: FbGroup, fri: string): Landing {
  if (g.scope === "week" && fri < WEEK_LISTS_FROM)
    return g.landing.replace(/^week\b/, "weekend") as Landing;
  return g.landing;
}

export function groupLink(g: FbGroup, fri: string): string | null {
  if (!g.links || !g.utmCampaign) return null;
  return (
    `https://sgtoday.sg/events/${landingOf(g, fri)}?utm_source=facebook&utm_medium=group` +
    `&utm_campaign=${g.utmCampaign}&utm_content=${weekTag(fri)}`
  );
}

/**
 * The day to post for the weekend starting `fri`: the group's slot weekday in
 * that week (Monday is the week folder's own date), moved later if the repost
 * gap since `lastPosted` has not run out. null when the gap runs past the
 * weekend's Saturday — the group sits the week out. Only weekend groups have
 * a gap.
 */
export function postDate(g: FbGroup, fri: string, lastPosted?: string): string | null {
  const f = friday(fri);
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

const normUrl = (u: string) => u.trim().replace(/\/+$/, "");

export function groupByUrl(url: string): FbGroup | undefined {
  return FB_GROUPS.find((g) => normUrl(g.url) === normUrl(url));
}

/** A group SG Today no longer posts to, and does not propose again. */
export interface DroppedFbGroup {
  url: string;
  name: string;
  /** SGT date it was dropped: posts made before it are history, not errors. */
  dropped: string;
  why: string;
}

/**
 * Owner, 2026-12-01: a group the Page cannot post in yet is dropped, not
 * waited on, and not considered again. The posts exist to bring readers to
 * sgtoday.sg, not to promote events, so groups that ban the link went too,
 * and Arts SG, whose rules ration posts per event. So did Kidlander, which
 * posts but leaves most of them unpublished.
 */
export const DROPPED_FB_GROUPS: readonly DroppedFbGroup[] = [
  {
    url: "https://www.facebook.com/groups/1883320831986978/",
    name: "Singapore Kid's Activities",
    dropped: "2026-12-01",
    why: "the admins never cleared the Page's participant review; nothing posted since 2026-11-06 was published",
  },
  {
    url: "https://www.facebook.com/groups/allaboutsingaporeNightlife/",
    name: "All About Singapore - Nightlife",
    dropped: "2026-12-01",
    why: "the Page's Join click did not register on 2026-11-30",
  },
  {
    url: "https://www.facebook.com/groups/4814476811/",
    name: "Arts SG",
    dropped: "2026-12-01",
    why: "posting waited on a participant question, and its rules ration posts per event",
  },
  {
    url: "https://www.facebook.com/groups/653871925055848/",
    name: "Live Music Singapore",
    dropped: "2026-12-01",
    why: "the Page's Join click did not register on 2026-11-30",
  },
  {
    url: "https://www.facebook.com/groups/18722368616/",
    name: "Support Singapore Music!",
    dropped: "2026-12-01",
    why: "the Page's Join click did not register on 2026-11-30",
  },
  {
    url: "https://www.facebook.com/groups/1433831023313533/",
    name: "Singapore children's activities, programs, enrichment",
    dropped: "2026-12-01",
    why: "its rules ban links, so a post brings no one to sgtoday.sg; the Page had no composer there either",
  },
  {
    url: "https://www.facebook.com/groups/7285207784839285/",
    name: "Punggol Coast Neighborhood (Punggol Point Cove, Crown, Woods & Northshore)",
    dropped: "2026-12-01",
    why: "the group voted no commercial posts, so a post carries no link to sgtoday.sg",
  },
  {
    url: "https://www.facebook.com/groups/696956841181702/",
    name: "Group Punggol Sengkang Hougang Kovan",
    dropped: "2026-12-01",
    why: 'its About page reads "Buy and sell": a buy/sell group, ~1,600 posts a month',
  },
  {
    url: "https://www.facebook.com/groups/SGfamilyfun/",
    name: "Fun for kids in Singapore - by Kidlander.com",
    dropped: "2026-12-01",
    why: "its admins published 1 of the Page's last ~4 posts and left the rest pending past their weekend",
  },
];

export function droppedByUrl(url: string): DroppedFbGroup | undefined {
  return DROPPED_FB_GROUPS.find((d) => normUrl(d.url) === normUrl(url));
}
