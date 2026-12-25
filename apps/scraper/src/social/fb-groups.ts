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
 * 2026-11-02 (groups 6–13) and 2026-11-30 (groups 14–17); the All About
 * network (1, 14–16) rewrote its pages and was re-read on 2026-12-15. Re-read
 * them before adding a group, and record the date.
 *
 * Only groups the Page can post in now are listed (owner, 2026-12-01): a group
 * stuck on join questions, a participant review or a Join click that did not
 * register is dropped, not kept on hold; so is one whose rules ban the link,
 * since the posts exist to bring readers to sgtoday.sg. `n` names the week's
 * files, so a dropped group's number stays unused (2, 4, 6, 8, 9, 12, 17).
 *
 * Most groups get the coming weekend's list, Wednesday to Saturday; the All
 * About network's is due by Thursday (`postBy`). From the week of Mon 7 Dec
 * (owner, 2026-12-01) the groups that post at once and have no repost gap get
 * the whole week's list on Monday or Tuesday instead: the posts are there to
 * bring readers to the site, and the week page has more on it than the
 * weekend page.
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
  /**
   * The link each post carries: its UTM campaign, and the sgtoday.sg
   * `/events/…` page it opens, which is a theme group's own category, under
   * `week/` for a week list. null when the group's rules ban any link.
   */
  link: { campaign: string; landing: Landing } | null;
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
   * The latest weekday the group's weekend list may go up, for a group whose
   * admins read every post in a queue: a week whose repost gap runs past it is
   * skipped (`postDate`), and `--arm` refuses a later `- Post on:` date
   * (`postByError`).
   */
  postBy?: "wed" | "thu";
  /**
   * The group's best day and time (when its members read). The post goes up
   * at `postTime` (fb-schedule.ts): this time moved into the Mac's 10am–6pm.
   * The day also decides what the post lists (`scopeOf`).
   */
  slot: { day: keyof typeof WEEKDAY_OFFSET; time: string };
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
    link: { campaign: "allabout-events", landing: "weekend" },
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    // The All About Singapore network (#1, #14–16): one set of rules, re-read
    // 2026-12-15 on the About pages and https://expatsg.com/rules.
    // - A person checks every post, ~2,000 a day in arrival order, so "there
    //   is no fixed waiting time"; "On a Friday evening it waits behind a few
    //   hundred others". "For events, send it in days or weeks before, never
    //   hours before" (`postBy`). #16 (Thu 3 Dec) and #15 (Fri 4 Dec) were
    //   still pending on 10 Dec, after their weekend.
    // - "Do not send it again": "The second copy goes to the back of the line,
    //   and two copies look like spam."
    // - To post about the same thing again, "At least 10 days have passed"
    //   and "You really rewrote it: a new angle, a new detail, a different
    //   photo." "For an event two months away: post it once now, once about a
    //   month later (rewritten), and once in the week of the event."
    // - "The group name is the rule": would somebody who joined the group, for
    //   the thing in its name, want to see the post?
    // - A post that breaks a rule is not approved, with no message ("If yours
    //   never appeared, it did not fit"); a second brings a warning, and an
    //   ignored warning a ban "from all our groups".
    // - Comments: "Do not sell. Dropping your business or link under somebody
    //   else's question is advertising."
    repostGapDays: 10,
    postBy: "thu",
    slot: { day: "wed", time: "8–9am" },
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
    link: { campaign: "sk-pg-neighbours", landing: "week" },
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    // ~80 posts a day: early gives the post more time near the top.
    slot: { day: "tue", time: "8–9am" },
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
    link: { campaign: "kiddygreat", landing: "weekend/family" },
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    // Parents plan the weekend on Thursday evening.
    slot: { day: "thu", time: "8–9pm" },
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
    link: { campaign: "kids-family-events", landing: "weekend/family" },
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    slot: { day: "fri", time: "12–1pm" },
    sharesMembersWith: [],
    angle: "shows and performances for kids first, each with its ticket price, then festivals",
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
    link: { campaign: "sg-parents-primary", landing: "week/family" },
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    slot: { day: "mon", time: "12–1pm" },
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
    link: { campaign: "tampines-hub", landing: "week" },
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    slot: { day: "tue", time: "8–9am" },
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
    link: { campaign: "sg-events", landing: "week" },
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    slot: { day: "mon", time: "8–9am" },
    sharesMembersWith: [],
    angle:
      "event-only, dated list of the whole week: ticketed shows and festivals with dates and prices",
  },
  // Groups 14–17: theme groups beyond kids (arts, fitness, food, nightlife; #17
  // Singapore Party & Nightlife Guide was dropped on 2026-12-10);
  // rules read 2026-11-30, joined that day. Re-read 2026-12-01 for frequency.
  // 14–16 are the All About Singapore network, with the same admins and rules
  // as #1 (quoted there): a ban in one is a ban in all four. A long-running
  // exhibition is not listed in two posts in a row ("once about a month
  // later"). Since 2026-12-15 all four post on Wednesday: the Thursday and
  // Friday lists surfaced after their weekend.
  {
    n: 14,
    slug: "all-about-singapore-arts",
    name: "All About Singapore - Arts & Culture",
    url: "https://www.facebook.com/groups/allaboutsingaporeArtsAndCulture/",
    members: "1.7K",
    // 2026-12-15: "Exhibitions, theatre, concerts, galleries, workshops and the
    // cultural side of Singapore."
    audience: "arts",
    area: null,
    link: { campaign: "allabout-arts", landing: "weekend/arts" },
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: 10,
    postBy: "thu",
    slot: { day: "wed", time: "2–3pm" },
    sharesMembersWith: ["all-about-singapore-events"],
    angle: "exhibitions, theatre, film and talks; free museum and gallery picks first",
  },
  {
    n: 15,
    slug: "all-about-singapore-fitness",
    name: "All About Singapore - Fitness, Sports & Recreation",
    url: "https://www.facebook.com/groups/allaboutsingaporeSportsAndRecreation/",
    members: "2.4K",
    // 2026-12-15: "Training, teams, classes, races and workout partners in
    // Singapore": things to join, not watch.
    audience: "fitness",
    area: null,
    link: { campaign: "allabout-fitness", landing: "weekend/sports" },
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: 10,
    postBy: "thu",
    // Thursday until 2026-12-01 (Thursday carried six of the thirteen posts),
    // then Friday; Wednesday since 2026-12-15, after the Fri 4 Dec list was
    // still pending on 10 Dec.
    slot: { day: "wed", time: "2–3pm" },
    sharesMembersWith: ["all-about-singapore-events"],
    angle: "get active: runs, rides, outdoor classes and guided walks open to sign up",
  },
  {
    n: 16,
    slug: "all-about-singapore-eat-drink",
    name: "All About Singapore - Eat & Drink",
    url: "https://www.facebook.com/groups/singaporeeats/",
    members: "9.8K",
    // 2026-12-15: "Restaurants, cafés, bars, hawker finds and food deals in
    // Singapore", and a restaurant's ad is welcome here. Our list is food
    // events, never a venue's promotion: that is our choice, not their rule.
    audience: "food",
    area: null,
    link: { campaign: "allabout-eat-drink", landing: "weekend/food" },
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: 10,
    postBy: "thu",
    // Wednesday since 2026-12-15: the Thu 3 Dec list was still pending on 10 Dec.
    slot: { day: "wed", time: "11am–12pm" },
    sharesMembersWith: ["all-about-singapore-events"],
    angle: "food festivals, night markets, tastings and food tours; never a restaurant promotion",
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

/** The Friday of a week folder, which is named by its Monday: the inverse of `weekDir`. */
export function fridayOfWeek(monday: string): string {
  const at = new Date(monday);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(monday) || at.getUTCDay() !== 1)
    throw new Error(
      `"${monday}" is not a week folder: its name is not the date of a Monday. ` +
        "If it is a copy, delete its _schedule.json and do not rename it",
    );
  return new Date(at.getTime() + 4 * 864e5).toISOString().slice(0, 10);
}

