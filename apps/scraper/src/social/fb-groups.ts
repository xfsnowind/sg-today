/**
 * The Facebook groups SG Today posts its weekend list into, by hand.
 *
 * Since 2026-10-17 Facebook means groups, not the Page: the Page reached no
 * one, and Meta closed the group-posting API, so every post is copied in by a
 * person. Each group gets its own post — its own audience, language, area and
 * rules — plus a 1080×1350 list card. `/sg-today-fb-groups` writes them under
 * `output/social/fb-groups/{monday}/`; `social:fb-lint` checks each post
 * against the group's entry here.
 *
 * Rules come from each group's About page as read on 2026-10-17. Re-read them
 * before adding a group, and record the date.
 */
import { DateTime } from "luxon";

export type FbArea = "northeast";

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
  language: "en" | "en+zh";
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
  slot: { day: keyof typeof WEEKDAY_OFFSET; time: string };
  /** null exactly when `links` is false. */
  utmCampaign: string | null;
  landing: "weekend" | "weekend/family";
  /** Groups with overlapping members: their posts must not read alike. */
  sharesMembersWith: string[];
  /** How this group's post differs from the others. */
  angle: string;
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
    language: "en",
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
    language: "en",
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
    language: "en",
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
    sharesMembersWith: ["punggol-sengkang-hougang-kovan"],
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
    // Many members post in Chinese.
    language: "en+zh",
    links: true,
    hashtags: true,
    englishOnly: false,
    capsAudienceLine: false,
    priceRequired: false,
    repostGapDays: null,
    slot: { day: "fri", time: "7–8pm" },
    utmCampaign: "pg-sk-hg-kovan",
    landing: "weekend",
    sharesMembersWith: ["sengkang-punggol-neighbours"],
    angle: "bilingual 中文 + English, by day, different order and wording from #3",
  },
  {
    n: 5,
    slug: "great-activities-for-kids",
    name: "Great Activities For Kids in Singapore",
    url: "https://www.facebook.com/groups/kiddygreat/",
    members: "6.6K",
    audience: "kids",
    area: null,
    language: "en",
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
 * the gap runs past the weekend's Saturday — the group sits the week out.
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

export function areaOf(venue: string | null | undefined): FbArea | null {
  return venue && NORTHEAST.test(venue) ? "northeast" : null;
}

export function groupByUrl(url: string): FbGroup | undefined {
  const norm = (u: string) => u.trim().replace(/\/+$/, "");
  return FB_GROUPS.find((g) => norm(g.url) === norm(url));
}