/** What the group's posts list: a Monday or Tuesday post has the whole week ahead of it. */
export function scopeOf(g: FbGroup): FbScope {
  return g.slot.day === "mon" || g.slot.day === "tue" ? "week" : "weekend";
}

/** The link of the post for the weekend of `fri`, or null for a group that bans links. */
export function groupLink(g: FbGroup, fri: string): string | null {
  if (!g.link) return null;
  const { campaign, landing } = g.link;
  const page = fri < WEEK_LISTS_FROM ? landing.replace(/^week\b/, "weekend") : landing;
  return (
    `https://sgtoday.sg/events/${page}?utm_source=facebook&utm_medium=group` +
    `&utm_campaign=${campaign}&utm_content=${weekTag(fri)}`
  );
}

/** The last day a group may post the list for the weekend of `fri`: its `postBy`, else Saturday. */
function latestPostDay(g: FbGroup, fri: string): DateTime {
  return friday(fri).plus({ days: WEEKDAY_OFFSET[g.postBy ?? "sat"] });
}

/**
 * The day to post for the weekend starting `fri`: the group's slot weekday in
 * that week (Monday is the week folder's own date), moved later if the repost
 * gap since `lastPosted` (an SGT date) has not run out. null when the gap runs
 * past the group's `postBy` (else the weekend's Saturday) — the group sits the
 * week out. Only weekend groups have a gap.
 */
export function postDate(g: FbGroup, fri: string, lastPosted?: string): string | null {
  let d = friday(fri).plus({ days: WEEKDAY_OFFSET[g.slot.day] });
  if (g.repostGapDays && lastPosted) {
    const earliest = DateTime.fromISO(lastPosted, { zone: "utc" }).plus({ days: g.repostGapDays });
    if (earliest > d) d = earliest;
  }
  return d > latestPostDay(g, fri) ? null : d.toISODate()!;
}

/**
 * Why a post dated `day` (its `- Post on:` line) is too late for its group's
 * weekend of `fri`, or null. 2026-12-12: #1's weekend list went up that
 * Saturday morning, which the All About network's rules now rule out.
 */
export function postByError(g: FbGroup, day: string, fri: string): string | null {
  if (!g.postBy) return null;
  const latest = latestPostDay(g, fri);
  if (DateTime.fromISO(day, { zone: "utc" }) <= latest) return null;
  return (
    `post-by: ${g.slug}'s weekend list must go up by ${latest.toFormat("ccc d LLL")} ` +
    `("For events, send it in days or weeks before, never hours before"), not ${day}`
  );
}

// Serangoon is NE only for the estate (library, North, Central, Gardens, NEX),
// not for Serangoon Road in Little India.
// Marina Country Club is on Punggol Seventeenth Ave. "BRP" is onePA's short
// form of Bedok Reservoir-Punggol; see BRP_IN_BEDOK.
const NORTHEAST =
  /\b(?:punggol|sengkang|hougang|kovan|buangkok|seletar|fernvale|anchorvale|compassvale|rivervale|edgedale|edgefield|northshore|waterway|brp|marina\s+country\s+club)\b|\bserangoon\s+(?:library|north|central|gardens?|nex)\b|\bnex\b/i;

// The estates Our Tampines Hub's ("OTH") members live in. Not Changi Airport or
// East Coast Park: those are island-wide outings, not near home. Downtown East
// and Time Park are in Pasir Ris, and Siglap CC is on Bedok South Road.
const EAST =
  /\b(?:tampines|pasir\s+ris|simei|bedok|loyang|oth|downtown\s+east|time\s+park|siglap\s+cc)\b/i;

/** onePA names a place as "<where> (<the club or network that runs it>)" (`onepa-description.ts`). */
const ORGANISER = /\([^()]*\b(?:CC|CCC|CSN|RN|RC|NC)\)/g;

/** The networks of the Bedok Reservoir-Punggol division that are in Bedok. The others are in Hougang. */
const BRP_IN_BEDOK = /\b(?:bedok\s+reservoir\s*-\s*punggol|brp)\s+(?:garden|rise|baywater)\b/gi;

/** Words of a onePA venue that say what the spot is, not where: a court, a room, a block. */
const UNNAMED_SPOT = new Set(
  (
    "blk block level lvl floor hard court courts hardcourt basketball badminton futsal arena " +
    "pavilion pavillion void deck mph multi purpose hall communal auditorium link linkhouse house " +
    "building residents network committee zone rn rc cc community club centre center karaoke activity " +
    "culinary room studio classroom bbq pit playground garden marquee open field space area courtyard " +
    "location next to beside in infront front of opp opposite behind between near at and the singapore na"
  ).split(" "),
);

/** Words of an organiser's name that places elsewhere carry too: a compass point, a landmark, another town. */
const SHARED_NAME = new Set(
  (
    "north south east west central town village park gardens green grove heights crescent crest rise " +
    "vale ville spring river bay coast waterfront point view vista grand one orchid tree jewel marina " +
    "pinnacle lavender ang mo kio paya lebar chai chee kampong changi serangoon"
  ).split(" "),
);

/** The words of a onePA venue that name a place: no spot, no number, no "S512245". */
function placeWords(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
  return words.filter((w) => !UNNAMED_SPOT.has(w) && !/^(?:s?\d+\p{L}?|\p{L})$/u.test(w));
}

/** "BSHRN" and "BSH" for "(Bedok South Horizon RN)". */
function initialsOf(organiser: string): string[] {
  const words = organiser.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
  const kind = /^(?:cc|ccc|csn|rn|rc|nc)$/;
  const initials = words.filter((w) => !kind.test(w)).map((w) => w[0]);
  return [initials.join(""), [...initials, ...words.filter((w) => kind.test(w))].join("")];
}

/** "Greenverge Residents Network Centre" is the ground of the Tampines Greenverge RN; the F1 pit is not. */
function isElsewhere(where: string, organiser: string): boolean {
  const named = placeWords(where);
  const own = new Set([
    ...placeWords(organiser).filter((w) => !SHARED_NAME.has(w)),
    ...initialsOf(organiser),
  ]);
  return named.length > 0 && !named.some((w) => own.has(w));
}

function areaNamed(text: string): FbArea | null {
  if (NORTHEAST.test(text)) return "northeast";
  return EAST.test(text) ? "east" : null;
}

/**
 * The area an event is held in. The organiser's area counts only when the place
 * is the organiser's own ground: it has no name of its own ("BBQ Pit A (Fernvale
 * Zone H RN)") or shares the organiser's. A Punggol network also runs events at
 * the F1 pit and in Bedok (#900).
 */
export function areaOf(venue: string | null | undefined): FbArea | null {
  if (!venue) return null;
  const text = venue.replace(BRP_IN_BEDOK, "Bedok");
  const where = text.replace(ORGANISER, " ");
  const organiser = (text.match(ORGANISER) ?? []).join(" ");
  return areaNamed(where) ?? (isElsewhere(where, organiser) ? null : areaNamed(organiser));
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
  {
    url: "https://www.facebook.com/groups/WeekendActivitiesforKidsSG/",
    name: "Weekend Activities for Kids Singapore",
    dropped: "2026-12-05",
    why: 'restored on 2026-12-01 as Joined, but its 2 Dec post stopped at a "Participation review" (membership questions) before the composer',
  },
  {
    url: "https://www.facebook.com/groups/327614342839/",
    name: "Singapore Party & Nightlife Guide",
    dropped: "2026-12-10",
    why: "its admins declined both posts the Page made (3 and 10 Dec), with no feedback; the publisher had recorded them as pending approval",
  },
];

export function droppedByUrl(url: string): DroppedFbGroup | undefined {
  return DROPPED_FB_GROUPS.find((d) => normUrl(d.url) === normUrl(url));
}
